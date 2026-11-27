'use client';

import { AlertTriangle, CheckCircle2, Info, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { ForensicCategory, ForensicReport, ForensicSeverity } from '@/types/forensic';

const CATEGORY_ORDER: ForensicCategory[] = [
  'Bezpečnosť',
  'Indexácia',
  'Obsah',
  'Dôveryhodnosť',
  'Výkon',
];

const severityMeta: Record<
  ForensicSeverity,
  { label: string; icon: typeof Info; iconClass: string; badgeClass: string }
> = {
  critical: {
    label: 'Kritické',
    icon: ShieldAlert,
    iconClass: 'text-destructive',
    badgeClass: 'border-destructive/40 bg-destructive/10 text-destructive',
  },
  warning: {
    label: 'Varovanie',
    icon: AlertTriangle,
    iconClass: 'text-amber-500',
    badgeClass: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  info: {
    label: 'Info',
    icon: Info,
    iconClass: 'text-primary',
    badgeClass: 'border-primary/40 bg-primary/10 text-primary',
  },
  ok: {
    label: 'V poriadku',
    icon: CheckCircle2,
    iconClass: 'text-emerald-500',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
};

export function ForensicReportView({ report }: { report: ForensicReport }) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Výsledok forenznej diagnostiky
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex items-baseline gap-2">
              <span
                className={cn(
                  'font-headline text-5xl font-bold',
                  report.score >= 85
                    ? 'text-emerald-500'
                    : report.score >= 60
                      ? 'text-amber-500'
                      : 'text-destructive',
                )}
              >
                {report.score}
              </span>
              <span className="text-sm text-muted-foreground">/ 100</span>
            </div>
            <div className="flex-1">
              <p className="text-sm text-muted-foreground">Celkové forenzné skóre</p>
              <Progress value={report.score} className="mt-2" />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Badge variant="outline" className={cn('border', severityMeta.critical.badgeClass)}>
              Kritické: {report.counts.critical}
            </Badge>
            <Badge variant="outline" className={cn('border', severityMeta.warning.badgeClass)}>
              Varovania: {report.counts.warning}
            </Badge>
            <Badge variant="outline" className={cn('border', severityMeta.info.badgeClass)}>
              Info: {report.counts.info}
            </Badge>
            <Badge variant="outline" className={cn('border', severityMeta.ok.badgeClass)}>
              V poriadku: {report.counts.ok}
            </Badge>
          </div>

          <Separator />

          <div className="grid gap-3 sm:grid-cols-2">
            {report.facts.map((fact) => (
              <div key={fact.label} className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{fact.label}</p>
                <p className="mt-1 break-words text-sm font-medium text-foreground">{fact.value}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {CATEGORY_ORDER.map((category) => {
        const findings = report.findings.filter((finding) => finding.category === category);
        if (findings.length === 0) return null;
        return (
          <Card key={category}>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">{category}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {findings.map((finding) => {
                const meta = severityMeta[finding.severity];
                const Icon = meta.icon;
                return (
                  <div key={finding.id} className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Icon className={cn('h-4 w-4 shrink-0', meta.iconClass)} />
                      <p className="flex-1 text-sm font-medium text-foreground">{finding.title}</p>
                      <Badge variant="outline" className={cn('border', meta.badgeClass)}>
                        {meta.label}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{finding.detail}</p>
                    {finding.evidence && (
                      <code className="mt-2 block max-h-24 overflow-auto break-all rounded bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
                        {finding.evidence}
                      </code>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
