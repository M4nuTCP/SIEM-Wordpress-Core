import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { DemoFavicon } from '@/components/demo/demo-favicons';
import { Warning as AlertTriangle, TrendUp as TrendingUp, TrendDown as TrendingDown, Clock, Pulse as Activity, Trophy, ArrowUpRight, CalendarBlank } from "@phosphor-icons/react";
import { cn } from '@/lib/utils';
import { demoLinkStore, LINKED_DOMAIN } from '@/components/demo/demo-link-store';
import { useLanguage } from '@/contexts/LanguageContext';

// Mismos dominios que la lista canónica demoDomains (DemoData.tsx), con el
// heartbeat coherente con ella (Blog en warning, Promo sin plugin todavía).
const DEMO_RISKS = [
  { name: 'Creative Agency', domain: 'agency.example', score: 72, critical: 12, high: 18, medium: 8, low: 5, alertsPerDay: 4.2, trend: 'up' as const, lastAlert: '28 Oct 14:23', heartbeat: 'active' },
  { name: 'Online Shop', domain: 'shop.example', score: 45, critical: 5, high: 10, medium: 12, low: 8, alertsPerDay: 2.1, trend: 'stable' as const, lastAlert: '28 Oct 12:05', heartbeat: 'active' },
  { name: 'Company Site', domain: 'company.example', score: 38, critical: 3, high: 7, medium: 5, low: 3, alertsPerDay: 1.5, trend: 'down' as const, lastAlert: '27 Oct 16:30', heartbeat: 'active' },
  { name: 'Corporate Blog', domain: 'blog.example', score: 12, critical: 0, high: 2, medium: 3, low: 8, alertsPerDay: 0.3, trend: 'stable' as const, lastAlert: '25 Oct 09:15', heartbeat: 'warning' },
  { name: 'Promo Landing', domain: 'promo.example', score: 0, critical: 0, high: 0, medium: 0, low: 0, alertsPerDay: 0, trend: 'stable' as const, lastAlert: null, heartbeat: 'never', pending: true },
];

function getRisk(score: number) {
  if (score >= 75) return { labelKey: 'risk.critical', color: 'text-destructive', bg: 'bg-destructive/10 border-destructive/30' };
  if (score >= 50) return { labelKey: 'risk.high', color: 'text-warning', bg: 'bg-warning/10 border-warning/30' };
  if (score >= 25) return { labelKey: 'risk.medium', color: 'text-amber-500', bg: 'bg-amber-500/10 border-amber-500/30' };
  return { labelKey: 'risk.low', color: 'text-success', bg: 'bg-success/10 border-success/30' };
}

function getProgressColor(score: number) {
  if (score >= 75) return '[&>div]:bg-destructive';
  if (score >= 50) return '[&>div]:bg-warning';
  if (score >= 25) return '[&>div]:bg-amber-500';
  return '[&>div]:bg-success';
}

