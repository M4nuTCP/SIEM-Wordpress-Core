// Tab "Métricas" del panel admin: dashboard gráfico de toda la instalación
// (crecimiento, seguridad y flota). Los datos los sirve la
// acción get_platform_metrics de la edge admin-data, que llama a la función
// SQL get_platform_metrics (EXECUTE solo service_role, excluye datos demo).

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { subDays } from "date-fns";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowsClockwise as RefreshCw,
  Buildings as Building2,
  Globe,
  Warning as AlertTriangle,
  Heartbeat as HeartPulse,
  ShieldCheck,
  Users,
  CheckCircle,
  FileText,
  Pulse as Activity,
} from "@phosphor-icons/react";
import { useLanguage } from "@/contexts/LanguageContext";

type Preset = "7d" | "30d" | "90d";

const PRESET_DAYS: Record<Preset, number> = { "7d": 7, "30d": 30, "90d": 90 };

type PlatformMetrics = {
  generated_at: string;
  range: { from: string; to: string };
  growth: {
    organizations_total: number;
    organizations_new: number;
    users_total: number;
    users_new: number;
    sites_total: number;
    sites_active: number;
    sites_new: number;
  };
  daily_signups: { date: string; organizations: number; sites: number }[];
  security: {
    alerts_total: number;
    alerts_open: number;
    alerts_resolved_in_range: number;
    critical_in_range: number;
    top_types: { type: string; count: number }[];
    top_sites: { domain: string; count: number }[];
    mitigations_in_range: number;
    blocked_ips_active: number;
  };
  daily_alerts: { date: string; critical: number; high: number; medium: number; low: number; info: number }[];
  daily_mitigations: { date: string; mitigations: number }[];
  fleet: {
    sites_with_heartbeat_24h: number;
    plugin_versions: { version: string; sites: number }[];
    reports_in_range: number;
  };
};

