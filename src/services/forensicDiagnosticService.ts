import * as cheerio from 'cheerio';
import { connect } from 'node:tls';
import {
  ForensicFact,
  ForensicFinding,
  ForensicReport,
  ForensicSeverity,
} from '@/types/forensic';

const USER_AGENT =
  'Mozilla/5.0 (compatible; Seo4WebForensicBot/1.0; +https://seo4web.sk)';

const TRACKERS: { pattern: string; label: string }[] = [
  { pattern: 'googletagmanager.com', label: 'Google Tag Manager' },
  { pattern: 'google-analytics.com', label: 'Google Analytics' },
  { pattern: 'googlesyndication.com', label: 'Google Ads' },
  { pattern: 'doubleclick.net', label: 'Google DoubleClick' },
  { pattern: 'connect.facebook.net', label: 'Meta Pixel' },
  { pattern: 'hotjar.com', label: 'Hotjar' },
  { pattern: 'clarity.ms', label: 'Microsoft Clarity' },
  { pattern: 'tiktok.com', label: 'TikTok Pixel' },
  { pattern: 'snap.licdn.com', label: 'LinkedIn Insight' },
  { pattern: 'ads-twitter.com', label: 'X Pixel' },
];

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Zadajte prosím URL adresu.');
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('Zadaná adresa nie je platná URL.');
  }
  if (!parsed.hostname.includes('.')) {
    throw new Error('Zadaná adresa nie je platná URL.');
  }
  return parsed.toString();
}

type ChainResult = { response: Response; chain: string[]; finalUrl: string };

async function fetchChain(startUrl: string): Promise<ChainResult> {
  const chain = [startUrl];
  let current = startUrl;
  let response: Response | null = null;

  for (let hop = 0; hop < 6; hop += 1) {
    response = await fetch(current, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
    });

    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      const next = new URL(location, current).toString();
      if (chain.includes(next)) break;
      chain.push(next);
      current = next;
      continue;
    }
    break;
  }

  if (!response) throw new Error('Nepodarilo sa spojiť so serverom.');
  return { response, chain, finalUrl: current };
}

async function fetchText(url: string) {
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': USER_AGENT },
    });
    return { ok: response.ok, status: response.status, text: await response.text() };
  } catch {
    return null;
  }
}

type CertificateInfo = {
  issuer?: string;
  subject?: string;
  validTo?: string;
  daysLeft?: number;
  error?: string;
};

async function inspectCertificate(hostname: string): Promise<CertificateInfo> {
  return new Promise<CertificateInfo>((resolve) => {
    let settled = false;
    const done = (value: CertificateInfo) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    const socket = connect(
      { host: hostname, port: 443, servername: hostname, rejectUnauthorized: false, timeout: 8000 },
      () => {
        const cert = socket.getPeerCertificate();
        socket.end();
        if (!cert || !cert.valid_to) {
          done({ error: 'Certifikát sa nepodarilo načítať.' });
          return;
        }
        const validTo = new Date(cert.valid_to);
        done({
          issuer: cert.issuer?.O || cert.issuer?.CN || 'neznámy',
          subject: cert.subject?.CN || hostname,
          validTo: validTo.toISOString(),
          daysLeft: Math.round((validTo.getTime() - Date.now()) / 86400000),
        });
      },
    );

    socket.on('error', (error) => done({ error: error.message }));
    socket.on('timeout', () => {
      socket.destroy();
      done({ error: 'TLS spojenie vypršalo.' });
    });
  });
}

function formatDate(iso?: string): string {
  if (!iso) return 'neznáme';
  return new Date(iso).toLocaleDateString('sk-SK');
}

function robotsBlocksEverything(robotsTxt: string): boolean {
  let forAll = false;
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const separator = line.indexOf(':');
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === 'user-agent') forAll = value === '*';
    if (key === 'disallow' && forAll && value === '/') return true;
  }
  return false;
}