export default function DemoDomainRisk() {
  const { t, language } = useLanguage();
  // Con el enlazado simulado completado, promo.example deja de estar pendiente
  // (score 0: recién conectada, sin historial). Sin suscripción: el layout de
  // la demo re-monta esta página al navegar y relee el store.
  const risks = demoLinkStore.linked
    ? DEMO_RISKS.map(d => (d.domain === LINKED_DOMAIN ? { ...d, pending: false, heartbeat: 'active' } : d))
    : DEMO_RISKS;
  const avgScore = Math.round(risks.filter(d => !d.pending).reduce((s, d) => s + d.score, 0) / risks.filter(d => !d.pending).length);
  const highRisk = risks.filter(d => d.score >= 50).length;
  const totalAlerts = risks.reduce((s, d) => s + d.critical + d.high + d.medium + d.low, 0);

  return (
    <div className="space-y-8">
            {/* Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6">
              <h1 className="sr-only">{t('risk.title')}</h1>
              <Card>
                <CardContent className="pt-6">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-primary/10"><Activity className="h-5 w-5 text-primary" /></div>
                    <div>
                      <p className="text-sm text-muted-foreground">{t('risk.avg_score')}</p>
                      <p className="text-2xl font-bold">{avgScore}<span className="text-sm text-muted-foreground font-normal">/100</span></p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-destructive/10"><AlertTriangle className="h-5 w-5 text-destructive" /></div>
                    <div>
                      <p className="text-sm text-muted-foreground">{t('risk.high_risk_sites')}</p>
                      <p className="text-2xl font-bold">{highRisk}<span className="text-sm text-muted-foreground font-normal">/{risks.length}</span></p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-warning/10"><Trophy className="h-5 w-5 text-warning" /></div>
                    <div>
                      <p className="text-sm text-muted-foreground">{t('risk.total_alerts')}</p>
                      <p className="text-2xl font-bold">{totalAlerts}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-muted"><CalendarBlank className="h-5 w-5 text-muted-foreground" /></div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-muted-foreground">{t('demo.reports.generate.label.period')}</p>
                      <Select defaultValue="30">
                        <SelectTrigger className="mt-1 h-8 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="7">{t('demo.risk.last_days', { days: 7 })}</SelectItem>
                          <SelectItem value="14">{t('demo.risk.last_days', { days: 14 })}</SelectItem>
                          <SelectItem value="30">{t('demo.risk.last_days', { days: 30 })}</SelectItem>
                          <SelectItem value="90">{t('demo.risk.last_days', { days: 90 })}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Domain Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {risks.map((domain, index) => {
                const risk = getRisk(domain.score);
                return (
                  <Card key={domain.domain} className={cn("border transition-all hover:shadow-md", domain.pending ? "bg-muted/20 border-border" : risk.bg)}>
                    <CardContent className="pt-6 space-y-4">
                      {domain.pending && (
                        <div className="flex items-center gap-2 p-2 rounded-md bg-muted/50 border border-border text-xs text-muted-foreground">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          <span>{t('risk.needs_history').replace('{days}', '15')}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="relative">
                            <span className="absolute -top-2 -left-2 flex items-center justify-center w-5 h-5 text-xs font-bold rounded-full bg-muted text-muted-foreground border border-border">
                              {domain.pending ? '—' : index + 1}
                            </span>
                            <DemoFavicon domain={domain.domain} size={40} className="rounded-lg" />
                          </div>
                          <div>
                            <h3 className="font-semibold text-sm">{domain.name}</h3>
                            <p className="text-xs text-muted-foreground">{domain.domain}</p>
                          </div>
                        </div>
                        <div className="text-right flex items-center gap-2">
                          {domain.pending ? (
                            <div>
                              <p className="text-2xl font-bold text-muted-foreground">—</p>
                              <Badge variant="outline" className="text-xs text-muted-foreground">{t('risk.pending')}</Badge>
                            </div>
                          ) : (
                            <div>
                              <p className={cn("text-2xl font-bold", risk.color)}>{domain.score}</p>
                              <Badge variant="outline" className={cn("text-xs", risk.color)}>{t(risk.labelKey)}</Badge>
                            </div>
                          )}
                          {!domain.pending && domain.trend === 'up' && <TrendingUp className="h-4 w-4 text-destructive" />}
                          {!domain.pending && domain.trend === 'down' && <TrendingDown className="h-4 w-4 text-success" />}
                          <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                        </div>
                      </div>

                      <Progress value={domain.score} className={cn("h-2", domain.pending ? '[&>div]:bg-muted-foreground/30' : getProgressColor(domain.score))} />

                      <div className="grid grid-cols-5 gap-2 text-center">
                        <div><p className="text-lg font-bold text-destructive">{domain.critical}</p><p className="text-[10px] text-muted-foreground uppercase">{t('risk.critical_sev')}</p></div>
                        <div><p className="text-lg font-bold text-warning">{domain.high}</p><p className="text-[10px] text-muted-foreground uppercase">{t('risk.high_sev')}</p></div>
                        <div><p className="text-lg font-bold text-amber-500">{domain.medium}</p><p className="text-[10px] text-muted-foreground uppercase">{t('risk.medium_sev')}</p></div>
                        <div><p className="text-lg font-bold text-success">{domain.low}</p><p className="text-[10px] text-muted-foreground uppercase">{t('risk.low_sev')}</p></div>
                        <div className="border-l border-border/50"><p className="text-lg font-bold text-primary">{domain.alertsPerDay}</p><p className="text-[10px] text-muted-foreground uppercase">{t('risk.alerts_day')}</p></div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-muted-foreground pt-1 border-t border-border/50">
                        <div className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {domain.lastAlert ? `${t('risk.last_alert')}: ${language === 'es' ? domain.lastAlert.replace('Oct', 'oct') : domain.lastAlert}` : t('risk.no_recent_alerts')}
                        </div>
                        <div className="flex items-center gap-1">
                          <span className={cn("w-2 h-2 rounded-full", domain.heartbeat === 'active' ? 'bg-success' : domain.heartbeat === 'warning' ? 'bg-warning' : 'bg-destructive')} />
                          {domain.heartbeat === 'active' ? t('risk.online') : domain.heartbeat === 'warning' ? t('risk.intermittent') : t('risk.offline')}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
    </div>
  );
}
