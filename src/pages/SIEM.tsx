import { useState, useEffect, useRef, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CheckCircle, TrendUp as TrendingUp, TrendDown as TrendingDown, Minus, ArrowCounterClockwise as RotateCcw, Calendar as CalendarIcon } from "@phosphor-icons/react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { ResponsiveContainer, CartesianGrid, XAxis, YAxis, AreaChart, Area, LineChart, Line, PieChart, Pie, Cell } from "recharts";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useSites } from "@/hooks/useSites";
import { alertService } from "@/services/AlertService";
import { GlobalHardeningSection } from "@/components/siem/GlobalHardeningSection";
import { GlobalMitigationRulesSection } from "@/components/siem/GlobalMitigationRulesSection";
import { useCanonicalAlerts } from "@/hooks/useCanonicalAlerts";
import { AlertFilters } from "@/types/canonical-alerts";
import { format, subMonths, startOfDay, endOfDay } from "date-fns";
import { cn } from "@/lib/utils";
import { useSearchParams } from "react-router-dom";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { AlertsWorkbench } from "@/components/siem/AlertsWorkbench";
import { GlobalSystemSection } from "@/components/siem/GlobalSystemSection";
import { useLanguage } from "@/contexts/LanguageContext";
import { AlertSignalIcon, IpBlockIcon, SiemWpShieldIcon, VulnerabilityIcon, WordPressSiteIcon } from "@/components/icons/siemwp-icons";

type OverviewKPIs = {
  totalAlerts: number;
  criticalPercentage: number;
};

// Lee los filtros del SIEM guardados para un usuario. Si queda una clave global
// ('siem-canonical-filters'), se migra a la del usuario y se borra.
const loadStoredSiemFilters = (storageKey: string): AlertFilters | null => {
  const legacy = localStorage.getItem('siem-canonical-filters');
  const saved = localStorage.getItem(storageKey) ?? legacy;
  if (legacy) localStorage.removeItem('siem-canonical-filters');
  if (!saved) return null;
  try {
    const parsed = JSON.parse(saved) as AlertFilters;
    if (!localStorage.getItem(storageKey)) {
      localStorage.setItem(storageKey, saved);
    }
    return parsed;
  } catch {
    return null;
  }
};

