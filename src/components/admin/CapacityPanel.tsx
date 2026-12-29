import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ArrowsClockwise as RefreshCw, Database, Users, Globe, Lightning as Activity, Warning as AlertTriangle, CheckCircle, XCircle } from "@phosphor-icons/react";
import { adminDataClient } from "@/utils/adminDataClient";
import { useLanguage } from "@/contexts/LanguageContext";

type CapacityMetrics = {
  now: string;
  connections: { used: number; active: number; max: number; postgrest: number; realtime: number; used_pct: number };
  webs: { total: number; active: number; with_heartbeat_24h: number };
  activity: {
    heartbeats_24h: number;
    heartbeats_per_hour: number;
    alerts_1h: number;
    alerts_24h: number;
    alerts_per_min_1h: number;
  };
  sessions: { users_active_30min: number };
  storage: {
    database_size: string;
    alerts_table: string;
    top_tables: { table_name: string; size: string; rows: number }[];
  };
  thresholds: {
    connections_yellow_pct: number;
    connections_red_pct: number;
    webs_yellow: number;
    webs_red: number;
    alerts_per_min_yellow: number;
    alerts_per_min_red: number;
    users_active_yellow: number;
    users_active_red: number;
  };
};

type Status = "green" | "yellow" | "red";

function getStatus(value: number, yellow: number, red: number): Status {
  if (value >= red) return "red";
  if (value >= yellow) return "yellow";
  return "green";
}

function StatusBadge({ status, label }: { status: Status; label: string }) {
  const colors = {
    green: "bg-success/10 text-success border-success/30",
    yellow: "bg-warning/10 text-warning border-warning/30",
    red: "bg-destructive/10 text-destructive border-destructive/30",
  };
  const Icon = status === "green" ? CheckCircle : status === "yellow" ? AlertTriangle : XCircle;
  return (
    <Badge variant="outline" className={colors[status]}>
      <Icon className="h-3.5 w-3.5 mr-1" />
      {label}
    </Badge>
  );
}

function MetricCard({
  title,
  value,
  unit,
  status,
  detail,
  icon: Icon,
  progress,
}: {
  title: string;
  value: string | number;
  unit?: string;
  status: Status;
  detail: string;
  icon: typeof Database;
  progress?: number;
}) {
  const { t, language } = useLanguage();
  return (
    <Card className="shadow-sm">
      <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2 min-w-0">
          <Icon className="h-4 w-4 text-muted-foreground" />
          <span className="break-words">{title}</span>
        </CardTitle>
        <StatusBadge status={status} label={status === "green" ? "OK" : status === "yellow" ? t('adm.cap.warning') : t('adm.cap.critical')} />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold tabular-nums">
          {value}
          {unit && <span className="text-sm font-normal text-muted-foreground ml-1">{unit}</span>}
        </div>
        <p className="text-xs text-muted-foreground mt-1">{detail}</p>
        {progress !== undefined && <Progress value={progress} className="mt-3 h-1.5" />}
      </CardContent>
    </Card>
  );
}

