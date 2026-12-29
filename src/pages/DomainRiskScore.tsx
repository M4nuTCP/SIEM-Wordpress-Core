import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useSites } from "@/hooks/useSites";
import { useAuth } from "@/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Shield, Warning as AlertTriangle, TrendUp as TrendingUp, TrendDown as TrendingDown, Clock, Pulse as Activity, Trophy, ArrowUpRight, Info, CalendarBlank } from "@phosphor-icons/react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const MIN_HISTORY_DAYS = 15;

interface DomainRisk {
  siteId: string;
  siteName: string;
  domain: string;
  avatarUrl: string | null;
  score: number;
  alertsCritical: number;
  alertsHigh: number;
  alertsMedium: number;
  alertsLow: number;
  totalAlerts: number;
  alertsPerDay: number;
  lastAlertAt: string | null;
  heartbeatStatus: 'active' | 'warning' | 'critical' | 'never';
  pluginVersion: string | null;
  trend: 'up' | 'down' | 'stable';
  previousScore: number;
  hasEnoughHistory: boolean;
  siteAgeDays: number;
}

const SEVERITY_WEIGHTS = {
  critical: 25,
  high: 10,
  medium: 3,
  low: 1,
};

function calculateRiskScore(
  alertsCritical: number,
  alertsHigh: number,
  alertsMedium: number,
  alertsLow: number,
  totalAlerts: number,
  days: number,
  heartbeatStatus: string,
  lastAlertAt: string | null
): { score: number; alertsPerDay: number } {
  const weightedTotal =
    alertsCritical * SEVERITY_WEIGHTS.critical +
    alertsHigh * SEVERITY_WEIGHTS.high +
    alertsMedium * SEVERITY_WEIGHTS.medium +
    alertsLow * SEVERITY_WEIGHTS.low;

  const effectiveDays = Math.max(days, 1);
  const alertsPerDay = totalAlerts / effectiveDays;

  let raw = (weightedTotal / effectiveDays) * 10;

  if (heartbeatStatus === 'critical' || heartbeatStatus === 'never') {
    raw += 15;
  } else if (heartbeatStatus === 'warning') {
    raw += 5;
  }

  if (lastAlertAt) {
    const hoursAgo = (Date.now() - new Date(lastAlertAt).getTime()) / (1000 * 60 * 60);
    if (hoursAgo < 1) raw += 10;
    else if (hoursAgo < 24) raw += 5;
  }

  const score = Math.min(100, Math.round((1 - Math.exp(-raw / 50)) * 100));
  return { score, alertsPerDay: Math.round(alertsPerDay * 10) / 10 };
}

function getProgressColor(score: number): string {
  if (score >= 75) return '[&>div]:bg-destructive';
  if (score >= 50) return '[&>div]:bg-warning';
  if (score >= 25) return '[&>div]:bg-amber-500';
  return '[&>div]:bg-success';
}