const SIEM = () => {
  const {
    toast
  } = useToast();
  const { t, language } = useLanguage();
  const {
    sites,
    loading: sitesLoading
  } = useSites();

  // Use canonical alerts hook for global SIEM (no siteId = all domains).
  // El objeto completo se pasa al AlertsWorkbench, que orquesta el fetch
  // paginado y su propio spinner de primera carga; la página solo consume
  // las métricas para su chrome.
  const canonical = useCanonicalAlerts(undefined, { autoFetch: false });
  const { fetchMetrics: fetchCanonicalMetrics } = canonical;
  const [kpis, setKpis] = useState<OverviewKPIs | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartsLoading, setChartsLoading] = useState(true);
  // Read/unread is persisted in DB via alert.status field
  // 'open' = unread, 'acknowledged'/'resolved' = read

  // Filtros persistidos por usuario: dos cuentas en un mismo navegador no los
  // comparten.
  const { user } = useAuth();
  const filtersStorageKey = user?.id ? `siem-canonical-filters:${user.id}` : null;
  const filtersLoadedRef = useRef(false);
  const [canonicalFilters, setCanonicalFilters] = useState<AlertFilters>(() => {
    if (!filtersStorageKey) return {};
    filtersLoadedRef.current = true;
    return loadStoredSiemFilters(filtersStorageKey) ?? {};
  });
  // Hidratación tardía: si el usuario aún no estaba resuelto en el primer
  // render, cargar sus filtros en cuanto lo esté.
  useEffect(() => {
    if (!filtersStorageKey || filtersLoadedRef.current) return;
    filtersLoadedRef.current = true;
    const stored = loadStoredSiemFilters(filtersStorageKey);
    if (stored) setCanonicalFilters(stored);
  }, [filtersStorageKey]);

  // Date range state - default to one month back
  const [dateRange, setDateRange] = useState<{
    from: Date;
    to: Date;
  }>({
    from: startOfDay(subMonths(new Date(), 1)),
    to: endOfDay(new Date())
  });
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeMainTab, setActiveMainTab] = useState('overview');
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(new Set(['overview']));

  const handleMainTabChange = (value: string) => {
    setMountedTabs(prev => {
      if (prev.has(value)) return prev;
      return new Set(prev).add(value);
    });
    setActiveMainTab(value);
  };

  // Chart data states
  const [alertsOverTime, setAlertsOverTime] = useState([]);
  const [topAlertTypes, setTopAlertTypes] = useState([]);
  const [topActors, setTopActors] = useState([]);
  const [hourlyTrends, setHourlyTrends] = useState([]);
  const [severityDistribution, setSeverityDistribution] = useState([]);
  const [advancedKPIs, setAdvancedKPIs] = useState(null);
  const [canonicalMetrics, setCanonicalMetrics] = useState({
    totalAlerts: 0,
    openAlerts: 0,
    criticalAlerts: 0,
    highAlerts: 0,
    mediumAlerts: 0,
    lowAlerts: 0,
    resolvedAlerts: 0,
    alertsLast24h: 0
  });


  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setChartsLoading(true);

      const [metricsData, overviewData] = await Promise.all([
        fetchCanonicalMetrics(),
        alertService.getOverviewData(dateRange),
      ]);

      setCanonicalMetrics(metricsData);
      setKpis({
        totalAlerts: metricsData.totalAlerts,
        criticalPercentage: metricsData.totalAlerts > 0
          ? metricsData.criticalAlerts / metricsData.totalAlerts * 100
          : 0,
      });
      setAdvancedKPIs(overviewData.advancedKPIs);
      setAlertsOverTime(overviewData.alertsOverTime);
      setTopAlertTypes(overviewData.topAlertTypes);
      setTopActors(overviewData.topActors);
      setHourlyTrends(overviewData.hourlyTrends);
      setSeverityDistribution(overviewData.severityDistribution);
    } catch (error) {
      toast({
        title: t('common.error'),
        description: t('siem_p.error_loading'),
        variant: "destructive"
      });
    } finally {
      setLoading(false);
      setChartsLoading(false);
    }
  }, [dateRange, fetchCanonicalMetrics, toast, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Canonical alert handlers
  const handleCanonicalFiltersChange = (newFilters: AlertFilters) => {
    setCanonicalFilters(newFilters);
    if (filtersStorageKey) localStorage.setItem(filtersStorageKey, JSON.stringify(newFilters));
  };
  const handleResetCanonicalFilters = () => {
    setCanonicalFilters({});
    if (filtersStorageKey) localStorage.removeItem(filtersStorageKey);
  };

  const chartColors = {
    critical: '#475569',
    high: '#EF4444',
    medium: '#FB923C',
    low: '#F59E0B'
  };
  return <div className="space-y-8">
      <Tabs value={activeMainTab} onValueChange={handleMainTabChange} className="w-full">
        <TabsList className="grid w-full grid-cols-5">
          <TabsTrigger value="overview" className="transition-all duration-300">{t('siem_p.tab_overview')}</TabsTrigger>
          <TabsTrigger value="alerts" className="transition-all duration-300">{t('siem_p.tab_alerts')}</TabsTrigger>
          <TabsTrigger value="system" className="transition-all duration-300">{t('siem_p.tab_system')}</TabsTrigger>
          <TabsTrigger value="hardening" className="transition-all duration-300">{t('siem_p.tab_hardening')}</TabsTrigger>
          <TabsTrigger value="mitigation-rules" className="transition-all duration-300">{t('siem_p.tab_rules')}</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" forceMount className={cn("space-y-4 mt-4", activeMainTab !== "overview" && "hidden")}>
          {/* Date Range Selector - Minimalist Full Width */}
          <div className="w-full py-1.5 px-3 mt-4 mb-4 rounded-lg border border-border/40 flex items-center justify-between bg-card">
            <div className="flex items-center gap-2">
              <CalendarIcon className="h-3.5 w-3.5 text-primary" />
              <div className="flex items-center gap-1 bg-muted/40 rounded-md px-1">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs font-medium hover:bg-primary/10 hover:text-primary transition-colors">
                      {dateRange.from ? format(dateRange.from, "dd MMM yy") : t('siem.start')}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 z-50 bg-popover" align="start">
                    <Calendar mode="single" selected={dateRange.from} onSelect={date => date && setDateRange(prev => ({
                    ...prev,
                    from: startOfDay(date)
                  }))} initialFocus className="pointer-events-auto" disabled={date => date > new Date() || date > dateRange.to} />
                  </PopoverContent>
                </Popover>
                
                <span className="text-muted-foreground/40 text-xs">—</span>
                
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs font-medium hover:bg-primary/10 hover:text-primary transition-colors">
                      {dateRange.to ? format(dateRange.to, "dd MMM yy") : t('siem.end')}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 z-50 bg-popover" align="start">
                    <Calendar mode="single" selected={dateRange.to} onSelect={date => date && setDateRange(prev => ({
                    ...prev,
                    to: endOfDay(date)
                  }))} initialFocus className="pointer-events-auto" disabled={date => date > new Date() || date < dateRange.from} />
                  </PopoverContent>
                </Popover>
              </div>
            </div>
            
            <Button variant="ghost" size="sm" onClick={() => {
            setDateRange({
              from: startOfDay(subMonths(new Date(), 1)),
              to: endOfDay(new Date())
            });
          }} className="h-7 px-2 text-xs text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors">
              <RotateCcw className="h-3 w-3 mr-1" />
              {t('siem_p.last_month')}
            </Button>
          </div>

          {loading ? <LoadingSpinner message={t('siem_p.loading_siem')} fullPage /> : <>
          {/* KPIs — tarjetas planas */}
          {kpis && advancedKPIs && <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Card className="relative shadow-soft">
                <CardContent className="relative p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
                  <AlertSignalIcon className="absolute right-5 top-5 h-5 w-5 text-muted-foreground" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('siem_p.last_24h')}</span>
                  <div className="text-3xl font-extrabold tracking-tight">{advancedKPIs.alertsLast24h}</div>
                  <div className={`flex items-center gap-1 text-xs font-medium ${advancedKPIs.criticalTrend === 'up' ? 'text-destructive' : advancedKPIs.criticalTrend === 'down' ? 'text-success' : 'text-muted-foreground'}`}>
                    {advancedKPIs.criticalTrend === 'up' && <TrendingUp className="h-3 w-3" />}
                    {advancedKPIs.criticalTrend === 'down' && <TrendingDown className="h-3 w-3" />}
                    {advancedKPIs.criticalTrend === 'stable' && <Minus className="h-3 w-3" />}
                    <span>{t('siem_p.vs_yesterday')}</span>
                  </div>
                </CardContent>
              </Card>

              <Card className="relative shadow-soft">
                <CardContent className="relative p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
                  <SiemWpShieldIcon className="absolute right-5 top-5 h-5 w-5 text-muted-foreground" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('siem_p.last_week')}</span>
                  <div className="text-3xl font-extrabold tracking-tight">{advancedKPIs.alertsLast7d}</div>
                </CardContent>
              </Card>

              <Card className="relative shadow-soft">
                <CardContent className="relative p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
                  <CheckCircle className="absolute right-5 top-5 h-5 w-5 text-muted-foreground" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('siem_p.resolution')}</span>
                  <div className="text-3xl font-extrabold tracking-tight">{advancedKPIs.resolutionRate}<span className="text-lg font-bold text-muted-foreground">%</span></div>
                </CardContent>
              </Card>

              <Card className="relative shadow-soft">
                <CardContent className="relative p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
                  <WordPressSiteIcon className="absolute right-5 top-5 h-5 w-5 text-muted-foreground" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('siem_p.total_domains')}</span>
                  <div className="text-3xl font-extrabold tracking-tight">{sitesLoading ? '-' : sites.length}</div>
                </CardContent>
              </Card>

              <Card className="relative shadow-soft">
                <CardContent className="relative p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
                  <CheckCircle className="absolute right-5 top-5 h-5 w-5 text-muted-foreground" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('siem.active_domains')}</span>
                  <div className="text-3xl font-extrabold tracking-tight">
                    {sitesLoading ? '-' : sites.filter(s => s.status === 'active').length}
                  </div>
                  <span className="text-xs font-medium text-success">
                    {sites.length > 0 ? Math.round(sites.filter(s => s.status === 'active').length / sites.length * 100) : 0}% {t('siem.online')}
                  </span>
                </CardContent>
              </Card>

              <Card className="relative shadow-soft">
                <CardContent className="relative p-5 flex flex-col items-center justify-center text-center min-h-[110px] gap-1">
                  <VulnerabilityIcon className="absolute right-5 top-5 h-5 w-5 text-muted-foreground" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('siem.critical_issues')}</span>
                  <div className="text-3xl font-extrabold tracking-tight">
                    {Math.round(kpis.totalAlerts * kpis.criticalPercentage / 100)}
                  </div>
                  <span className="text-xs font-medium text-destructive">{kpis.criticalPercentage.toFixed(1)}%</span>
                </CardContent>
              </Card>
            </div>}

          {/* All Charts from Dashboard */}
          <div className="space-y-6">
            {/* Alerts Over Time - Large Area Chart */}
            <Card className="col-span-full">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertSignalIcon className="h-6 w-6" />
                  {t('siem_p.alerts_over_time')}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <ChartContainer config={{
                  critical: {
                    label: t('notif_rule.sev_critical'),
                    color: "hsl(var(--destructive))"
                  },
                  high: {
                    label: t('notif_rule.sev_high'),
                    color: "hsl(var(--warning))"
                  },
                  medium: {
                    label: t('notif_rule.sev_medium'),
                    color: "hsl(var(--secondary))"
                  },
                  low: {
                    label: t('notif_rule.sev_low'),
                    color: "hsl(var(--muted-foreground))"
                  }
                }} className="h-[400px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={alertsOverTime} margin={{
                      top: 20,
                      right: 30,
                      left: 20,
                      bottom: 20
                    }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={value => new Date(value).toLocaleDateString(language === 'es' ? 'es' : 'en', {
                        month: 'short',
                        day: 'numeric'
                      })} />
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

            {/* Charts Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Hourly Trends */}
              <Card>
                <CardHeader>
                   <CardTitle>{t('siem_p.hourly_pattern')}</CardTitle>                </CardHeader>
                <CardContent className="flex justify-center">
                  <ChartContainer config={{
                    alerts: {
                      label: t('siem_p.tab_alerts'),
                      color: "hsl(var(--primary))"
                    }
                  }} className="h-[250px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={hourlyTrends}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="hour" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                        <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                        <ChartTooltip content={<ChartTooltipContent />} />
                        <Line type="monotone" dataKey="alerts" stroke="hsl(var(--primary))" strokeWidth={2} dot={{
                          fill: "hsl(var(--primary))",
                          strokeWidth: 2,
                          r: 4
                        }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </ChartContainer>
                </CardContent>
              </Card>

              {/* Severity Distribution - Pie Chart */}
              <Card>
                <CardHeader>
                  <CardTitle>{t('siem_p.severity_dist')}</CardTitle>                </CardHeader>
                <CardContent className="flex justify-center">
                  <ChartContainer config={{
                    critical: {
                      label: t('notif_rule.sev_critical'),
                      color: chartColors.critical
                    },
                    high: {
                      label: t('notif_rule.sev_high'),
                      color: chartColors.high
                    },
                    medium: {
                      label: t('notif_rule.sev_medium'),
                      color: chartColors.medium
                    },
                    low: {
                      label: t('notif_rule.sev_low'),
                      color: chartColors.low
                    }
                  }} className="h-[250px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={severityDistribution} cx="50%" cy="50%" outerRadius={80} innerRadius={40} dataKey="value" label={({
                          name,
                          percent
                        }) => `${name} ${(percent * 100).toFixed(0)}%`} labelLine={true}>
                          {severityDistribution.map((entry, index) => <Cell key={`cell-${index}`} fill={entry.color || chartColors[entry.name?.toLowerCase()] || chartColors.low} />)}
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
                  <CardTitle>{t('siem_p.top_types')}</CardTitle>                </CardHeader>
                <CardContent>
                  {topAlertTypes.length > 0 ? <div className="space-y-4">
                      {topAlertTypes.map((item, index) => <div key={item.type} className="space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              <Badge variant="outline" className="shrink-0 w-8 h-8 p-0 flex items-center justify-center font-semibold">
                                {index + 1}
                              </Badge>
                              <span className="text-sm font-medium truncate" title={item.type}>
                                {item.type}
                              </span>
                            </div>
                            <span className="text-sm font-bold text-primary ml-4 shrink-0">
                              {item.count} {t('siem_p.alerts_col')}
                            </span>
                          </div>
                          <div className="relative h-2 bg-muted rounded-full overflow-hidden">
                            <div className="absolute top-0 left-0 h-full bg-gradient-to-r from-secondary to-primary rounded-full transition-all duration-500" style={{
                          width: `${item.count / (topAlertTypes[0]?.count || 1) * 100}%`
                        }} />
                          </div>
                        </div>)}
                    </div> : <div className="flex flex-col items-center justify-center h-[250px] text-muted-foreground">
                      <VulnerabilityIcon className="h-14 w-14 mb-2 opacity-50" />
                      <p className="text-sm">{t('siem_p.no_data')}</p>
                    </div>}
                </CardContent>
              </Card>

              {/* Top Actors */}
              <Card className="flex flex-col">
                <CardHeader>
                  <CardTitle>{t('siem_p.top_ips')}</CardTitle>
                </CardHeader>
                <CardContent className="flex-1 flex flex-col justify-between">
                  {topActors.length > 0 ? (
                    <div className="space-y-3">
                      {topActors.slice(0, 5).map((actor, index) => {
                        const maxCount = Math.max(...topActors.map(a => a.count));
                        const pct = Math.min(100, (actor.count / maxCount) * 100);
                        return (
                          <div key={actor.ip} className="group">
                            <div className="flex items-center justify-between mb-1.5">
                              <div className="flex items-center gap-3">
                                <div className={cn(
                                  "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold",
                                  index === 0 && "bg-destructive/15 text-destructive",
                                  index === 1 && "bg-warning/15 text-warning",
                                  index === 2 && "bg-primary/15 text-primary",
                                  index > 2 && "bg-muted text-muted-foreground"
                                )}>
                                  {index + 1}
                                </div>
                                <span className="font-mono text-sm group-hover:text-primary transition-colors">{actor.ip}</span>
                              </div>
                              <span className="text-sm font-semibold tabular-nums">{actor.count}</span>
                            </div>
                            <div className="ml-10 h-2 bg-muted rounded-full overflow-hidden">
                              <div
                                className={cn(
                                  "h-full rounded-full transition-all duration-500",
                                  index === 0 && "bg-destructive/70",
                                  index === 1 && "bg-warning/70",
                                  index === 2 && "bg-primary/70",
                                  index > 2 && "bg-muted-foreground/40"
                                )}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-[250px] text-muted-foreground">
                      <IpBlockIcon className="h-14 w-14 mb-2 opacity-50" />
                      <p className="text-sm">{t('siem_p.no_actor_data')}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
            </>}
        </TabsContent>

        <TabsContent value="alerts" forceMount className={cn("space-y-6 mt-4", activeMainTab !== "alerts" && "hidden")}>
          <>
              {/* Alerts Management */}
              <AlertsWorkbench
                data={canonical}
                showDomainColumn
                domains={sites.map(site => ({
                  id: site.id,
                  name: site.name,
                  domain: site.domain
                }))}
                filters={canonicalFilters}
                onFiltersChange={handleCanonicalFiltersChange}
                onFiltersReset={handleResetCanonicalFilters}
                focusAlertId={searchParams.get('alert')}
                onFocusHandled={() => {
                  setSearchParams(prev => {
                    const next = new URLSearchParams(prev);
                    next.delete('alert');
                    return next;
                  }, { replace: true });
                }}
              />
          </>
        </TabsContent>


        <TabsContent value="hardening" forceMount className={cn("space-y-6 mt-4", activeMainTab !== "hardening" && "hidden")}>
          {mountedTabs.has("hardening") && <GlobalHardeningSection />}
        </TabsContent>

        <TabsContent value="mitigation-rules" forceMount className={cn("space-y-6 mt-4", activeMainTab !== "mitigation-rules" && "hidden")}>
          {mountedTabs.has("mitigation-rules") && <GlobalMitigationRulesSection />}
        </TabsContent>

        <TabsContent value="system" forceMount className={cn("space-y-6 mt-4", activeMainTab !== "system" && "hidden")}>
          {mountedTabs.has("system") && <GlobalSystemSection />}
        </TabsContent>
      </Tabs>
    </div>;
};
export default SIEM;