function buildReport(params: {
  url: string;
  finalUrl: string;
  status: number;
  responseTimeMs: number;
  redirects: string[];
  findings: ForensicFinding[];
  facts: ForensicFact[];
}): ForensicReport {
  const counts: Record<ForensicSeverity, number> = { critical: 0, warning: 0, info: 0, ok: 0 };
  let score = 100;

  for (const finding of params.findings) {
    counts[finding.severity] += 1;
    if (finding.severity === 'critical') score -= 14;
    if (finding.severity === 'warning') score -= 5;
  }

  return {
    url: params.url,
    finalUrl: params.finalUrl,
    status: params.status,
    responseTimeMs: params.responseTimeMs,
    redirects: params.redirects,
    score: Math.max(0, Math.min(100, score)),
    checkedAt: new Date().toISOString(),
    findings: params.findings,
    facts: params.facts,
    counts,
  };
}

export async function runForensicDiagnostic(inputUrl: string): Promise<ForensicReport> {
  const url = normalizeUrl(inputUrl);
  const startedAt = Date.now();
  const findings: ForensicFinding[] = [];
  const facts: ForensicFact[] = [];

  const add = (finding: ForensicFinding) => findings.push(finding);

  let chainResult: ChainResult;
  try {
    chainResult = await fetchChain(url);
  } catch {
    throw new Error('Web sa nepodarilo načítať. Skontrolujte adresu alebo či stránka neblokuje prístup.');
  }

  const responseTimeMs = Date.now() - startedAt;
  const { response, chain, finalUrl } = chainResult;
  const finalParsed = new URL(finalUrl);
  const origin = finalParsed.origin;
  const hostname = finalParsed.hostname;

  facts.push({ label: 'Finálna URL', value: finalUrl });
  facts.push({ label: 'HTTP status', value: String(response.status) });
  facts.push({ label: 'Odozva', value: `${responseTimeMs} ms` });
  facts.push({ label: 'Presmerovania', value: String(Math.max(0, chain.length - 1)) });

  if (!response.ok) {
    add({
      id: 'http-status',
      category: 'Indexácia',
      severity: 'critical',
      title: `Server vrátil HTTP ${response.status}`,
      detail: 'Stránka nie je dostupná v poriadku. Vyhľadávače ani návštevníci sa k obsahu nedostanú.',
      evidence: chain.join(' → '),
    });
    return buildReport({ url, finalUrl, status: response.status, responseTimeMs, redirects: chain, findings, facts });
  }

  // 1) HTTPS a presmerovania
  if (finalParsed.protocol !== 'https:') {
    add({
      id: 'https',
      category: 'Indexácia',
      severity: 'critical',
      title: 'Web nebeží na HTTPS',
      detail: 'Chýba šifrované spojenie. Prehliadače stránku označia za nedôveryhodnú a stratíte dôveru aj pozície.',
      evidence: finalUrl,
    });
  } else {
    add({
      id: 'https',
      category: 'Indexácia',
      severity: 'ok',
      title: 'HTTPS je aktívne',
      detail: 'Obsah sa prenáša šifrovane cez TLS.',
    });
  }

  if (chain.length > 1) {
    const hops = chain.length - 1;
    add({
      id: 'redirect-chain',
      category: 'Indexácia',
      severity: hops > 2 ? 'warning' : 'info',
      title: `Reťazec presmerovaní (${hops})`,
      detail:
        hops > 2
          ? 'Príliš veľa presmerovaní spomaľuje načítanie a plytvá crawl budžetom.'
          : 'Presmerovanie je krátke a akceptovateľné.',
      evidence: chain.join(' → '),
    });
  }

  // 2) TLS certifikát
  const certificate = await inspectCertificate(hostname);
  if (certificate.error) {
    add({
      id: 'tls-certificate',
      category: 'Bezpečnosť',
      severity: 'warning',
      title: 'TLS certifikát sa nepodarilo overiť',
      detail: 'Certifikát nebolo možné načítať priamo z TLS spojenia.',
      evidence: certificate.error,
    });
  } else {
    const daysLeft = certificate.daysLeft ?? 0;
    facts.push({ label: 'Certifikát', value: `${certificate.issuer} · do ${formatDate(certificate.validTo)}` });
    add({
      id: 'tls-certificate',
      category: 'Bezpečnosť',
      severity: daysLeft < 14 ? 'critical' : daysLeft < 30 ? 'warning' : 'ok',
      title:
        daysLeft < 30
          ? `Certifikát vyprší za ${daysLeft} dní`
          : `TLS certifikát je platný (${daysLeft} dní)`,
      detail:
        daysLeft < 30
          ? 'Certifikát sa blíži ku koncu platnosti. Po expirácii web prestane byť dostupný cez HTTPS.'
          : 'Certifikát je vydaný dôveryhodnou autoritou a platí dostatočne dlho.',
      evidence: `${certificate.subject} · ${certificate.issuer} · platný do ${formatDate(certificate.validTo)}`,
    });
  }

  // 3) Bezpečnostné hlavičky
  const headerChecks: Array<{
    header: string;
    label: string;
    severity: ForensicSeverity;
    detail: string;
  }> = [
    {
      header: 'strict-transport-security',
      label: 'Strict-Transport-Security (HSTS)',
      severity: 'warning',
      detail: 'Bez HSTS môže byť prvý prenos cez HTTP odposluchnutý (SSL stripping).',
    },
    {
      header: 'content-security-policy',
      label: 'Content-Security-Policy (CSP)',
      severity: 'warning',
      detail: 'Chýba politika obsahu, ktorá blokuje vstreknuté skripty a cudzí kód.',
    },
    {
      header: 'x-content-type-options',
      label: 'X-Content-Type-Options',
      severity: 'warning',
      detail: 'Chýba nosniff – prehliadač môže interpretovať súbor inak, než udáva jeho typ.',
    },
    {
      header: 'permissions-policy',
      label: 'Permissions-Policy',
      severity: 'info',
      detail: 'Obmedzuje prístup k citlivým API prehliadača (kamera, mikrofón, geolokácia).',
    },
  ];

  for (const check of headerChecks) {
    const value = response.headers.get(check.header);
    add({
      id: `header-${check.header}`,
      category: 'Bezpečnosť',
      severity: value ? 'ok' : check.severity,
      title: value ? `${check.label} je nastavená` : `${check.label} chýba`,
      detail: value ? 'Hlavička je prítomná v odpovedi servera.' : check.detail,
      evidence: value ?? undefined,
    });
  }

  const frameOptions = response.headers.get('x-frame-options');
  const csp = response.headers.get('content-security-policy') ?? '';
  if (!frameOptions && !/frame-ancestors/i.test(csp)) {
    add({
      id: 'header-frame',
      category: 'Bezpečnosť',
      severity: 'warning',
      title: 'Chýba ochrana proti clickjackingu',
      detail: 'Nie je nastavená hlavička X-Frame-Options ani CSP frame-ancestors, takže web môže byť vložený do cudzieho rámca.',
    });
  } else {
    add({
      id: 'header-frame',
      category: 'Bezpečnosť',
      severity: 'ok',
      title: 'Ochrana proti clickjackingu je nastavená',
      detail: 'Web nie je možné ľubovoľne vložiť do cudzieho iframe.',
      evidence: frameOptions ?? csp,
    });
  }

  const referrerPolicy = response.headers.get('referrer-policy');
  add({
    id: 'header-referrer-policy',
    category: 'Bezpečnosť',
    severity: referrerPolicy ? 'ok' : 'info',
    title: referrerPolicy ? 'Referrer-Policy je nastavená' : 'Referrer-Policy nie je nastavená',
    detail: referrerPolicy
      ? 'Web kontroluje, aké informácie posiela v Referer hlavičke.'
      : 'Prehliadač posiela plnú URL v Referer hlavičke pri odchode na cudzie stránky.',
    evidence: referrerPolicy ?? undefined,
  });

  const serverHeader = response.headers.get('server');
  const poweredBy = response.headers.get('x-powered-by');
  const generator = serverHeader || poweredBy;
  if (generator) {
    facts.push({ label: 'Server', value: generator });
    add({
      id: 'server-disclosure',
      category: 'Dôveryhodnosť',
      severity: 'info',
      title: 'Server prezrádza svoju identitu',
      detail: 'Hlavičky servera prezrádzajú technológiu a jej verziu, čo uľahčuje cielené útoky.',
      evidence: generator,
    });
  }

  // 4) robots.txt
  const robots = await fetchText(`${origin}/robots.txt`);
  if (!robots || !robots.ok) {
    add({
      id: 'robots-txt',
      category: 'Indexácia',
      severity: 'warning',
      title: 'robots.txt chýba',
      detail: 'Bez robots.txt nemajú vyhľadávače jasné pravidlá crawl-ovania ani odkaz na sitemapu.',
    });
  } else if (robotsBlocksEverything(robots.text)) {
    add({
      id: 'robots-txt',
      category: 'Indexácia',
      severity: 'critical',
      title: 'robots.txt blokuje celý web',
      detail: 'Pravidlo „Disallow: /" pre všetkých robotov zabráni vyhľadávačom indexovať obsah.',
      evidence: robots.text.split(/\r?\n/).slice(0, 8).join(' | '),
    });
  } else {
    const hasSitemap = /^\s*sitemap:/im.test(robots.text);
    add({
      id: 'robots-txt',
      category: 'Indexácia',
      severity: 'ok',
      title: 'robots.txt je v poolidku',
      detail: hasSitemap
        ? 'Súbor povoľuje crawl-ovanie a odkazuje na sitemapu.'
        : 'Súbor existuje, ale neobsahuje odkaz na sitemapu.',
      evidence: robots.text.split(/\r?\n/).slice(0, 6).join(' | '),
    });
  }

  // 6) sitemap.xml
  const sitemap = await fetchText(`${origin}/sitemap.xml`);
  if (!sitemap || !sitemap.ok) {
    add({
      id: 'sitemap-xml',
      category: 'Indexácia',
      severity: 'warning',
      title: 'sitemap.xml nie je dostupná',
      detail: 'Sitemapa urýchľuje objavenie nových a zmenených stránok vyhľadávačmi.',
    });
  } else {
    const urlCount = (sitemap.text.match(/<loc>/gi) ?? []).length;
    add({
      id: 'sitemap-xml',
      category: 'Indexácia',
      severity: 'ok',
      title: 'sitemap.xml je dostupná',
      detail: urlCount > 0 ? `Sitemapa obsahuje ${urlCount} URL adries.` : 'Sitemapa je dostupná.',
    });
  }

  // 5) Analýza HTML
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) {
    add({
      id: 'content-type',
      category: 'Obsah',
      severity: 'warning',
      title: 'Odpoveď nie je HTML dokument',
      detail: 'Zadaná adresa nevracia HTML stránku, takže obsah sa nedá forenzne analyzovať.',
      evidence: contentType || 'bez content-type',
    });
    return buildReport({ url, finalUrl, status: response.status, responseTimeMs, redirects: chain, findings, facts });
  }

  const html = await response.text();
  const pageSizeKb = Math.round(Buffer.byteLength(html, 'utf8') / 1024);
  facts.push({ label: 'Veľkosť HTML', value: `${pageSizeKb} kB` });

  const $ = cheerio.load(html);

  const title = $('title').first().text().trim();
  if (!title) {
    add({
      id: 'title',
      category: 'Obsah',
      severity: 'critical',
      title: 'Chýba <title>',
      detail: 'Bez titulku nemá vyhľadávač ani používateľ informáciu o obsahu stránky.',
    });
  } else {
    add({
      id: 'title',
      category: 'Obsah',
      severity: title.length > 60 ? 'warning' : 'ok',
      title: title.length > 60 ? `Titulok je pridlhý (${title.length} znakov)` : `Titulok je v poriadku (${title.length} znakov)`,
      detail: title.length > 60 ? 'Vyhľadávače titulok skrátia, čím sa stratí kľúčová informácia.' : 'Titulok má vhodnú dĺžku pre výsledky vyhľadávania.',
      evidence: title,
    });
  }

  const description = $('meta[name="description"]').attr('content')?.trim() ?? '';
  add({
    id: 'description',
    category: 'Obsah',
    severity: !description ? 'warning' : description.length > 160 ? 'info' : 'ok',
    title: !description
      ? 'Chýba meta description'
      : description.length > 160
        ? `Meta description je dlhá (${description.length} znakov)`
        : `Meta description je v poriadku (${description.length} znakov)`,
    detail: !description
      ? 'Bez popisu si vyhľadávač vytvorí vlastný úryvok, ktorý nemusí zodpovedať zámeru stránky.'
      : description.length > 160
        ? 'Popis bude vo výsledkoch vyhľadávania skrátený.'
        : 'Popis sa zobrazí celý vo výsledkoch vyhľadávania.',
    evidence: description || undefined,
  });

  const canonical = $('link[rel="canonical"]').attr('href')?.trim();
  if (!canonical) {
    add({
      id: 'canonical',
      category: 'Indexácia',
      severity: 'warning',
      title: 'Chýba kanonická URL',
      detail: 'Bez canonical môžu vyhľadávače indexovať duplicitné varianty adresy.',
    });
  } else {
    let canonicalHost = '';
    try {
      canonicalHost = new URL(canonical, finalUrl).hostname;
    } catch {
      canonicalHost = '';
    }
    const mismatch = canonicalHost && canonicalHost !== hostname;
    add({
      id: 'canonical',
      category: 'Indexácia',
      severity: mismatch ? 'warning' : 'ok',
      title: mismatch ? 'Kanonická URL ukazuje na inú doménu' : 'Kanonická URL je nastavená',
      detail: mismatch
        ? 'Canonical odkazuje na cudziu doménu, čo môže odovzdať indexačnú váhu inam.'
        : 'Stránka jasne určuje svoju preferovanú adresu.',
      evidence: canonical,
    });
  }

  const robotsMeta = $('meta[name="robots"]').attr('content')?.toLowerCase() ?? '';
  add({
    id: 'meta-robots',
    category: 'Indexácia',
    severity: robotsMeta.includes('noindex') ? 'critical' : 'ok',
    title: robotsMeta.includes('noindex') ? 'Stránka má noindex' : 'Indexácia stránky je povolená',
    detail: robotsMeta.includes('noindex')
      ? 'Meta robots noindex zabráni vyhľadávačom zaradiť stránku do výsledkov.'
      : 'Meta robots neblokuje indexáciu.',
    evidence: robotsMeta || undefined,
  });

  const h1Count = $('h1').length;
  add({
    id: 'h1',
    category: 'Obsah',
    severity: h1Count === 0 ? 'warning' : h1Count > 1 ? 'info' : 'ok',
    title: h1Count === 0 ? 'Chýba nadpis H1' : h1Count > 1 ? `Stránka má ${h1Count} nadpisov H1` : 'Štruktúra H1 je v poriadku',
    detail:
      h1Count === 0
        ? 'Hlavný nadpis pomáha vyhľadávačom pochopiť tému stránky.'
        : h1Count > 1
          ? 'Viacero H1 nadpisov zjemňuje hierarchiu obsahu.'
          : 'Stránka má práve jeden hlavný nadpis.',
  });

  const lang = $('html').attr('lang');
  add({
    id: 'lang',
    category: 'Obsah',
    severity: lang ? 'ok' : 'warning',
    title: lang ? `Jazyk stránky je určený (${lang})` : 'Chýba atribút lang',
    detail: lang
      ? 'Vyhľadávače a čítačky obrazovky vedia, v akom jazyku je obsah.'
      : 'Bez atribútu lang je jazyk obsahu nejasný pre vyhľadávače aj asistívne technológie.',
  });

  // Štruktúrované dáta
  const structuredTypes: string[] = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      const parsed = JSON.parse($(element).text());
      const entries = Array.isArray(parsed) ? parsed : parsed['@graph'] ?? [parsed];
      for (const entry of entries) {
        const type = entry?.['@type'];
        if (typeof type === 'string' && !structuredTypes.includes(type)) structuredTypes.push(type);
        if (Array.isArray(type)) {
          for (const item of type) {
            if (typeof item === 'string' && !structuredTypes.includes(item)) structuredTypes.push(item);
          }
        }
      }
    } catch {
      add({
        id: 'structured-data-invalid',
        category: 'Obsah',
        severity: 'warning',
        title: 'Neplatné štruktúrované dáta (JSON-LD)',
        detail: 'JSON-LD blok sa nedá spracovať, takže vyhľadávač ho ignoruje.',
      });
    }
  });
  add({
    id: 'structured-data',
    category: 'Obsah',
    severity: structuredTypes.length > 0 ? 'ok' : 'warning',
    title:
      structuredTypes.length > 0
        ? `Štruktúrované dáta sú prítomné (${structuredTypes.length})`
        : 'Chýbajú štruktúrované dáta',
    detail:
      structuredTypes.length > 0
        ? 'Stránka poskytuje vyhľadávačom strojovo čitateľné informácie.'
        : 'Bez schema.org značiek web nezíska rozšírené výsledky vyhľadávania.',
    evidence: structuredTypes.length > 0 ? structuredTypes.join(', ') : undefined,
  });

  const ogTitle = $('meta[property="og:title"]').attr('content');
  const ogImage = $('meta[property="og:image"]').attr('content');
  add({
    id: 'open-graph',
    category: 'Dôveryhodnosť',
    severity: ogTitle && ogImage ? 'ok' : 'warning',
    title: ogTitle && ogImage ? 'Open Graph je nastavený' : 'Open Graph nie je kompletný',
    detail:
      ogTitle && ogImage
        ? 'Zdieľanie na sociálnych sieťach zobrazí správny titulok aj obrázok.'
        : 'Pri zdieľaní na sociálnych sieťach sa nezobrazí správny náhľad.',
    evidence: [ogTitle, ogImage].filter(Boolean).join(' · ') || undefined,
  });

  const twitterCard = $('meta[name="twitter:card"]').attr('content');
  add({
    id: 'twitter-card',
    category: 'Dôveryhodnosť',
    severity: twitterCard ? 'ok' : 'info',
    title: twitterCard ? 'TwitterCard je nastavená' : 'TwitterCard chýba',
    detail: twitterCard
      ? 'Náhľad pri zdieľaní na X je definovaný.'
      : 'Náhľad pri zdieľaní na X sa vygeneruje automaticky.',
    evidence: twitterCard ?? undefined,
  });

  // Zmiešaný obsah
  const mixedContent: string[] = [];
  if (finalParsed.protocol === 'https:') {
    $('script[src], img[src], iframe[src], link[href], source[src], video[src], audio[src], form[action]').each(
      (_, element) => {
        const value = $(element).attr('src') ?? $(element).attr('href') ?? $(element).attr('action');
        if (!value) return;
        try {
          if (new URL(value, finalUrl).protocol === 'http:') mixedContent.push(value);
        } catch {
          // relatívna alebo neplatná adresa – ignoruje sa
        }
      },
    );
  }
  add({
    id: 'mixed-content',
    category: 'Bezpečnosť',
    severity: mixedContent.length > 0 ? 'critical' : 'ok',
    title: mixedContent.length > 0 ? `Zmiešaný obsah (${mixedContent.length})` : 'Žiadny zmiešaný obsah',
    detail:
      mixedContent.length > 0
        ? 'Stránka načítava zdroje cez nezabezpečené HTTP. Prehliadač ich zablokuje alebo stránku označí za nebezpečnú.'
        : 'Všetky zdroje sa načítavajú cez HTTPS.',
    evidence: mixedContent.length > 0 ? mixedContent.slice(0, 5).join(' | ') : undefined,
  });

  // Obrázky bez alt atribútu
  let imagesWithoutAlt = 0;
  const imageSamples: string[] = [];
  $('img').each((_, element) => {
    if ($(element).attr('alt') === undefined) {
      imagesWithoutAlt += 1;
      const src = $(element).attr('src');
      if (src && imageSamples.length < 3) imageSamples.push(src);
    }
  });
  add({
    id: 'image-alt',
    category: 'Obsah',
    severity: imagesWithoutAlt > 0 ? 'warning' : 'ok',
    title:
      imagesWithoutAlt > 0
        ? `${imagesWithoutAlt} obrázkov bez alt atribútu`
        : 'Všetky obrázky majú alt atribút',
    detail:
      imagesWithoutAlt > 0
        ? 'Alt text je dôležitý pre prístupnosť aj pre obrázkové vyhľadávanie.'
        : 'Obrázky sú popísané pre čítačky obrazovky aj vyhľadávače.',
    evidence: imageSamples.length > 0 ? imageSamples.join(' | ') : undefined,
  });

  // Odkazy
  let internalLinks = 0;
  let externalLinks = 0;
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href') ?? '';
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    try {
      const parsed = new URL(href, finalUrl);
      if (parsed.hostname === hostname) internalLinks += 1;
      else externalLinks += 1;
    } catch {
      // neplatný odkaz – ignoruje sa
    }
  });
  add({
    id: 'links',
    category: 'Dôveryhodnosť',
    severity: 'info',
    title: `Odkazy: ${internalLinks} interných / ${externalLinks} externých`,
    detail: 'Pomer interných a externých odkazov ovplyvňuje, ako vyhľadávač vníma štruktúru webu.',
  });

  // Tretie strany a sledovanie
  const thirdPartyDomains = new Set<string>();
  const trackers = new Set<string>();
  $('script[src], iframe[src], img[src]').each((_, element) => {
    const src = $(element).attr('src');
    if (!src) return;
    try {
      const parsed = new URL(src, finalUrl);
      if (parsed.hostname === hostname) return;
      thirdPartyDomains.add(parsed.hostname);
      const tracker = TRACKERS.find((item) => src.includes(item.pattern));
      if (tracker) trackers.add(tracker.label);
    } catch {
      // neplatná adresa – ignoruje sa
    }
  });
  add({
    id: 'trackers',
    category: 'Dôveryhodnosť',
    severity: trackers.size > 0 ? 'info' : 'ok',
    title: trackers.size > 0 ? `Sledovacie nástroje (${trackers.size})` : 'Žiadne známe sledovacie nástroje',
    detail:
      trackers.size > 0
        ? 'Stránka načítava marketingové a analytické skripty tretích strán, ktoré zbierajú údaje o návštevníkoch.'
        : 'Nenašli sme známe tracking pixely ani tag managery.',
    evidence: trackers.size > 0 ? [...trackers].join(', ') : undefined,
  });
  add({
    id: 'third-party-domains',
    category: 'Dôveryhodnosť',
    severity: thirdPartyDomains.size > 0 ? 'info' : 'ok',
    title: `${thirdPartyDomains.size} domén tretích strán`,
    detail: 'Každá externá doména je ďalší bod zlyhania a potenciálny zdroj úniku údajov.',
    evidence: thirdPartyDomains.size > 0 ? [...thirdPartyDomains].slice(0, 6).join(' | ') : undefined,
  });

  // 6) Výkon
  add({
    id: 'response-time',
    category: 'Výkon',
    severity: responseTimeMs > 2500 ? 'warning' : responseTimeMs > 1200 ? 'info' : 'ok',
    title: `Odozva servera ${responseTimeMs} ms`,
    detail:
      responseTimeMs > 1200
        ? 'Pomalá odpoveď servera zhoršuje Core Web Vitals aj crawl budžet.'
        : 'Server odpovedá dostatočne rýchlo.',
  });

  add({
    id: 'html-size',
    category: 'Výkon',
    severity: pageSizeKb > 700 ? 'warning' : pageSizeKb > 400 ? 'info' : 'ok',
    title: `Veľkosť HTML ${pageSizeKb} kB`,
    detail:
      pageSizeKb > 400
        ? 'Veľký HTML dokument zdržuje prvé vykreslenie stránky.'
        : 'Veľkosť HTML dokumentu je primeraná.',
  });

  const encoding = response.headers.get('content-encoding');
  add({
    id: 'compression',
    category: 'Výkon',
    severity: encoding ? 'ok' : 'warning',
    title: encoding ? `Kompresia je aktívna (${encoding})` : 'Odpoveď nie je komprimovaná',
    detail: encoding
      ? 'Server komprimuje odpoveď, čím znižuje prenos dát.'
      : 'Bez gzip/brotli sa prenáša zbytočne veľa dát.',
    evidence: encoding ?? undefined,
  });

  return buildReport({
    url,
    finalUrl,
    status: response.status,
    responseTimeMs,
    redirects: chain,
    findings,
    facts,
  });
}
