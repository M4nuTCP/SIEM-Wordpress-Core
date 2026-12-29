import { useMemo } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { DemoFavicon } from '@/components/demo/demo-favicons';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, ArrowSquareOut as ExternalLink, SignIn as LogIn, CheckCircle, Clock, Warning as AlertTriangle, Plugs, ShieldWarning as ShieldAlert } from '@phosphor-icons/react';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { ResponsiveContainer, AreaChart, Area, CartesianGrid, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { demoDomains } from '@/components/demo/DemoData';
import { applyDemoLink } from '@/components/demo/demo-link-store';
import { DEMO_CANONICAL_ALERTS } from '@/components/demo/demo-canonical-alerts';
import { DemoAlertsPanel } from '@/components/demo/DemoAlertsPanel';
import { DEMO_ALERTS_OVER_TIME } from '@/data/demoData';
import { useLanguage } from '@/contexts/LanguageContext';
import { AlertSignalIcon, HardeningIcon, WordPressSiteIcon } from '@/components/icons/siemwp-icons';

// Plugins mock del sitio demo (nombres propios, no se traducen).
const PLUGINS = [
  { name: 'WooCommerce', version: '8.4.0', latest: '8.5.1', vulnerable: true },
  { name: 'Wordfence Security', version: '7.11.5', latest: '7.11.5', vulnerable: false },
  { name: 'Yoast SEO', version: '21.8', latest: '21.8', vulnerable: false },
  { name: 'WP Super Cache', version: '1.11.0', latest: '1.12.0', vulnerable: false },
  { name: 'Contact Form 7', version: '5.8.4', latest: '5.9.1', vulnerable: false },
  { name: 'Elementor', version: '3.18.3', latest: '3.18.3', vulnerable: false },
];

const HARDENING_RULES = [
  { key: 'hcv.feat.xmlrpc.name', enabled: true },
  { key: 'hcv.feat.rest-api.name', enabled: false },
  { key: 'hcv.feat.rename-login.name', enabled: false },
  { key: 'hcv.feat.limit-login.name', enabled: true },
  { key: 'hcv.feat.block-enum.name', enabled: true },
  { key: 'hcv.feat.protect-paths.name', enabled: true },
  { key: 'hcv.feat.hide-version.name', enabled: true },
  { key: 'hcv.feat.hide-login-errors.name', enabled: true },
];

const MITIGATION_RULES = [
  { key: 'demo.dd.mitigation.rule.0', runs: 23 },
  { key: 'demo.dd.mitigation.rule.1', runs: 8 },
  { key: 'demo.dd.mitigation.rule.2', runs: 3 },
];

// Detalle por dominio de la demo: misma estructura que DomainDetail real
// (header con Volver + avatar + acciones, 6 tabs con ?tab=), con los datos
// canónicos del dominio (DemoData + DEMO_CANONICAL_ALERTS por siteId).
export default function DemoDomainDetail() {
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const { name } = useParams<{ name: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'alerts';
  const handleTabChange = (value: string) => {
    setSearchParams({ tab: value }, { replace: true });
  };

  // Con el enlazado simulado superpuesto: si el visitante completó el
  // mini-wizard, promo.example llega aquí ya activa (sin suscripción: el
  // layout de la demo re-monta el contenido al navegar).
  const domains = applyDemoLink(demoDomains);
  const domainData = domains.find(d => d.domain.replace(/\./g, '-') === name) || domains[0];
  const paired = domainData.siteId !== null;

  const siteAlerts = useMemo(
    () => DEMO_CANONICAL_ALERTS.filter(a => a.site_id === domainData.siteId),
    [domainData.siteId]
  );

  // KPIs del Resumen derivados de las alertas reales del sitio.
  const overviewStats = useMemo(() => {
    const total = siteAlerts.length;
    const critical = siteAlerts.filter(a => a.severity === 'critical').length;
    const high = siteAlerts.filter(a => a.severity === 'high').length;
    const medium = siteAlerts.filter(a => a.severity === 'medium').length;
    const low = siteAlerts.filter(a => a.severity === 'low').length;
    const open = siteAlerts.filter(a => a.status === 'open').length;
    const resolved = siteAlerts.filter(a => a.status === 'resolved').length;
    const lastAlert = siteAlerts.reduce<string | null>(
      (max, a) => (!max || new Date(a.created_at) > new Date(max) ? a.created_at : max),
      null
    );
    return {
      total,
      critical,
      high,
      medium,
      low,
      open,
      resolutionRate: total > 0 ? Math.round((resolved / total) * 100) : 0,
      lastAlert,
    };
  }, [siteAlerts]);

  // La serie global de 7 días escalada al peso del sitio (15 alertas en total
  // en DEMO_ALERTS): así cada dominio muestra una actividad proporcional.
  const overviewSeries = useMemo(() => {
    const scale = siteAlerts.length / 15;
    return DEMO_ALERTS_OVER_TIME.map(point => ({
      date: point.date,
      critical: Math.round(point.critical * scale),
      high: Math.round(point.high * scale),
      medium: Math.round(point.medium * scale),
      low: Math.round(point.low * scale),
    }));
  }, [siteAlerts.length]);

  const handleDemo = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), {
      description: t('demo.toast.disabled', { action })
    });
  };

  const emptyState = (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-14 text-center">
        <Plugs className="h-12 w-12 text-muted-foreground/50 mb-3" />
        <p className="text-base font-semibold text-foreground">{t('demo.dd.empty.title')}</p>
        <p className="text-sm text-muted-foreground mt-1 max-w-md">{t('demo.dd.empty.desc')}</p>
      </CardContent>
    </Card>
  );

  const severityBars = [
    { label: t('demo.siem.alerts.severity.critical'), value: overviewStats.critical, badge: 'bg-slate-800/10 text-slate-800 border-slate-800/20 dark:bg-white/10 dark:text-white dark:border-white/20', bar: 'bg-slate-800 dark:bg-white' },
    { label: t('demo.siem.alerts.severity.high'), value: overviewStats.high, badge: 'bg-red-600/10 text-red-600 border-red-600/20', bar: 'bg-red-600' },
    { label: t('demo.siem.alerts.severity.medium'), value: overviewStats.medium, badge: 'bg-orange-500/10 text-orange-600 border-orange-500/20', bar: 'bg-orange-600' },
    { label: t('demo.siem.alerts.severity.low'), value: overviewStats.low, badge: 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20', bar: 'bg-yellow-600' },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <Button variant="outline" onClick={() => navigate('/demo/domains')} className="flex items-center gap-2 shrink-0">
            <ArrowLeft className="h-4 w-4" />
            {t('demo.dd.back')}
          </Button>
          <div className="flex items-center gap-3 min-w-0">
            <DemoFavicon domain={domainData.domain} size={36} className="rounded-lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight truncate">{domainData.domain}</h1>
                {paired ? (
                  <Badge className="bg-success/10 text-success border-success/20 shrink-0">{t('demo.dd.status.online')}</Badge>
                ) : (
                  <Badge className="bg-warning/10 text-warning border-warning/20 shrink-0">{t('demo.dd.status.pending')}</Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground truncate">{domainData.name}</p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => handleDemo(t('demo.dd.action.open_plugin'))} className="flex items-center gap-2 justify-center">
            <ExternalLink className="h-4 w-4" />
            {t('demo.dd.go_to_plugin')}
          </Button>
          <Button variant="outline" onClick={() => handleDemo(t('demo.dd.action.wp_admin'))} className="flex items-center gap-2 justify-center">
            <LogIn className="h-4 w-4" />
            {t('demo.dd.go_to_wp_admin')}
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="w-full grid grid-cols-3 sm:grid-cols-6 h-auto">
          <TabsTrigger value="alerts" className="text-xs sm:text-sm">{t('demo.dd.tab.alerts')}</TabsTrigger>
          <TabsTrigger value="wordpress" className="text-xs sm:text-sm">{t('demo.dd.tab.system')}</TabsTrigger>
          <TabsTrigger value="config" className="text-xs sm:text-sm">{t('demo.dd.tab.mitigation')}</TabsTrigger>
          <TabsTrigger value="hardening" className="text-xs sm:text-sm">{t('demo.dd.tab.hardening')}</TabsTrigger>
          <TabsTrigger value="overview" className="text-xs sm:text-sm">{t('demo.dd.tab.overview')}</TabsTrigger>
          <TabsTrigger value="rules" className="text-xs sm:text-sm">{t('demo.dd.tab.settings')}</TabsTrigger>
        </TabsList>

        {/* ALERTAS */}
        <TabsContent value="alerts" className="mt-6">
          {paired ? <DemoAlertsPanel alerts={siteAlerts} showDomainColumn={false} /> : emptyState}
        </TabsContent>

        {/* SISTEMA */}
        <TabsContent value="wordpress" className="mt-6 space-y-4">
          {paired ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Card><CardContent className="p-4 text-center"><p className="text-xs text-muted-foreground">{t('demo.dd.system.wordpress')}</p><p className="text-lg font-bold">6.7.1</p></CardContent></Card>
                <Card><CardContent className="p-4 text-center"><p className="text-xs text-muted-foreground">{t('demo.dd.system.php')}</p><p className="text-lg font-bold">8.2.14</p></CardContent></Card>
                <Card><CardContent className="p-4 text-center"><p className="text-xs text-muted-foreground">{t('demo.dd.system.plugins')}</p><p className="text-lg font-bold">{PLUGINS.length}</p></CardContent></Card>
                <Card><CardContent className="p-4 text-center"><p className="text-xs text-muted-foreground">{t('demo.dd.system.siemwp_plugin')}</p><p className="text-lg font-bold">{domainData.pluginVersion}</p></CardContent></Card>
              </div>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <WordPressSiteIcon className="h-5 w-5 text-primary" />
                    {t('demo.dd.system.plugins_title')}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">{t('demo.dd.system.head_plugin')}</TableHead>
                        <TableHead className="text-xs">{t('demo.dd.system.head_version')}</TableHead>
                        <TableHead className="text-xs">{t('demo.dd.system.head_latest')}</TableHead>
                        <TableHead className="text-xs">{t('demo.dd.system.head_status')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {PLUGINS.map((p, i) => (
                        <TableRow key={i}>
                          <TableCell className="font-medium">{p.name}</TableCell>
                          <TableCell className="font-mono text-sm text-muted-foreground">{p.version}</TableCell>
                          <TableCell className="font-mono text-sm text-muted-foreground">{p.latest}</TableCell>
                          <TableCell>
                            {p.vulnerable ? (
                              <Badge className="bg-destructive/10 text-destructive border-destructive/20 text-[10px]">{t('demo.dd.system.status.vulnerable')}</Badge>
                            ) : p.version !== p.latest ? (
                              <Badge className="bg-warning/10 text-warning border-warning/20 text-[10px]">{t('demo.dd.system.status.update')}</Badge>
                            ) : (
                              <Badge className="bg-success/10 text-success border-success/20 text-[10px]">{t('demo.dd.system.status.ok')}</Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </>
          ) : emptyState}
        </TabsContent>

        {/* MITIGACIÓN */}
        <TabsContent value="config" className="mt-6 space-y-4">
          {paired ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-primary" />
                  {t('demo.dd.mitigation.title')}
                </CardTitle>
                <CardDescription>{t('demo.dd.mitigation.desc')}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {MITIGATION_RULES.map((rule, i) => (
                    <div key={i} className="flex items-center justify-between p-3 rounded-lg border border-border">
                      <div className="flex items-center gap-3">
                        <div className="w-2.5 h-2.5 rounded-full bg-success" />
                        <div>
                          <p className="text-sm font-medium">{t(`${rule.key}.name`)}</p>
                          <p className="text-xs text-muted-foreground">{t(`${rule.key}.trigger`)} → {t(`${rule.key}.action`)}</p>
                        </div>
                      </div>
                      <Badge variant="secondary" className="text-xs">{t('demo.dd.mitigation.runs', { count: rule.runs })}</Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : emptyState}
        </TabsContent>

        {/* HARDENING */}
        <TabsContent value="hardening" className="mt-6 space-y-4">
          {paired ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <HardeningIcon className="h-5 w-5 text-primary" />
                  {t('demo.dd.hardening.title')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {HARDENING_RULES.map((item, i) => (
                    <div key={i} className="flex items-center justify-between p-3 rounded-lg border border-border">
                      <div className="flex items-center gap-3">
                        <div className={`w-2.5 h-2.5 rounded-full ${item.enabled ? 'bg-success' : 'bg-muted-foreground/30'}`} />
                        <span className="text-sm font-medium">{t(item.key)}</span>
                      </div>
                      <Button variant={item.enabled ? 'outline' : 'default'} size="sm" onClick={() => handleDemo(t('demo.dd.action.hardening_change'))}>
                        {item.enabled ? t('demo.dd.hardening.disable') : t('demo.dd.hardening.enable')}
                      </Button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : emptyState}
        </TabsContent>

        {/* RESUMEN */}
        <TabsContent value="overview" className="mt-6 space-y-4">
          {paired ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <Card className="border-0 bg-gradient-to-br from-primary/5 to-primary/10">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center min-h-[90px]">
                    <AlertSignalIcon className="h-4 w-4 text-primary mb-1" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.overview.kpi.total')}</span>
                    <div className="text-2xl font-extrabold">{overviewStats.total}</div>
                  </CardContent>
                </Card>
                <Card className="border-0 bg-gradient-to-br from-destructive/5 to-destructive/10">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center min-h-[90px]">
                    <AlertTriangle className="h-4 w-4 text-destructive mb-1" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.overview.kpi.critical')}</span>
                    <div className="text-2xl font-extrabold text-destructive">{overviewStats.critical}</div>
                  </CardContent>
                </Card>
                <Card className="border-0 bg-gradient-to-br from-warning/5 to-warning/10">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center min-h-[90px]">
                    <Clock className="h-4 w-4 text-warning mb-1" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.overview.kpi.open')}</span>
                    <div className="text-2xl font-extrabold text-warning">{overviewStats.open}</div>
                  </CardContent>
                </Card>
                <Card className="border-0 bg-gradient-to-br from-success/5 to-success/10">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center min-h-[90px]">
                    <CheckCircle className="h-4 w-4 text-success mb-1" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.overview.kpi.resolution')}</span>
                    <div className="text-2xl font-extrabold text-success">{overviewStats.resolutionRate}%</div>
                  </CardContent>
                </Card>
                <Card className="border-0 bg-gradient-to-br from-secondary/5 to-secondary/10 col-span-2 md:col-span-1">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center min-h-[90px]">
                    <Clock className="h-4 w-4 text-secondary mb-1" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.overview.kpi.last_alert')}</span>
                    <div className="text-sm font-extrabold">
                      {overviewStats.lastAlert ? new Date(overviewStats.lastAlert).toLocaleString(language, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'}
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-base sm:text-lg">{t('demo.dd.overview.chart.title')}</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">{t('demo.dd.overview.chart.desc')}</CardDescription>
                </CardHeader>
                <CardContent className="px-2 sm:px-6">
                  <ChartContainer config={{
                    critical: { label: t('demo.siem.charts.severity.critical'), color: 'hsl(var(--destructive))' },
                    high: { label: t('demo.siem.charts.severity.high'), color: 'hsl(var(--warning))' },
                    medium: { label: t('demo.siem.charts.severity.medium'), color: 'hsl(var(--secondary))' },
                    low: { label: t('demo.siem.charts.severity.low'), color: 'hsl(var(--muted-foreground))' }
                  }} className="h-[250px] sm:h-[300px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overviewSeries} margin={{ top: 20, right: 30, left: 20, bottom: 20 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={value => new Date(value).toLocaleDateString(language, { month: 'short', day: 'numeric' })} />
                        <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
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

              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-base sm:text-lg">{t('demo.dd.overview.severity.title')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    {severityBars.map(bar => (
                      <div key={bar.label} className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-muted-foreground">{bar.label}</span>
                          <Badge className={bar.badge}>{bar.value}</Badge>
                        </div>
                        <div className="h-2 bg-muted rounded-full overflow-hidden">
                          <div className={`h-full ${bar.bar} transition-all duration-500`} style={{
                            width: `${overviewStats.total > 0 ? (bar.value / overviewStats.total) * 100 : 0}%`
                          }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </>
          ) : emptyState}
        </TabsContent>

        {/* AJUSTES */}
        <TabsContent value="rules" className="mt-6 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('demo.dd.settings.title')}</CardTitle>
              <CardDescription>{t('demo.dd.settings.desc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.settings.name')}</p>
                  <p className="text-sm font-medium">{domainData.name}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.settings.environment')}</p>
                  <p className="text-sm font-medium">{domainData.environment === 'production' ? t('demo.dd.settings.env.production') : t('demo.dd.settings.env.staging')}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.settings.client')}</p>
                  <p className="text-sm font-medium">{domainData.client}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('demo.dd.settings.created')}</p>
                  <p className="text-sm font-medium">{new Date(domainData.createdAt).toLocaleDateString(language)}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t('demo.dd.settings.switch.auto_updates')}</span>
                <Switch checked onCheckedChange={() => handleDemo(t('demo.dd.action.setting_change'))} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t('demo.dd.settings.switch.email_alerts')}</span>
                <Switch checked onCheckedChange={() => handleDemo(t('demo.dd.action.setting_change'))} />
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
