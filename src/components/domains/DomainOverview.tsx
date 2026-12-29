import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useLanguage } from '@/contexts/LanguageContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { ResponsiveContainer, AreaChart, Area, CartesianGrid, XAxis, YAxis, LineChart, Line, PieChart, Pie, Cell } from 'recharts';
import { Pulse as Activity, Shield, Clock, CheckCircle, Warning as AlertTriangle, TrendUp as TrendingUp, TrendDown as TrendingDown, Minus, Info, ArrowCounterClockwise as RotateCcw, Globe } from "@phosphor-icons/react";
import { supabase } from '@/integrations/supabase/client';
import { format, subMonths, startOfDay, endOfDay } from 'date-fns';

interface DomainOverviewProps {
  siteId: string;
  siteDomain: string;
}

interface AdvancedKPIs {
  alertsLast24h: number;
  alertsLast7d: number;
  avgResponseTime: string;
  resolutionRate: number;
  criticalTrend: 'up' | 'down' | 'stable';
  alertVelocity: number;
  criticalCount: number;
  criticalPercentage: number;
  totalAlerts: number;
}

const chartColors = {
  critical: '#475569',
  high: '#EF4444',
  medium: '#FB923C',
  low: '#F59E0B',
};

export function DomainOverview({ siteId, siteDomain }: DomainOverviewProps) {
  const { t, language } = useLanguage();
  const severityLabels: Record<string, string> = {
    critical: t('risk.critical_sev'),
    high: t('risk.high_sev'),
    medium: t('risk.medium_sev'),
    low: t('risk.low_sev'),
  };
  const [loading, setLoading] = useState(true);
  const [dateRange, setDateRange] = useState({
    from: startOfDay(subMonths(new Date(), 1)),
    to: endOfDay(new Date()),
  });

  const [kpis, setKpis] = useState<AdvancedKPIs | null>(null);
  const [alertsOverTime, setAlertsOverTime] = useState<any[]>([]);
  const [hourlyTrends, setHourlyTrends] = useState<any[]>([]);
  const [severityDistribution, setSeverityDistribution] = useState<any[]>([]);
  const [topAlertTypes, setTopAlertTypes] = useState<any[]>([]);
  const [topActors, setTopActors] = useState<any[]>([]);

  useEffect(() => {
    loadData();
  }, [siteId, dateRange]);

  const loadData = async () => {
    setLoading(true);
    try {
      const fromISO = dateRange.from.toISOString();
      const toISO = dateRange.to.toISOString();

      // Fetch active silences first
      const { data: activeSilences } = await supabase
        .from('alert_silences')
        .select('alert_type')
        .or(`site_id.eq.${siteId},site_id.is.null`)
        .or('expires_at.is.null,expires_at.gt.now()');

      const silencedTypes = (activeSilences || []).map(s => s.alert_type).filter(Boolean) as string[];

      // Fetch alerts with same filters as Alertas tab
      const systemEvents = ['ip_blocked', 'mitigation_triggered', 'ip_unblocked', 'auto_mitigation'];
      const excludedTypes = [...new Set([...systemEvents, ...silencedTypes])];

      const query = supabase
        .from('alerts')
        .select('severity, event_type, created_at, occurred_at, status, acknowledged_at, resolved_at, details, source, description, summary')
        .eq('site_id', siteId)
        .gte('created_at', fromISO)
        .lte('created_at', toISO)
        .not('event_type', 'in', `(${excludedTypes.join(',')})`)
        .or('severity.neq.info,event_type.eq.auto_ip_block')
        .order('created_at', { ascending: true })
        .limit(5000);

      const { data: alerts } = await query;
      const allAlerts = alerts || [];

      // --- KPIs ---
      const now = Date.now();
      const h24 = now - 24 * 60 * 60 * 1000;
      const h48 = now - 48 * 60 * 60 * 1000;
      const d7 = now - 7 * 24 * 60 * 60 * 1000;

      const last24h = allAlerts.filter(a => new Date(a.created_at!).getTime() >= h24).length;
      const prev24h = allAlerts.filter(a => {
        const t = new Date(a.created_at!).getTime();
        return t >= h48 && t < h24;
      }).length;
      const last7d = allAlerts.filter(a => new Date(a.created_at!).getTime() >= d7).length;

      const resolved = allAlerts.filter(a => a.status === 'resolved');
      const resolutionRate = allAlerts.length > 0 ? Math.round(resolved.length / allAlerts.length * 100) : 0;

      // Avg response time (time to acknowledge)
      const ackTimes = allAlerts
        .filter(a => a.acknowledged_at && a.occurred_at)
        .map(a => (new Date(a.acknowledged_at!).getTime() - new Date(a.occurred_at!).getTime()) / 3600000);
      const avgResponseTime = ackTimes.length > 0 ? (ackTimes.reduce((s, t) => s + t, 0) / ackTimes.length).toFixed(1) : '0';

      const criticalCount = allAlerts.filter(a => a.severity === 'critical').length;

      setKpis({
        alertsLast24h: last24h,
        alertsLast7d: last7d,
        avgResponseTime,
        resolutionRate,
        criticalTrend: last24h > prev24h ? 'up' : last24h < prev24h ? 'down' : 'stable',
        alertVelocity: Math.round(last24h / 24 * 10) / 10,
        criticalCount,
        criticalPercentage: allAlerts.length > 0 ? Math.round(criticalCount / allAlerts.length * 10000) / 100 : 0,
        totalAlerts: allAlerts.length,
      });

      // --- Alerts Over Time ---
      const dateMap: Record<string, { critical: number; high: number; medium: number; low: number }> = {};
      allAlerts.forEach(a => {
        const day = a.created_at!.split('T')[0];
        if (!dateMap[day]) dateMap[day] = { critical: 0, high: 0, medium: 0, low: 0 };
        const sev = a.severity as string;
        if (sev === 'critical') dateMap[day].critical++;
        else if (sev === 'high') dateMap[day].high++;
        else if (sev === 'medium') dateMap[day].medium++;
        else dateMap[day].low++;
      });
      setAlertsOverTime(Object.entries(dateMap).map(([date, counts]) => ({ date, ...counts })).sort((a, b) => a.date.localeCompare(b.date)));

      // --- Hourly Trends ---
      const hourMap: Record<string, number> = {};
      for (let i = 0; i < 24; i++) hourMap[`${i.toString().padStart(2, '0')}:00`] = 0;
      allAlerts.forEach(a => {
        const h = new Date(a.created_at!).getHours();
        const key = `${h.toString().padStart(2, '0')}:00`;
        hourMap[key]++;
      });
      setHourlyTrends(Object.entries(hourMap).map(([hour, alerts]) => ({ hour, alerts })));

      // --- Severity Distribution ---
      const sevCounts = { Critical: 0, High: 0, Medium: 0, Low: 0 };
      allAlerts.filter(a => a.status !== 'resolved').forEach(a => {
        if (a.severity === 'critical') sevCounts.Critical++;
        else if (a.severity === 'high') sevCounts.High++;
        else if (a.severity === 'medium') sevCounts.Medium++;
        else sevCounts.Low++;
      });
      setSeverityDistribution([
        { name: 'critical', value: sevCounts.Critical, color: chartColors.critical },
        { name: 'high', value: sevCounts.High, color: chartColors.high },
        { name: 'medium', value: sevCounts.Medium, color: chartColors.medium },
        { name: 'low', value: sevCounts.Low, color: chartColors.low },
      ].filter(s => s.value > 0));

      // --- Top Alert Types ---
      const typeCounts: Record<string, number> = {};
      allAlerts.forEach(a => { typeCounts[a.event_type] = (typeCounts[a.event_type] || 0) + 1; });
      setTopAlertTypes(
        Object.entries(typeCounts)
          .map(([type, count]) => ({ type, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
      );

      // --- Top Actors ---
      const ipRegex = /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/;
      const ipCounts: Record<string, number> = {};
      allAlerts.forEach(a => {
        const details = (a.details as any) || {};
        const source = (a.source as any) || {};
        let ip = details.ip_address || details.ip || details.source_ip || details.attacker_ip || source.ip || source.ip_address;
        if (!ip) {
          const text = (a.description || '') + ' ' + (a.summary || '');
          const match = text.match(ipRegex);
          if (match) ip = match[0];
        }
        if (ip && ip !== 'Unknown') ipCounts[ip] = (ipCounts[ip] || 0) + 1;
      });
      setTopActors(
        Object.entries(ipCounts)
          .map(([ip, count]) => ({ ip, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
      );

    } catch (err) {
      console.error('Error loading domain overview:', err);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return <LoadingSpinner message={t('dom.loading_summary')} fullPage />;
  }

  return (
    <div className="space-y-4">
      {/* Date Range Selector - Matching General SIEM */}
      <div className="w-full py-1.5 px-3 mt-4 mb-4 rounded-lg border border-border/40 flex items-center justify-between bg-card">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-primary" />
          <div className="flex items-center gap-1 bg-muted/40 rounded-md px-1">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs font-medium hover:bg-primary/10 hover:text-primary transition-colors">
                  {format(dateRange.from, 'dd MMM yy')}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0 z-50 bg-popover" align="start">
                <Calendar mode="single" selected={dateRange.from} onSelect={date => date && setDateRange(prev => ({ ...prev, from: startOfDay(date) }))} initialFocus className="pointer-events-auto" disabled={date => date > new Date() || date > dateRange.to} />
              </PopoverContent>
            </Popover>
            <span className="text-muted-foreground/40 text-xs">—</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs font-medium hover:bg-primary/10 hover:text-primary transition-colors">
                  {format(dateRange.to, 'dd MMM yy')}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0 z-50 bg-popover" align="start">
                <Calendar mode="single" selected={dateRange.to} onSelect={date => date && setDateRange(prev => ({ ...prev, to: endOfDay(date) }))} initialFocus className="pointer-events-auto" disabled={date => date > new Date() || date < dateRange.from} />
              </PopoverContent>
            </Popover>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setDateRange({ from: startOfDay(subMonths(new Date(), 1)), to: endOfDay(new Date()) })} className="h-7 px-2 text-xs text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors">
          <RotateCcw className="h-3 w-3 mr-1" />
          {t('dom.last_month')}
        </Button>
      </div>

      {/* KPIs — tarjetas planas */}
      {kpis && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Card className="relative shadow-soft">
            <CardContent className="p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
              <div className="absolute top-3 left-3 h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                <Activity className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('dom.last_24h')}</span>
              <div className="text-3xl font-extrabold tracking-tight">{kpis.alertsLast24h}</div>
              <div className={`flex items-center gap-1 text-xs font-medium ${kpis.criticalTrend === 'up' ? 'text-destructive' : kpis.criticalTrend === 'down' ? 'text-success' : 'text-muted-foreground'}`}>
                {kpis.criticalTrend === 'up' && <TrendingUp className="h-3 w-3" />}
                {kpis.criticalTrend === 'down' && <TrendingDown className="h-3 w-3" />}
                {kpis.criticalTrend === 'stable' && <Minus className="h-3 w-3" />}
                <span>{t('dom.vs_yesterday')}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="relative shadow-soft">
            <CardContent className="p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
              <div className="absolute top-3 left-3 h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                <Shield className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('dom.last_week')}</span>
              <div className="text-3xl font-extrabold tracking-tight">{kpis.alertsLast7d}</div>
            </CardContent>
          </Card>

          <Card className="relative shadow-soft">
            <CardContent className="p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
              <div className="absolute top-3 left-3 h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('dom.velocity')}</span>
              <div className="text-3xl font-extrabold tracking-tight">{kpis.alertVelocity}<span className="text-lg font-bold text-muted-foreground">/h</span></div>
            </CardContent>
          </Card>

          <Card className="relative shadow-soft">
            <CardContent className="p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
              <div className="absolute top-3 left-3 h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                <CheckCircle className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('dom.resolution')}</span>
              <div className="text-3xl font-extrabold tracking-tight">{kpis.resolutionRate}<span className="text-lg font-bold text-muted-foreground">%</span></div>
            </CardContent>
          </Card>

          <Card className="relative shadow-soft">
            <CardContent className="p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
              <div className="absolute top-3 left-3 h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('dom.critical_alerts')}</span>
              <div className="text-3xl font-extrabold tracking-tight">{kpis.criticalCount}</div>
              <span className="text-xs font-medium text-destructive">{kpis.criticalPercentage}%</span>
            </CardContent>
          </Card>

          <Card className="relative shadow-soft">
            <CardContent className="p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
              <div className="absolute top-3 left-3 h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                <Activity className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('dom.total_alerts')}</span>
              <div className="text-3xl font-extrabold tracking-tight">{kpis.totalAlerts}</div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Charts */}
      <div className="space-y-6">
        {/* Alerts Over Time */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5" />
              {t('dom.alert_trend')}
            </CardTitle>
            <CardDescription>{"\n"}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <ChartContainer config={{
              critical: { label: severityLabels.critical, color: 'hsl(var(--destructive))' },
              high: { label: severityLabels.high, color: 'hsl(var(--warning))' },
              medium: { label: severityLabels.medium, color: 'hsl(var(--secondary))' },
              low: { label: severityLabels.low, color: 'hsl(var(--muted-foreground))' },
            }} className="h-[400px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={alertsOverTime} margin={{ top: 20, right: 30, left: 20, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={v => new Date(v).toLocaleDateString(language, { month: 'short', day: 'numeric' })} />
                  <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Area type="monotone" dataKey="critical" stackId="1" stroke="hsl(var(--destructive))" fill="hsl(var(--destructive))" fillOpacity={0.8} />
                  <Area type="monotone" dataKey="high" stackId="1" stroke="hsl(var(--warning))" fill="hsl(var(--warning))" fillOpacity={0.8} />
                  <Area type="monotone" dataKey="medium" stackId="1" stroke="hsl(var(--secondary))" fill="hsl(var(--secondary))" fillOpacity={0.8} />
                  <Area type="monotone" dataKey="low" stackId="1" stroke="hsl(var(--muted-foreground))" fill="hsl(var(--muted-foreground))" fillOpacity={0.8} />
                </AreaChart>
              </ResponsiveContainer>
            </ChartContainer>
          </CardContent>
        </Card>

        {/* Grid: Hourly + Severity + Types + Actors */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Hourly Trends */}
          <Card>
            <CardHeader>
              <CardTitle>{t('dom.hourly_trend')}</CardTitle>
              <CardDescription>{"\n"}</CardDescription>
            </CardHeader>
            <CardContent className="flex justify-center">
              <ChartContainer config={{ alerts: { label: t('afb.alerts'), color: 'hsl(var(--primary))' } }} className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={hourlyTrends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="hour" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                    <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Line type="monotone" dataKey="alerts" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ fill: 'hsl(var(--primary))', strokeWidth: 2, r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              </ChartContainer>
            </CardContent>
          </Card>

          {/* Severity Distribution */}
          <Card>
            <CardHeader>
              <CardTitle>{t('dom.severity_distribution')}</CardTitle>
              <CardDescription>{"\n"}</CardDescription>
            </CardHeader>
            <CardContent className="flex justify-center">
              <ChartContainer config={{
                critical: { label: severityLabels.critical, color: chartColors.critical },
                high: { label: severityLabels.high, color: chartColors.high },
                medium: { label: severityLabels.medium, color: chartColors.medium },
                low: { label: severityLabels.low, color: chartColors.low },
              }} className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={severityDistribution} cx="50%" cy="50%" outerRadius={80} innerRadius={40} dataKey="value" label={({ name, percent }) => `${severityLabels[name] ?? name} ${(percent * 100).toFixed(0)}%`} labelLine>
                      {severityDistribution.map((entry, index) => <Cell key={`cell-${index}`} fill={entry.color} />)}
                    </Pie>
                    <ChartTooltip content={<ChartTooltipContent />} />
                  </PieChart>
                </ResponsiveContainer>
              </ChartContainer>
            </CardContent>
          </Card>

          {/* Top Alert Types */}
          <Card>
            <CardHeader>
              <CardTitle>{t('dom.most_frequent_types')}</CardTitle>
              <CardDescription>{"\n"}</CardDescription>
            </CardHeader>
            <CardContent>
              {topAlertTypes.length > 0 ? (
                <div className="space-y-4">
                  {topAlertTypes.map((item, index) => (
                    <div key={item.type} className="space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <Badge variant="outline" className="shrink-0 w-8 h-8 p-0 flex items-center justify-center font-semibold">
                            {index + 1}
                          </Badge>
                          <span className="text-sm font-medium truncate" title={item.type}>{item.type}</span>
                        </div>
                        <span className="text-sm font-bold text-primary ml-4 shrink-0">{item.count} {t('dom.alerts_label')}</span>
                      </div>
                      <div className="relative h-2 bg-muted rounded-full overflow-hidden">
                        <div className="absolute top-0 left-0 h-full bg-gradient-to-r from-secondary to-primary rounded-full transition-all duration-500" style={{ width: `${item.count / (topAlertTypes[0]?.count || 1) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center h-[250px] text-muted-foreground">
                  <AlertTriangle className="h-12 w-12 mb-2 opacity-50" />
                  <p className="text-sm">{t('dom.no_data_available')}</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Top Actors */}
          <Card>
            <CardHeader>
              <CardTitle>{t('dom.most_active_ips')}</CardTitle>
              <CardDescription>{"\n"}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {topActors.slice(0, 5).map((actor, index) => (
                <div key={actor.ip} className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Badge variant="outline" className="w-6 h-6 p-0 flex items-center justify-center">{index + 1}</Badge>
                    <span className="font-mono text-sm">{actor.ip}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">{actor.count}</Badge>
                    <div className="w-20 bg-muted rounded-full h-2">
                      <div className="bg-secondary h-2 rounded-full" style={{ width: `${Math.min(100, actor.count / Math.max(...topActors.map(a => a.count)) * 100)}%` }} />
                    </div>
                  </div>
                </div>
              ))}
              {topActors.length === 0 && (
                <div className="text-center text-muted-foreground py-8">{t('dom.no_actor_data')}</div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
