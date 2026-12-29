import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CheckCircle, Clock, TrendUp as TrendingUp } from "@phosphor-icons/react";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ResponsiveContainer, CartesianGrid, XAxis, YAxis, AreaChart, Area, LineChart, Line, PieChart, Pie, Cell } from "recharts";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { DEMO_CANONICAL_ALERTS } from '@/components/demo/demo-canonical-alerts';
import { DemoAlertsPanel } from '@/components/demo/DemoAlertsPanel';
import { DEMO_KPIS, DEMO_ALERTS_OVER_TIME, DEMO_HOURLY_TRENDS, DEMO_SEVERITY_DISTRIBUTION, DEMO_TOP_ALERT_TYPES, DEMO_TOP_ACTORS, DEMO_ADVANCED_KPIS, DEMO_SITES } from "@/data/demoData";
import { useLanguage } from "@/contexts/LanguageContext";
import { AlertSignalIcon, HardeningIcon, IpBlockIcon, SiemWpShieldIcon, VulnerabilityIcon, WordPressSiteIcon } from "@/components/icons/siemwp-icons";


export default function DemoSIEM() {
  const { t, language } = useLanguage();
  const [activeTab, setActiveTab] = useState("overview");

  const handleDemoAction = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), {
      description: t('demo.toast.disabled', { action })
    });
  };
  const overviewKpis = [{
    label: t('demo.siem.kpi.last_24h'),
    value: DEMO_ADVANCED_KPIS.alertsLast24h,
    change: t('demo.siem.kpi.vs_yesterday'),
    icon: AlertSignalIcon,
    tone: "text-primary"
  }, {
    label: t('demo.siem.kpi.last_week'),
    value: DEMO_ADVANCED_KPIS.alertsLast7d,
    icon: SiemWpShieldIcon,
    tone: "text-secondary"
  }, {
    label: t('demo.siem.kpi.resolution'),
    value: DEMO_ADVANCED_KPIS.resolutionRate,
    unit: "%",
    icon: CheckCircle,
    tone: "text-success"
  }, {
    label: t('demo.siem.kpi.total_domains'),
    value: DEMO_SITES.length,
    icon: WordPressSiteIcon,
    tone: "text-primary"
  }, {
    label: t('demo.siem.kpi.active_domains'),
    value: DEMO_SITES.length,
    change: t('demo.siem.kpi.online_100'),
    icon: CheckCircle,
    tone: "text-success"
  }, {
    label: t('demo.siem.kpi.critical_issues'),
    value: Math.round(DEMO_KPIS.totalAlerts * DEMO_KPIS.criticalPercentage / 100),
    change: `${DEMO_KPIS.criticalPercentage}%`,
    icon: VulnerabilityIcon,
    tone: "text-destructive"
  }];

  return (<>
    <div className="space-y-6 sm:space-y-8">
            {/* Mobile Menu Button */}
            <div className="md:hidden flex items-center gap-3 pb-2 border-b">
              <Button variant="outline" size="sm" onClick={() => window.location.href = '/login'} className="flex-1">
                {t('demo.back_to_login')}
              </Button>
            </div>
            
            <h1 className="sr-only">{t('demo.siem.title')}</h1>

            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full md:!mt-0">
              <TabsList className="grid w-full grid-cols-5 h-auto">
                <TabsTrigger value="overview" className="text-xs sm:text-sm px-2 sm:px-4 py-2">
                  {t('demo.siem.tab.overview')}
                </TabsTrigger>
                <TabsTrigger value="alerts" className="text-xs sm:text-sm px-2 sm:px-4 py-2">{t('demo.siem.tab.alerts')}</TabsTrigger>
                <TabsTrigger value="system" className="text-xs sm:text-sm px-2 sm:px-4 py-2">
                  <WordPressSiteIcon className="h-5 w-5 mr-1" />
                  <span className="hidden sm:inline">{t('demo.siem.tab.system')}</span>
                  <span className="sm:hidden">{t('demo.siem.tab.system_short')}</span>
                </TabsTrigger>
                <TabsTrigger value="hardening" className="text-xs sm:text-sm px-2 sm:px-4 py-2">{t('demo.siem.tab.hardening')}</TabsTrigger>
                <TabsTrigger value="mitigation-rules" className="text-xs sm:text-sm px-2 sm:px-4 py-2">{t('demo.siem.tab.rules')}</TabsTrigger>
              </TabsList>

              {/* OVERVIEW TAB */}
              <TabsContent value="overview" className="space-y-6 sm:space-y-8">
                {/* KPIs */}
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  {overviewKpis.map((kpi) => (
                    <div key={kpi.label} className="metric-panel min-h-[108px] p-5">
                      <div className="mb-4 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{kpi.label}</span>
                        <kpi.icon className={cn("h-5 w-5", kpi.tone)} />
                      </div>
                      <div className="text-3xl font-semibold tracking-tight">
                        {kpi.value}
                        {kpi.unit && <span className="ml-1 text-base font-medium text-muted-foreground">{kpi.unit}</span>}
                      </div>
                      {kpi.change && (
                        <div className="mt-2 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                          {kpi.change === t('demo.siem.kpi.vs_yesterday') && <TrendingUp className="h-3 w-3 text-destructive" />}
                          <span>{kpi.change}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Charts */}
                <div className="space-y-6 sm:space-y-8">
                  {/* Alerts Over Time - Large Area Chart */}
                  <Card>
                    <CardHeader className="pb-4">
                      <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
                        <AlertSignalIcon className="h-5 w-5 sm:h-6 sm:w-6" />
                        {t('demo.siem.charts.alerts_trend.title')}
                      </CardTitle>
                      <CardDescription className="text-xs sm:text-sm">
                        {t('demo.siem.charts.alerts_trend.desc')}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="px-2 sm:px-6">
                      <ChartContainer config={{
                      critical: {
                        label: t('demo.siem.charts.severity.critical'),
                        color: "hsl(var(--destructive))"
                      },
                      high: {
                        label: t('demo.siem.charts.severity.high'),
                        color: "hsl(var(--warning))"
                      },
                      medium: {
                        label: t('demo.siem.charts.severity.medium'),
                        color: "hsl(var(--secondary))"
                      },
                      low: {
                        label: t('demo.siem.charts.severity.low'),
                        color: "hsl(var(--muted-foreground))"
                      }
                    }} className="h-[250px] sm:h-[300px] lg:h-[400px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={DEMO_ALERTS_OVER_TIME} margin={{
                          top: 20,
                          right: 30,
                          left: 20,
                          bottom: 20
                        }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                            <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={value => new Date(value).toLocaleDateString(language, {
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
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
              {/* Hourly Trends */}
              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-base sm:text-lg">{t('demo.siem.charts.hourly.title')}</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">{t('demo.siem.charts.hourly.desc')}</CardDescription>
                </CardHeader>
                <CardContent className="px-2 sm:px-6">
                  <ChartContainer config={{
                        alerts: {
                          label: t('demo.siem.charts.alerts_label'),
                          color: "hsl(var(--primary))"
                        }
                      }} className="h-[200px] sm:h-[250px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={DEMO_HOURLY_TRENDS}>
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
                <CardHeader className="pb-4">
                  <CardTitle className="text-base sm:text-lg">{t('demo.siem.charts.severity_dist.title')}</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">{t('demo.siem.charts.severity_dist.desc')}</CardDescription>
                </CardHeader>
                <CardContent className="px-2 sm:px-6">
                  <ChartContainer config={{}} className="h-[200px] sm:h-[250px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={DEMO_SEVERITY_DISTRIBUTION.map((entry) => ({ ...entry, name: t(`acv.${entry.name.toLowerCase()}`) }))} cx="50%" cy="50%" outerRadius={80} dataKey="value" label={({
                              name,
                              percent
                            }) => `${name} ${(percent * 100).toFixed(0)}%`}>
                          {DEMO_SEVERITY_DISTRIBUTION.map((entry, index) => <Cell key={`cell-${index}`} fill={entry.color} />)}
                        </Pie>
                        <ChartTooltip content={<ChartTooltipContent />} />
                      </PieChart>
                    </ResponsiveContainer>
                  </ChartContainer>
                </CardContent>
              </Card>

              {/* Top Alert Types */}
              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-base sm:text-lg">{t('demo.siem.charts.top_types.title')}</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">{t('demo.siem.charts.top_types.desc')}</CardDescription>
                </CardHeader>
                <CardContent>
                  {DEMO_TOP_ALERT_TYPES.length > 0 ? <div className="space-y-4">
                      {DEMO_TOP_ALERT_TYPES.map((item, index) => <div key={item.type} className="space-y-2">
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
                              {t('demo.siem.charts.alerts_count', { count: item.count })}
                            </span>
                          </div>
                          <div className="relative h-2 bg-muted rounded-full overflow-hidden">
                            <div className="absolute top-0 left-0 h-full bg-gradient-to-r from-primary/60 to-primary rounded-full transition-all duration-500" style={{
                              width: `${item.count / (DEMO_TOP_ALERT_TYPES[0]?.count || 1) * 100}%`
                            }} />
                          </div>
                        </div>)}
                    </div> : <div className="flex flex-col items-center justify-center h-[250px] text-muted-foreground">
                      <VulnerabilityIcon className="h-14 w-14 mb-2 opacity-50" />
                      <p className="text-sm">{t('demo.siem.charts.no_data')}</p>
                    </div>}
                </CardContent>
              </Card>

              {/* Top Actors */}
              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-base sm:text-lg">{t('demo.siem.charts.top_actors.title')}</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">{t('demo.siem.charts.top_actors.desc')}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {DEMO_TOP_ACTORS.slice(0, 5).map((actor, index) => <div key={actor.ip} className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <Badge variant="outline" className="w-6 h-6 p-0 flex items-center justify-center">
                          {index + 1}
                        </Badge>
                        <span className="font-mono text-sm">{actor.ip}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary">{actor.count}</Badge>
                        <div className="w-20 bg-muted rounded-full h-2">
                          <div className="bg-secondary h-2 rounded-full" style={{
                              width: `${Math.min(100, actor.count / Math.max(...DEMO_TOP_ACTORS.map(a => a.count)) * 100)}%`
                            }} />
                        </div>
                      </div>
                    </div>)}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

              {/* ALERTS TAB */}
              <TabsContent value="alerts" className="space-y-6 sm:space-y-8">
                <DemoAlertsPanel alerts={DEMO_CANONICAL_ALERTS} filtersStorageKey="demo-siem-filters" />
              </TabsContent>

              {/* SYSTEM TAB */}
              <TabsContent value="system" className="space-y-8">
                {/* WordPress Sites Overview */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-foreground">
                      <WordPressSiteIcon className="h-6 w-6 text-primary" />
                      {t('demo.siem.system.sites_title')}
                    </CardTitle>
                    <CardDescription className="text-muted-foreground">{t('demo.siem.system.sites_desc')}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {DEMO_SITES.map((site) => (
                        <div key={site.id} className="rounded-lg border border-border bg-background p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                                <WordPressSiteIcon className="h-5 w-5 text-primary" />
                              </div>
                              <div>
                                <p className="font-semibold text-foreground">{site.name}</p>
                                <p className="text-xs text-muted-foreground">{site.domain}</p>
                              </div>
                            </div>
                            <Badge className="bg-success/10 text-success border-success/20">{t('demo.siem.system.online')}</Badge>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="text-center p-2 rounded-md bg-muted/50">
                              <p className="text-xs text-muted-foreground">{t('demo.siem.system.label.wordpress')}</p>
                              <p className="text-sm font-semibold text-foreground">6.7.1</p>
                            </div>
                            <div className="text-center p-2 rounded-md bg-muted/50">
                              <p className="text-xs text-muted-foreground">{t('demo.siem.system.label.php')}</p>
                              <p className="text-sm font-semibold text-foreground">8.2.14</p>
                            </div>
                            <div className="text-center p-2 rounded-md bg-muted/50">
                              <p className="text-xs text-muted-foreground">{t('demo.siem.system.label.plugins')}</p>
                              <p className="text-sm font-semibold text-foreground">12</p>
                            </div>
                            <div className="text-center p-2 rounded-md bg-muted/50">
                              <p className="text-xs text-muted-foreground">{t('demo.siem.system.label.last_heartbeat')}</p>
                              <p className="text-sm font-semibold text-success">{t('demo.siem.system.heartbeat_value')}</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {/* Plugins & Themes Table */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-foreground">
                      <AlertSignalIcon className="h-6 w-6 text-primary" />
                      {t('demo.siem.system.plugins_title')}
                    </CardTitle>
                    <CardDescription className="text-muted-foreground">{t('demo.siem.system.plugins_desc')}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="rounded-md border overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.system.plugin.head_name')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.system.plugin.head_current')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.system.plugin.head_latest')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.system.plugin.head_status')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.system.plugin.head_domain')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {[
                            { name: 'Wordfence Security', current: '7.11.5', latest: '7.11.5', upToDate: true, domain: 'agency.example' },
                            { name: 'WooCommerce', current: '8.4.0', latest: '8.5.1', upToDate: false, domain: 'agency.example' },
                            { name: 'Yoast SEO', current: '21.8', latest: '21.8', upToDate: true, domain: 'shop.example' },
                            { name: 'Contact Form 7', current: '5.8.4', latest: '5.9.1', upToDate: false, domain: 'blog.example' },
                            { name: 'Elementor', current: '3.18.3', latest: '3.18.3', upToDate: true, domain: 'shop.example' },
                            { name: 'WP Super Cache', current: '1.11.0', latest: '1.12.0', upToDate: false, domain: 'agency.example' },
                          ].map((plugin, i) => (
                            <TableRow key={i}>
                              <TableCell className="font-medium text-foreground">{plugin.name}</TableCell>
                              <TableCell className="font-mono text-sm text-muted-foreground">{plugin.current}</TableCell>
                              <TableCell className="font-mono text-sm text-muted-foreground">{plugin.latest}</TableCell>
                              <TableCell>
                                {plugin.upToDate ? (
                                  <Badge className="bg-success/10 text-success border-success/20">{t('demo.siem.system.plugin.up_to_date')}</Badge>
                                ) : (
                                  <Badge className="bg-warning/10 text-warning border-warning/20">{t('demo.siem.system.plugin.update_available')}</Badge>
                                )}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className="font-mono text-xs text-foreground">{plugin.domain}</Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>

                {/* Event Log */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-foreground">
                      <Clock className="h-5 w-5 text-primary" />
                      {t('demo.siem.system.events.title')}
                    </CardTitle>
                    <CardDescription className="text-muted-foreground">{t('demo.siem.system.events.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {[
                        { time: t('demo.siem.system.events.time.5m'), event: t('demo.siem.system.events.heartbeat'), domain: 'agency.example', type: 'heartbeat' },
                        { time: t('demo.siem.system.events.time.12m'), event: t('demo.siem.system.events.plugin_updated'), domain: 'shop.example', type: 'update' },
                        { time: t('demo.siem.system.events.time.30m'), event: t('demo.siem.system.events.backup'), domain: 'agency.example', type: 'backup' },
                        { time: t('demo.siem.system.events.time.1h'), event: t('demo.siem.system.events.heartbeat'), domain: 'blog.example', type: 'heartbeat' },
                        { time: t('demo.siem.system.events.time.2h'), event: t('demo.siem.system.events.ssl'), domain: 'shop.example', type: 'ssl' },
                        { time: t('demo.siem.system.events.time.3h'), event: t('demo.siem.system.events.scan'), domain: 'agency.example', type: 'scan' },
                      ].map((event, i) => (
                        <div key={i} className="flex items-center gap-3 p-3 rounded-lg bg-muted/30 border border-border/50">
                          <div className="w-2 h-2 rounded-full bg-info flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-foreground">{event.event}</p>
                            <p className="text-xs text-muted-foreground">{event.domain} · {event.time}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* HARDENING TAB */}
              <TabsContent value="hardening" className="space-y-8">
                {/* Hardening Score */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Card className="border-l-4 border-l-success">
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                      <CardTitle className="text-sm font-medium text-foreground">{t('demo.siem.hardening.score.title')}</CardTitle>
                      <HardeningIcon className="h-5 w-5 text-success" />
                    </CardHeader>
                    <CardContent>
                      <div className="text-3xl font-bold text-success">75/100</div>
                      <p className="text-xs text-muted-foreground">{t('demo.siem.hardening.score.desc')}</p>
                    </CardContent>
                  </Card>
                  <Card className="border-l-4 border-l-primary">
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                      <CardTitle className="text-sm font-medium text-foreground">{t('demo.siem.hardening.active.title')}</CardTitle>
                      <CheckCircle className="h-4 w-4 text-primary" />
                    </CardHeader>
                    <CardContent>
                      <div className="text-3xl font-bold text-foreground">6</div>
                      <p className="text-xs text-muted-foreground">{t('demo.siem.hardening.active.desc')}</p>
                    </CardContent>
                  </Card>
                  <Card className="border-l-4 border-l-warning">
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                      <CardTitle className="text-sm font-medium text-foreground">{t('demo.siem.hardening.pending.title')}</CardTitle>
                      <VulnerabilityIcon className="h-5 w-5 text-warning" />
                    </CardHeader>
                    <CardContent>
                      <div className="text-3xl font-bold text-warning">2</div>
                      <p className="text-xs text-muted-foreground">{t('demo.siem.hardening.pending.desc')}</p>
                    </CardContent>
                  </Card>
                </div>

                {/* Hardening Rules */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-foreground">
                      <HardeningIcon className="h-6 w-6 text-primary" />
                      {t('demo.siem.hardening.rules_title')}
                    </CardTitle>
                    <CardDescription className="text-muted-foreground">{t('demo.siem.hardening.rules_desc')}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {[
                        { rule: t('hcv.feat.xmlrpc.name'), enabled: true },
                        { rule: t('hcv.feat.rest-api.name'), enabled: false },
                        { rule: t('hcv.feat.rename-login.name'), enabled: false },
                        { rule: t('hcv.feat.limit-login.name'), enabled: true },
                        { rule: t('hcv.feat.block-enum.name'), enabled: true },
                        { rule: t('hcv.feat.protect-paths.name'), enabled: true },
                        { rule: t('hcv.feat.hide-version.name'), enabled: true },
                        { rule: t('hcv.feat.hide-login-errors.name'), enabled: true },
                      ].map((item, i) => (
                        <div key={i} className="flex items-center justify-between p-3 rounded-lg border border-border bg-background">
                          <div className="flex items-center gap-3">
                            <div className={`w-2.5 h-2.5 rounded-full ${item.enabled ? 'bg-success' : 'bg-muted-foreground/30'}`} />
                            <div>
                              <p className="text-sm font-medium text-foreground">{item.rule}</p>
                            </div>
                          </div>
                          <Button variant={item.enabled ? "outline" : "default"} size="sm" onClick={() => handleDemoAction(t('demo.action.hardening_change'))} className={item.enabled ? "text-foreground" : ""}>
                            {item.enabled ? t('demo.siem.hardening.deactivate') : t('demo.siem.hardening.activate')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {/* Mitigation Rules */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-foreground">
                      <IpBlockIcon className="h-6 w-6 text-primary" />
                      {t('demo.siem.mitigation.auto_title')}
                    </CardTitle>
                    <CardDescription className="text-muted-foreground">{t('demo.siem.mitigation.auto_desc')}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="rounded-md border overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.mitigation.auto.head_rule')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.mitigation.auto.head_trigger')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.mitigation.auto.head_action')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.mitigation.auto.head_status')}</TableHead>
                            <TableHead className="text-xs text-foreground">{t('demo.siem.mitigation.auto.head_runs')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {[
                            { name: t('demo.siem.mitigation.rules.0.name'), trigger: t('demo.siem.mitigation.rules.0.trigger'), action: t('demo.siem.mitigation.rules.0.action'), enabled: true, runs: 47 },
                            { name: t('demo.siem.mitigation.rules.1.name'), trigger: t('demo.siem.mitigation.rules.1.trigger'), action: t('demo.siem.mitigation.rules.1.action'), enabled: true, runs: 23 },
                            { name: t('demo.siem.mitigation.rules.2.name'), trigger: t('demo.siem.mitigation.rules.2.trigger'), action: t('demo.siem.mitigation.rules.2.action'), enabled: true, runs: 8 },
                            { name: t('demo.siem.mitigation.rules.3.name'), trigger: t('demo.siem.mitigation.rules.3.trigger'), action: t('demo.siem.mitigation.rules.3.action'), enabled: false, runs: 0 },
                            { name: t('demo.siem.mitigation.rules.4.name'), trigger: t('demo.siem.mitigation.rules.4.trigger'), action: t('demo.siem.mitigation.rules.4.action'), enabled: false, runs: 0 },
                          ].map((rule, i) => (
                            <TableRow key={i}>
                              <TableCell className="font-medium text-foreground">{rule.name}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{rule.trigger}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{rule.action}</TableCell>
                              <TableCell>
                                {rule.enabled ? (
                                  <Badge className="bg-success/10 text-success border-success/20">{t('demo.siem.mitigation.auto.active')}</Badge>
                                ) : (
                                  <Badge variant="outline" className="text-muted-foreground">{t('demo.siem.mitigation.auto.inactive')}</Badge>
                                )}
                              </TableCell>
                              <TableCell className="text-sm font-medium text-foreground">{rule.runs}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>

              </TabsContent>

              {/* MITIGATION RULES TAB */}
              <TabsContent value="mitigation-rules" className="space-y-8">
                {/* Auto-Block Global */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-foreground">
                      <IpBlockIcon className="h-6 w-6 text-primary" />
                      {t('demo.siem.autoblock.title')}
                    </CardTitle>
                    <CardDescription className="text-muted-foreground">
                      {t('demo.siem.autoblock.desc')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center justify-between p-4 rounded-lg border border-border bg-muted/30">
                      <div className="flex items-center gap-3">
                        <div className="w-3 h-3 rounded-full bg-success animate-pulse" />
                        <div>
                          <p className="font-medium text-foreground">{t('demo.siem.autoblock.active')}</p>
                          <p className="text-xs text-muted-foreground">{t('demo.siem.autoblock.applied_to', { count: DEMO_SITES.length })}</p>
                        </div>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => handleDemoAction(t('demo.action.autoblock_config'))}>
                        {t('demo.siem.autoblock.configure')}
                      </Button>
                    </div>
                  </CardContent>
                </Card>

                {/* Mitigation Rules Grid */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-foreground">
                      <SiemWpShieldIcon className="h-6 w-6 text-primary" />
                      {t('demo.siem.mit_rules.title')}
                    </CardTitle>
                    <CardDescription className="text-muted-foreground">
                      {t('demo.siem.mit_rules.desc')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {[
                        { name: t('demo.siem.mit_rules.def.0.name'), description: t('demo.siem.mit_rules.def.0.desc'), enabled: true, threshold: 5, duration: '24h', severity: 'high' },
                        { name: t('demo.siem.mit_rules.def.1.name'), description: t('demo.siem.mit_rules.def.1.desc'), enabled: true, threshold: 10, duration: '12h', severity: 'high' },
                        { name: t('demo.siem.mit_rules.def.2.name'), description: t('demo.siem.mit_rules.def.2.desc'), enabled: true, threshold: 1, duration: '48h', severity: 'critical' },
                        { name: t('demo.siem.mit_rules.def.3.name'), description: t('demo.siem.mit_rules.def.3.desc'), enabled: true, threshold: 1, duration: 'permanent', severity: 'critical' },
                        { name: t('demo.siem.mit_rules.def.4.name'), description: t('demo.siem.mit_rules.def.4.desc'), enabled: false, threshold: 1, duration: '1h', severity: 'medium' },
                        { name: t('demo.siem.mit_rules.def.5.name'), description: t('demo.siem.mit_rules.def.5.desc'), enabled: true, threshold: 1, duration: '24h', severity: 'high' },
                        { name: t('demo.siem.mit_rules.def.6.name'), description: t('demo.siem.mit_rules.def.6.desc'), enabled: true, threshold: 1, duration: '1h', severity: 'medium' },
                      ].map((rule, i, arr) => (
                        <div key={i} className={cn(
                          "rounded-lg border border-border p-5 space-y-4",
                          !rule.enabled && "opacity-60",
                          i === arr.length - 1 && arr.length % 2 !== 0 && "lg:col-span-2"
                        )}>
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="font-semibold text-foreground">{rule.name}</h4>
                              <p className="text-xs text-muted-foreground mt-0.5">{rule.description}</p>
                            </div>
                            <Button
                              variant={rule.enabled ? "default" : "outline"}
                              size="sm"
                              onClick={() => handleDemoAction(t('demo.action.mitigation_rule_change'))}
                              className="shrink-0"
                            >
                              {rule.enabled ? t('demo.siem.mitigation.auto.active') : t('demo.siem.mitigation.auto.inactive')}
                            </Button>
                          </div>
                          <div className="grid grid-cols-3 gap-3">
                            <div className="space-y-1">
                              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{t('demo.siem.mit_rules.threshold')}</span>
                              <div className="flex items-center gap-1.5">
                                <Input type="number" value={rule.threshold} readOnly className="w-16 h-8 text-sm" />
                                <span className="text-xs text-muted-foreground">{rule.threshold === 1 ? t('demo.siem.mit_rules.attempt_one') : t('demo.siem.mit_rules.attempt_other')}</span>
                              </div>
                            </div>
                            <div className="space-y-1">
                              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{t('demo.siem.mit_rules.duration')}</span>
                              <Select value={rule.duration} onValueChange={() => handleDemoAction(t('demo.action.duration_change'))}>
                                <SelectTrigger className="h-8 text-sm">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="1h">{t('demo.siem.mit_rules.duration.1h')}</SelectItem>
                                  <SelectItem value="12h">{t('demo.siem.mit_rules.duration.12h')}</SelectItem>
                                  <SelectItem value="24h">{t('demo.siem.mit_rules.duration.24h')}</SelectItem>
                                  <SelectItem value="48h">{t('demo.siem.mit_rules.duration.48h')}</SelectItem>
                                  <SelectItem value="permanent">{t('demo.siem.mit_rules.duration.permanent')}</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{t('demo.siem.mit_rules.severity')}</span>
                              <Select value={rule.severity} onValueChange={() => handleDemoAction(t('demo.action.severity_change'))}>
                                <SelectTrigger className="h-8 text-sm">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="low">{t('demo.siem.mit_rules.severity.low')}</SelectItem>
                                  <SelectItem value="medium">{t('demo.siem.mit_rules.severity.medium')}</SelectItem>
                                  <SelectItem value="high">{t('demo.siem.mit_rules.severity.high')}</SelectItem>
                                  <SelectItem value="critical">{t('demo.siem.mit_rules.severity.critical')}</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {/* Save button */}
                <div className="flex justify-end">
                  <Button onClick={() => handleDemoAction(t('demo.action.save_mitigation'))} className="bg-primary hover:bg-primary-hover">
                    {t('demo.siem.mit_rules.save')}
                  </Button>
                </div>
              </TabsContent>
            </Tabs>
          </div>
    </>
  );
}