// "YYYY-MM-DD" se parsea como medianoche LOCAL (no UTC) para que la etiqueta
// no se corra un día en zonas horarias al oeste de UTC.
const formatShortDate = (iso: string, language: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(language, { month: "short", day: "numeric" });

function KpiCard({
  title,
  value,
  detail,
  icon: Icon,
  accent,
  progress,
}: {
  title: string;
  value: string;
  detail: string;
  icon: typeof Globe;
  accent: "primary" | "secondary" | "warning" | "success";
  progress?: number;
}) {
  const accentClass = {
    primary: "border-l-primary",
    secondary: "border-l-secondary",
    warning: "border-l-warning",
    success: "border-l-success",
  }[accent];
  return (
    <Card className={`shadow-sm border-l-4 ${accentClass}`}>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
          <Icon className="h-4 w-4" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold tabular-nums">{value}</div>
        <p className="text-xs text-muted-foreground mt-1">{detail}</p>
        {progress !== undefined && <Progress value={progress} className="mt-3 h-1.5" />}
      </CardContent>
    </Card>
  );
}

// La banda 'info' existe de verdad (mitigation-update, plugin-change-alert la
// generan); sin ella la serie no sumaría lo mismo que el KPI de alertas.
const getSeverityConfig = (t: (key: string) => string) => ({
  critical: { label: t('adm.met.sev_critical'), color: "hsl(var(--destructive))" },
  high: { label: t('adm.met.sev_high'), color: "hsl(var(--warning))" },
  medium: { label: t('adm.met.sev_medium'), color: "hsl(var(--secondary))" },
  low: { label: t('adm.met.sev_low'), color: "hsl(var(--muted-foreground))" },
  info: { label: t('adm.met.sev_info'), color: "hsl(var(--border))" },
});

function EmptyChart() {
  const { t } = useLanguage();
  return (
    <div className="flex h-[250px] items-center justify-center text-sm text-muted-foreground">
      {t('adm.met.empty')}
    </div>
  );
}

export default function PlatformMetricsPanel() {
  const { t, language } = useLanguage();
  const num = new Intl.NumberFormat(language);
  const num1 = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  const shortDate = (iso: string) => formatShortDate(iso, language);
  const [preset, setPreset] = useState<Preset>("30d");

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["platform-metrics", preset],
    queryFn: async () => {
      const from = subDays(new Date(), PRESET_DAYS[preset]).toISOString();
      const to = new Date().toISOString();
      const { adminDataClient } = await import("@/utils/adminDataClient");
      const response = await adminDataClient.getPlatformMetrics(from, to);
      return response.data as PlatformMetrics;
    },
    staleTime: 60_000,
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-72" />
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-32 w-full" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80 w-full lg:col-span-2" />
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card className="border-destructive/30">
        <CardContent className="pt-6 text-sm text-destructive">
          {t('adm.metrics_error', { error: error instanceof Error ? error.message : t('adm.no_data') })}
        </CardContent>
      </Card>
    );
  }

  const { growth, security, fleet } = data;
  const fleetPct = growth.sites_active > 0 ? Math.round((fleet.sites_with_heartbeat_24h / growth.sites_active) * 100) : 0;
  const hasAlertSeries = data.daily_alerts.some((d) => d.critical + d.high + d.medium + d.low + (d.info ?? 0) > 0);
  const hasSignupSeries = data.daily_signups.some((d) => d.organizations + d.sites > 0);
  const hasMitigationSeries = (data.daily_mitigations ?? []).some((d) => d.mitigations > 0);
  const avgAlertsPerDay = num1.format(security.alerts_total / PRESET_DAYS[preset]);

  return (
    <div className="space-y-6">
      {/* Cabecera: título + rango + refrescar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">{t('adm.met.title')}</h2>
          <p className="text-sm text-muted-foreground">
            {t('adm.met.desc')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={preset} onValueChange={(value) => setPreset(value as Preset)}>
            <SelectTrigger className="w-[160px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7d">{t('adm.met.last_7')}</SelectItem>
              <SelectItem value="30d">{t('adm.met.last_30')}</SelectItem>
              <SelectItem value="90d">{t('adm.met.last_90')}</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-4 w-4 mr-2 ${isFetching ? "animate-spin" : ""}`} />
            {t('adm.refresh')}
          </Button>
        </div>
      </div>

      {/* Fila 1: crecimiento */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          title={t('adm.nav.organizations')}
          value={num.format(growth.organizations_total)}
          detail={t('adm.met.new_orgs', { total: num.format(growth.organizations_new) })}
          icon={Building2}
          accent="primary"
        />
        <KpiCard
          title={t('adm.met.users')}
          value={num.format(growth.users_total)}
          detail={t('adm.met.new_users', { total: num.format(growth.users_new) })}
          icon={Users}
          accent="primary"
        />
        <KpiCard
          title={t('adm.met.connected_sites')}
          value={num.format(growth.sites_active)}
          detail={t('adm.met.connected_sites_detail', { added: num.format(growth.sites_new), total: num.format(growth.sites_total) })}
          icon={Globe}
          accent="secondary"
        />
      </div>

      {/* Fila 2: seguridad */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title={t('adm.met.alerts')}
          value={num.format(security.alerts_total)}
          detail={t('adm.met.alerts_detail', { open: num.format(security.alerts_open), critical: num.format(security.critical_in_range) })}
          icon={AlertTriangle}
          accent="warning"
        />
        <KpiCard
          title={t('adm.met.resolved')}
          value={num.format(security.alerts_resolved_in_range)}
          detail={t('adm.met.resolved_detail')}
          icon={CheckCircle}
          accent="success"
        />
        <KpiCard
          title={t('adm.met.mitigations')}
          value={num.format(security.mitigations_in_range)}
          detail={t('adm.met.mitigations_detail', { total: num.format(security.blocked_ips_active) })}
          icon={ShieldCheck}
          accent="primary"
        />
        <KpiCard
          title={t('adm.met.fleet')}
          value={`${fleetPct}%`}
          detail={t('adm.met.fleet_detail', { ok: num.format(fleet.sites_with_heartbeat_24h), total: num.format(growth.sites_active) })}
          icon={HeartPulse}
          accent={fleetPct >= 90 ? "success" : "warning"}
          progress={fleetPct}
        />
      </div>

      {/* Fila 3: operación */}
      <div className="grid gap-4 md:grid-cols-2">
        <KpiCard
          title={t('adm.met.reports')}
          value={num.format(fleet.reports_in_range)}
          detail={t('adm.met.reports_detail')}
          icon={FileText}
          accent="secondary"
        />
        <KpiCard
          title={t('adm.met.avg_alerts')}
          value={avgAlertsPerDay}
          detail={t('adm.met.avg_alerts_detail')}
          icon={Activity}
          accent="warning"
        />
      </div>

      {/* Gráficas */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Alertas por día, apiladas por severidad */}
        <Card className="shadow-sm lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">{t('adm.met.alerts_per_day')}</CardTitle>
            <CardDescription>{t('adm.met.alerts_per_day_desc')}</CardDescription>
          </CardHeader>
          <CardContent className="p-2 sm:p-4">
            {hasAlertSeries ? (
              <ChartContainer config={getSeverityConfig(t)} className="h-[320px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.daily_alerts} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={shortDate} />
                    <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Area type="monotone" dataKey="critical" stackId="1" stroke="hsl(var(--destructive))" fill="hsl(var(--destructive))" fillOpacity={0.8} />
                    <Area type="monotone" dataKey="high" stackId="1" stroke="hsl(var(--warning))" fill="hsl(var(--warning))" fillOpacity={0.8} />
                    <Area type="monotone" dataKey="medium" stackId="1" stroke="hsl(var(--secondary))" fill="hsl(var(--secondary))" fillOpacity={0.8} />
                    <Area type="monotone" dataKey="low" stackId="1" stroke="hsl(var(--muted-foreground))" fill="hsl(var(--muted-foreground))" fillOpacity={0.8} />
                    <Area type="monotone" dataKey="info" stackId="1" stroke="hsl(var(--border))" fill="hsl(var(--border))" fillOpacity={0.8} />
                  </AreaChart>
                </ResponsiveContainer>
              </ChartContainer>
            ) : (
              <EmptyChart />
            )}
          </CardContent>
        </Card>

        {/* Altas por día: organizaciones + webs */}
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">{t('adm.met.signups')}</CardTitle>
            <CardDescription>{t('adm.met.signups_desc')}</CardDescription>
          </CardHeader>
          <CardContent className="p-2 sm:p-4">
            {hasSignupSeries ? (
              <ChartContainer
                config={{
                  organizations: { label: t('adm.nav.organizations'), color: "hsl(var(--primary))" },
                  sites: { label: t('adm.met.sites'), color: "hsl(var(--secondary))" },
                }}
                className="h-[250px] w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.daily_signups} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={shortDate} />
                    <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Line type="monotone" dataKey="organizations" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="sites" stroke="hsl(var(--secondary))" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </ChartContainer>
            ) : (
              <EmptyChart />
            )}
          </CardContent>
        </Card>

        {/* Top tipos de alerta */}
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">{t('adm.met.top_types')}</CardTitle>
            <CardDescription>{t('adm.met.top_types_desc', { total: security.top_types.length || 7 })}</CardDescription>
          </CardHeader>
          <CardContent className="p-2 sm:p-4">
            {security.top_types.length > 0 ? (
              <ChartContainer
                config={{ count: { label: t('adm.met.alerts_label'), color: "hsl(var(--secondary))" } }}
                className="h-[250px] w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={security.top_types} layout="vertical" margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                    <XAxis type="number" stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                    <YAxis type="category" dataKey="type" stroke="hsl(var(--muted-foreground))" fontSize={11} width={140} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="count" fill="hsl(var(--secondary))" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartContainer>
            ) : (
              <EmptyChart />
            )}
          </CardContent>
        </Card>

        {/* Webs con más alertas */}
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">{t('adm.met.top_sites')}</CardTitle>
            <CardDescription>{t('adm.met.top_sites_desc', { total: security.top_sites?.length || 7 })}</CardDescription>
          </CardHeader>
          <CardContent className="p-2 sm:p-4">
            {(security.top_sites?.length ?? 0) > 0 ? (
              <ChartContainer
                config={{ count: { label: t('adm.met.alerts_label'), color: "hsl(var(--destructive))" } }}
                className="h-[250px] w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={security.top_sites} layout="vertical" margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                    <XAxis type="number" stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                    <YAxis
                      type="category"
                      dataKey="domain"
                      stroke="hsl(var(--muted-foreground))"
                      fontSize={11}
                      width={150}
                      tickFormatter={(v: string) => v.replace(/^https?:\/\//, "")}
                    />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="count" fill="hsl(var(--destructive))" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartContainer>
            ) : (
              <EmptyChart />
            )}
          </CardContent>
        </Card>

        {/* Versiones del plugin */}
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">{t('adm.met.versions')}</CardTitle>
            <CardDescription>{t('adm.met.versions_desc')}</CardDescription>
          </CardHeader>
          <CardContent className="p-2 sm:p-4">
            {fleet.plugin_versions.length > 0 ? (
              <ChartContainer
                config={{ sites: { label: t('adm.met.sites'), color: "hsl(var(--primary))" } }}
                className="h-[250px] w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={fleet.plugin_versions} layout="vertical" margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                    <XAxis type="number" stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                    <YAxis type="category" dataKey="version" stroke="hsl(var(--muted-foreground))" fontSize={12} width={90} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="sites" fill="hsl(var(--primary))" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartContainer>
            ) : (
              <EmptyChart />
            )}
          </CardContent>
        </Card>

        {/* Mitigaciones por día */}
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">{t('adm.met.mitigations_per_day')}</CardTitle>
            <CardDescription>{t('adm.met.mitigations_per_day_desc')}</CardDescription>
          </CardHeader>
          <CardContent className="p-2 sm:p-4">
            {hasMitigationSeries ? (
              <ChartContainer
                config={{ mitigations: { label: t('adm.met.mitigations'), color: "hsl(var(--success))" } }}
                className="h-[250px] w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.daily_mitigations} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={shortDate} />
                    <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="mitigations" fill="hsl(var(--success))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartContainer>
            ) : (
              <EmptyChart />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
