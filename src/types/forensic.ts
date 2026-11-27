export type ForensicSeverity = 'critical' | 'warning' | 'info' | 'ok';

export type ForensicCategory =
  | 'Bezpečnosť'
  | 'Indexácia'
  | 'Obsah'
  | 'Dôveryhodnosť'
  | 'Výkon';

export interface ForensicFinding {
  id: string;
  category: ForensicCategory;
  severity: ForensicSeverity;
  title: string;
  detail: string;
  evidence?: string;
}

export interface ForensicFact {
  label: string;
  value: string;
}

export interface ForensicReport {
  url: string;
  finalUrl: string;
  status: number;
  responseTimeMs: number;
  redirects: string[];
  score: number;
  checkedAt: string;
  findings: ForensicFinding[];
  facts: ForensicFact[];
  counts: Record<ForensicSeverity, number>;
}