export default function CapacityPanel() {
  const { t, language } = useLanguage();
  const [metrics, setMetrics] = useState<CapacityMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastFetch, setLastFetch] = useState<Date | null>(null);

  const fetchMetrics = async () => {
    setLoading(true);
    setError(null);
    try {
      // La RPC get_capacity_metrics solo la ejecuta el servidor: la sirve
      // admin-data con la sesión del panel admin.
      const { data } = await adminDataClient.query({ action: "get_capacity_metrics" });
      setMetrics(data as unknown as CapacityMetrics);
      setLastFetch(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchMetrics();
    const interval = setInterval(fetchMetrics, 30_000);
    return () => clearInterval(interval);
  }, []);

  if (loading && !metrics) {
    return <div className="text-sm text-muted-foreground">{t('adm.cap.loading')}</div>;
  }

  if (error || !metrics) {
    return (
      <Card className="border-destructive/30">
        <CardContent className="pt-6 text-sm text-destructive">
          {t('adm.metrics_error', { error: error ?? t('adm.no_data') })}
        </CardContent>
      </Card>
    );
  }

  const limits = metrics.thresholds;
  const connStatus = getStatus(metrics.connections.used_pct, limits.connections_yellow_pct, limits.connections_red_pct);
  const websStatus = getStatus(metrics.webs.with_heartbeat_24h, limits.webs_yellow, limits.webs_red);
  const alertsStatus = getStatus(metrics.activity.alerts_per_min_1h, limits.alerts_per_min_yellow, limits.alerts_per_min_red);
  const usersStatus = getStatus(metrics.sessions.users_active_30min, limits.users_active_yellow, limits.users_active_red);

  const overallStatus: Status = [connStatus, websStatus, alertsStatus, usersStatus].includes("red")
    ? "red"
    : [connStatus, websStatus, alertsStatus, usersStatus].includes("yellow")
      ? "yellow"
      : "green";

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold flex flex-wrap items-center gap-3">
            <span>{t('adm.cap.title')}</span>
            <StatusBadge
              status={overallStatus}
              label={overallStatus === "green" ? t('adm.cap.all_ok') : overallStatus === "yellow" ? t('adm.cap.watch') : t('adm.cap.urgent')}
            />
          </h2>
          <p className="text-sm text-muted-foreground">
            {t('adm.cap.auto_refresh')}
            {lastFetch && <span className="ml-2">{t('adm.cap.last', { time: lastFetch.toLocaleTimeString(language) })}</span>}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchMetrics} disabled={loading} className="w-full sm:w-auto">
          <RefreshCw className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`} />
          {t('adm.refresh')}
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          title={t('adm.cap.db_connections')}
          value={metrics.connections.used}
          unit={`/ ${metrics.connections.max}`}
          status={connStatus}
          detail={t('adm.cap.db_connections_detail', {
            pct: metrics.connections.used_pct,
            active: metrics.connections.active,
            postgrest: metrics.connections.postgrest,
            realtime: metrics.connections.realtime,
          })}
          icon={Database}
          progress={metrics.connections.used_pct}
        />
        <MetricCard
          title={t('adm.cap.active_sites')}
          value={metrics.webs.with_heartbeat_24h}
          unit={`/ ${limits.webs_red}`}
          status={websStatus}
          detail={t('adm.cap.active_sites_detail', { total: metrics.webs.total })}
          icon={Globe}
          progress={(metrics.webs.with_heartbeat_24h / limits.webs_red) * 100}
        />
        <MetricCard
          title={t('adm.cap.alerts_per_min')}
          value={metrics.activity.alerts_per_min_1h}
          status={alertsStatus}
          detail={t('adm.cap.alerts_detail', { hour: metrics.activity.alerts_1h, day: metrics.activity.alerts_24h })}
          icon={Activity}
        />
        <MetricCard
          title={t('adm.cap.active_users')}
          value={metrics.sessions.users_active_30min}
          unit={`/ ${limits.users_active_red}`}
          status={usersStatus}
          detail={t('adm.cap.active_users_detail')}
          icon={Users}
          progress={(metrics.sessions.users_active_30min / limits.users_active_red) * 100}
        />
      </div>

      <Card className="shadow-sm">
        <CardHeader>
          <CardTitle className="text-base">{t('adm.cap.storage')}</CardTitle>
          <CardDescription>
            {t('adm.cap.db_size')} <strong>{metrics.storage.database_size}</strong>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">{t('adm.cap.top_tables')}</p>
            {metrics.storage.top_tables.map((tbl) => (
              <div key={tbl.table_name} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 border-b last:border-0">
                <span className="font-mono text-sm break-all">{tbl.table_name}</span>
                <div className="flex items-center gap-3 text-sm">
                  <span className="text-muted-foreground tabular-nums">{t('adm.cap.rows', { rows: tbl.rows.toLocaleString(language) })}</span>
                  <Badge variant="outline">{tbl.size}</Badge>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