export default function DomainRiskScore() {
  const { t, language } = useLanguage();
  const { sites, sitesWithHeartbeat, loading: sitesLoading } = useSites();
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [timeWindow, setTimeWindow] = useState('30');
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [alertsData, setAlertsData] = useState<Record<string, any>>({});
  const [previousAlertsData, setPreviousAlertsData] = useState<Record<string, any>>({});

  function getRiskLevel(score: number): { label: string; color: string; bgColor: string } {
    if (score >= 75) return { label: t('risk.critical'), color: 'text-destructive', bgColor: 'bg-destructive/10 border-destructive/30' };
    if (score >= 50) return { label: t('risk.high'), color: 'text-warning', bgColor: 'bg-warning/10 border-warning/30' };
    if (score >= 25) return { label: t('risk.medium'), color: 'text-amber-500', bgColor: 'bg-amber-500/10 border-amber-500/30' };
    return { label: t('risk.low'), color: 'text-success', bgColor: 'bg-success/10 border-success/30' };
  }

  useEffect(() => {
    async function fetchAlerts() {
      setAlertsLoading(true);
      const days = parseInt(timeWindow);
      const fromDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
      const prevFromDate = new Date(Date.now() - days * 2 * 24 * 60 * 60 * 1000).toISOString();

      const [{ data: currentAlerts }, { data: prevAlerts }] = await Promise.all([
        supabase
          .from('alerts')
          .select('site_id, severity, created_at')
          .gte('created_at', fromDate)
          .order('created_at', { ascending: false }),
        supabase
          .from('alerts')
          .select('site_id, severity, created_at')
          .gte('created_at', prevFromDate)
          .lt('created_at', fromDate),
      ]);

      const grouped: Record<string, any> = {};
      const prevGrouped: Record<string, any> = {};

      (currentAlerts || []).forEach((a) => {
        if (!a.site_id) return;
        if (!grouped[a.site_id]) {
          grouped[a.site_id] = { critical: 0, high: 0, medium: 0, low: 0, total: 0, lastAlertAt: null };
        }
        const g = grouped[a.site_id];
        if (a.severity === 'critical') g.critical++;
        else if (a.severity === 'high') g.high++;
        else if (a.severity === 'medium') g.medium++;
        else if (a.severity === 'low') g.low++;
        g.total++;
        if (!g.lastAlertAt || a.created_at > g.lastAlertAt) g.lastAlertAt = a.created_at;
      });

      (prevAlerts || []).forEach((a) => {
        if (!a.site_id) return;
        if (!prevGrouped[a.site_id]) {
          prevGrouped[a.site_id] = { critical: 0, high: 0, medium: 0, low: 0, total: 0, lastAlertAt: null };
        }
        const g = prevGrouped[a.site_id];
        if (a.severity === 'critical') g.critical++;
        else if (a.severity === 'high') g.high++;
        else if (a.severity === 'medium') g.medium++;
        else if (a.severity === 'low') g.low++;
        g.total++;
      });

      setAlertsData(grouped);
      setPreviousAlertsData(prevGrouped);
      setAlertsLoading(false);
    }

    fetchAlerts();
  }, [timeWindow]);

  const domainRisks: DomainRisk[] = useMemo(() => {
    const days = parseInt(timeWindow);
    return sites
      .filter((s) => s.status === 'active')
      .map((site) => {
        const heartbeatSite = sitesWithHeartbeat.find((sh) => sh.id === site.id);
        const hbStatus = heartbeatSite?.heartbeatStatus || 'never';
        const alerts = alertsData[site.id] || { critical: 0, high: 0, medium: 0, low: 0, total: 0, lastAlertAt: null };
        const prevAlerts = previousAlertsData[site.id] || { critical: 0, high: 0, medium: 0, low: 0, total: 0 };

        const siteAgeDays = Math.floor((Date.now() - new Date(site.created_at).getTime()) / (1000 * 60 * 60 * 24));
        const hasEnoughHistory = siteAgeDays >= MIN_HISTORY_DAYS;

        const result = calculateRiskScore(
          alerts.critical, alerts.high, alerts.medium, alerts.low, alerts.total,
          days, hbStatus, alerts.lastAlertAt
        );
        const prevResult = calculateRiskScore(
          prevAlerts.critical, prevAlerts.high, prevAlerts.medium, prevAlerts.low, prevAlerts.total,
          days, hbStatus, null
        );

        const finalScore = hasEnoughHistory ? result.score : 0;
        const finalPrevScore = hasEnoughHistory ? prevResult.score : 0;

        return {
          siteId: site.id,
          siteName: site.name,
          domain: site.domain,
          avatarUrl: site.avatar_url,
          score: finalScore,
          alertsCritical: alerts.critical,
          alertsHigh: alerts.high,
          alertsMedium: alerts.medium,
          alertsLow: alerts.low,
          totalAlerts: alerts.total,
          alertsPerDay: result.alertsPerDay,
          lastAlertAt: alerts.lastAlertAt,
          heartbeatStatus: hbStatus as any,
          pluginVersion: site.plugin_version,
          trend: (finalScore > finalPrevScore + 5 ? 'up' : finalScore < finalPrevScore - 5 ? 'down' : 'stable') as 'up' | 'down' | 'stable',
          previousScore: finalPrevScore,
          hasEnoughHistory,
          siteAgeDays,
        };
      })
      .sort((a, b) => b.score - a.score);
  }, [sites, sitesWithHeartbeat, alertsData, previousAlertsData, timeWindow]);

  const avgScore = domainRisks.length > 0 ? Math.round(domainRisks.reduce((sum, d) => sum + d.score, 0) / domainRisks.length) : 0;
  const highRiskCount = domainRisks.filter((d) => d.score >= 50).length;

  const loading = sitesLoading || alertsLoading;

  if (loading) {
    return <LoadingSpinner message={t('risk.loading')} fullPage />;
  }

  return (
    <div className="space-y-8 w-full px-4 sm:px-6 lg:px-8 xl:px-10 max-w-[1700px] mx-auto">
      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <h1 className="sr-only">{t('risk.title')}</h1>
        <Card className="border-border">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10">
                <Activity className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t('risk.avg_score')}</p>
                <p className="text-2xl font-bold">{avgScore}<span className="text-sm text-muted-foreground font-normal">/100</span></p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-destructive/10">
                <AlertTriangle className="h-5 w-5 text-destructive" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t('risk.high_risk_sites')}</p>
                <p className="text-2xl font-bold">{highRiskCount}<span className="text-sm text-muted-foreground font-normal">/{domainRisks.length}</span></p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-warning/10">
                <Trophy className="h-5 w-5 text-warning" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t('risk.total_alerts')}</p>
                <p className="text-2xl font-bold">{domainRisks.reduce((s, d) => s + d.totalAlerts, 0)}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-muted">
                <CalendarBlank className="h-5 w-5 text-muted-foreground" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <p className="text-sm text-muted-foreground">{t('auto.period_label')}</p>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-foreground">
              <Info className="h-4 w-4" />
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Info className="h-5 w-5 text-primary" />
                {t('risk.how_calculated')}
              </DialogTitle>
              <DialogDescription>
                {t('risk.explanation_desc')}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 text-sm">
              <p className="text-muted-foreground" dangerouslySetInnerHTML={{ __html: t('risk.based_on') }} />

              <div>
                <h4 className="font-semibold mb-2">{t('risk.scale_title')}</h4>
                <div className="border border-border rounded-lg overflow-hidden">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-muted/50">
                        <th className="text-left p-2 font-medium">{t('risk.alerts_per_day')}</th>
                        <th className="text-left p-2 font-medium">Score</th>
                        <th className="text-left p-2 font-medium">{t('risk.level')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      <tr><td className="p-2">0</td><td className="p-2">0–5</td><td className="p-2"><Badge variant="outline" className="text-success text-[10px]">{t('risk.low')}</Badge></td></tr>
                      <tr><td className="p-2">0.5–1</td><td className="p-2">10–20</td><td className="p-2"><Badge variant="outline" className="text-success text-[10px]">{t('risk.low')}</Badge></td></tr>
                      <tr><td className="p-2">1–3</td><td className="p-2">20–40</td><td className="p-2"><Badge variant="outline" className="text-amber-500 text-[10px]">{t('risk.medium')}</Badge></td></tr>
                      <tr><td className="p-2">3–5</td><td className="p-2">40–60</td><td className="p-2"><Badge variant="outline" className="text-warning text-[10px]">{t('risk.high')}</Badge></td></tr>
                      <tr><td className="p-2">5–10</td><td className="p-2">60–80</td><td className="p-2"><Badge variant="outline" className="text-destructive text-[10px]">{t('risk.high')}/{t('risk.critical')}</Badge></td></tr>
                      <tr><td className="p-2">10+</td><td className="p-2">80–100</td><td className="p-2"><Badge variant="outline" className="text-destructive text-[10px]">{t('risk.critical')}</Badge></td></tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h4 className="font-semibold mb-1">{t('risk.sev_multiplier_title')}</h4>
                <p className="text-muted-foreground">{t('risk.sev_multiplier_desc')}</p>
                <div className="mt-2 p-2 rounded-md bg-muted/50 border border-border font-mono text-[11px] text-muted-foreground">
                  {t('risk.sev_multiplier_formula')}
                </div>
              </div>

              <div>
                <h4 className="font-semibold mb-1">{t('risk.modifiers_title')}</h4>
                <ul className="list-disc list-inside text-muted-foreground space-y-1">
                  <li>{t('risk.hb_offline')}</li>
                  <li>{t('risk.hb_warning')}</li>
                  <li>{t('risk.alert_1h')}</li>
                  <li>{t('risk.alert_24h')}</li>
                </ul>
              </div>

              <div className="flex items-start gap-2 p-2 rounded-md bg-muted/50 border border-border">
                <Clock className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                <p className="text-muted-foreground">{t('risk.min_history')}</p>
              </div>
            </div>
          </DialogContent>
        </Dialog>
                </div>
                <Select value={timeWindow} onValueChange={setTimeWindow}>
                  <SelectTrigger className="mt-1 h-8 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7">{t('auto.last_7_days')}</SelectItem>
                    <SelectItem value="14">{t('auto.last_15_days').replace('15', '14')}</SelectItem>
                    <SelectItem value="30">{t('auto.last_30_days')}</SelectItem>
                    <SelectItem value="90">{t('auto.last_30_days').replace('30', '90')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Domain risk cards */}
      {domainRisks.length === 0 ? (
        <Card className="border-border">
          <CardContent className="py-12 text-center">
            <Shield className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">{t('risk.no_active_domains')}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {domainRisks.map((domain, index) => {
            const risk = getRiskLevel(domain.score);
            const siteSlug = domain.siteName.replace(/\s+/g, '-');

            return (
              <Card
                key={domain.siteId}
                className={cn(
                  "border cursor-pointer transition-all hover:shadow-md hover:scale-[1.01]",
                  domain.hasEnoughHistory ? risk.bgColor : "bg-muted/20 border-border"
                )}
                onClick={() => navigate(`/app/domain/${siteSlug}`)}
              >
                <CardContent className="pt-6 space-y-4">
                  {!domain.hasEnoughHistory && (
                    <div className="flex items-center gap-2 p-2 rounded-md bg-muted/50 border border-border text-xs text-muted-foreground">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>{t('risk.needs_history').replace('{days}', String(MIN_HISTORY_DAYS)).replace('{age}', String(domain.siteAgeDays))}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="relative">
                        <span className="absolute -top-2 -left-2 flex items-center justify-center w-5 h-5 text-xs font-bold rounded-full bg-muted text-muted-foreground border border-border">
                          {domain.hasEnoughHistory ? index + 1 : '—'}
                        </span>
                        <Avatar className="h-10 w-10">
                          <AvatarImage src={domain.avatarUrl || undefined} />
                          <AvatarFallback className="text-xs bg-primary/10 text-primary">
                            {domain.siteName.split(' ').map((w) => w[0]).join('').toUpperCase().slice(0, 2)}
                          </AvatarFallback>
                        </Avatar>
                      </div>
                      <div>
                        <h3 className="font-semibold text-sm">{domain.siteName}</h3>
                        <p className="text-xs text-muted-foreground">{domain.domain}</p>
                      </div>
                    </div>
                    <div className="text-right flex items-center gap-2">
                      {domain.hasEnoughHistory ? (
                        <div>
                          <p className={cn("text-2xl font-bold", risk.color)}>{domain.score}</p>
                          <Badge variant="outline" className={cn("text-xs", risk.color)}>
                            {risk.label}
                          </Badge>
                        </div>
                      ) : (
                        <div>
                          <p className="text-2xl font-bold text-muted-foreground">—</p>
                          <Badge variant="outline" className="text-xs text-muted-foreground">
                            {t('risk.pending')}
                          </Badge>
                        </div>
                      )}
                      {domain.hasEnoughHistory && domain.trend === 'up' && <TrendingUp className="h-4 w-4 text-destructive" />}
                      {domain.hasEnoughHistory && domain.trend === 'down' && <TrendingDown className="h-4 w-4 text-success" />}
                      <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </div>

                  <Progress value={domain.score} className={cn("h-2", domain.hasEnoughHistory ? getProgressColor(domain.score) : '[&>div]:bg-muted-foreground/30')} />

                  <div className="grid grid-cols-5 gap-2 text-center">
                    <div>
                      <p className="text-lg font-bold text-destructive">{domain.alertsCritical}</p>
                      <p className="text-[10px] text-muted-foreground uppercase">{t('risk.critical_sev')}</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-warning">{domain.alertsHigh}</p>
                      <p className="text-[10px] text-muted-foreground uppercase">{t('risk.high_sev')}</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-amber-500">{domain.alertsMedium}</p>
                      <p className="text-[10px] text-muted-foreground uppercase">{t('risk.medium_sev')}</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-success">{domain.alertsLow}</p>
                      <p className="text-[10px] text-muted-foreground uppercase">{t('risk.low_sev')}</p>
                    </div>
                    <div className="border-l border-border/50">
                      <p className="text-lg font-bold text-primary">{domain.alertsPerDay}</p>
                      <p className="text-[10px] text-muted-foreground uppercase">{t('risk.alerts_day')}</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-muted-foreground pt-1 border-t border-border/50">
                    <div className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {domain.lastAlertAt
                        ? `${t('risk.last_alert')}: ${new Date(domain.lastAlertAt).toLocaleDateString(language, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                        : t('risk.no_recent_alerts')}
                    </div>
                    <div className="flex items-center gap-1">
                      <span className={cn(
                        "w-2 h-2 rounded-full",
                        domain.heartbeatStatus === 'active' ? 'bg-success' :
                        domain.heartbeatStatus === 'warning' ? 'bg-warning' : 'bg-destructive'
                      )} />
                      {domain.heartbeatStatus === 'active' ? t('risk.online') :
                       domain.heartbeatStatus === 'warning' ? t('risk.intermittent') : t('risk.offline')}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
