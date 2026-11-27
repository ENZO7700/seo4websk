'use client';

import { useState } from 'react';
import { AlertCircle, Loader2, ScanSearch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { ForensicReport } from '@/types/forensic';
import { ForensicReportView } from '@/components/forensic/forensic-report';

export default function ForensicDiagnosticsPage() {
  const { toast } = useToast();
  const [url, setUrl] = useState('https://seo4web.sk');
  const [isLoading, setIsLoading] = useState(false);
  const [report, setReport] = useState<ForensicReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async () => {
    if (!url.trim()) {
      toast({
        variant: 'destructive',
        title: 'Vstup je povinný',
        description: 'Prosím, zadajte URL adresu webu.',
      });
      return;
    }

    setIsLoading(true);
    setReport(null);
    setError(null);

    try {
      const response = await fetch('/api/forensic-diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error ?? 'Diagnostiku sa nepodarilo dokončiť.');
      }
      setReport(payload as ForensicReport);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Diagnostiku sa nepodarilo dokončiť. Skúste to znova.';
      setError(message);
      toast({ variant: 'destructive', title: 'Diagnostika zlyhala', description: message });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="container mx-auto px-4 py-24 sm:py-32">
      <div className="mx-auto flex max-w-4xl flex-col items-center space-y-8">
        <div className="text-center">
          <h1 className="font-headline text-4xl font-bold tracking-tighter md:text-5xl">
            Forenzná diagnostika
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-muted-foreground text-balance">
            Hĺbková kontrola webu: TLS certifikát, bezpečnostné hlavičky, indexácia, štruktúrované
            dáta a stopy tretích strán. Zistite, čo o vašom projekte prezrádzajú hlavičky a kód.
          </p>
        </div>

        <Card className="w-full">
          <CardContent className="pt-6">
            <div className="flex flex-col gap-3 sm:flex-row">
              <Input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !isLoading) handleRun();
                }}
                placeholder="https://seo4web.sk"
                aria-label="URL adresa webu na forenznú diagnostiku"
                className="flex-1"
              />
              <Button size="lg" onClick={handleRun} disabled={isLoading}>
                {isLoading ? (
                  <>
                    <Loader2 className="animate-spin" />
                    Analyzujem...
                  </>
                ) : (
                  <>
                    <ScanSearch />
                    Spustiť diagnostiku
                  </>
                )}
              </Button>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Kontrola prebieha na serveri a výsledok sa nikam neukladá.
            </p>
          </CardContent>
        </Card>

        {isLoading && (
          <div className="flex w-full flex-col items-center justify-center rounded-lg border border-dashed py-16">
            <Loader2 className="mb-4 h-10 w-10 animate-spin text-primary" />
            <p className="text-muted-foreground">
              Prehľadávam hlavičky, certifikát a štruktúru stránky…
            </p>
          </div>
        )}

        {error && (
          <Alert variant="destructive" className="w-full">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Diagnostika zlyhala</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {report && <ForensicReportView report={report} />}
      </div>
    </main>
  );
}
