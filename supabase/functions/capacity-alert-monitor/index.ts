import { createClient } from "npm:@supabase/supabase-js@2.106.1";

import { appUrl, mailFrom, adminNotifyEmail } from "../_shared/app-config.ts";

const ALERT_RECIPIENT = adminNotifyEmail();
const RESEND_FROM = mailFrom("SIEM WordPress Capacity");
const RESEND_API_URL = "https://api.resend.com/emails";

// Cooldown global: tras enviar un email, descansamos 24h antes de mandar otro.
// Excepción: escalada A ROJO siempre se manda aunque sea inmediata, porque es crítico.
const COOLDOWN_HOURS = 24;

type Status = "green" | "yellow" | "red";

type MetricStatus = {
  key: string;
  label: string;
  value: number;
  unit: string;
  yellow: number;
  red: number;
  status: Status;
};

function getStatus(value: number, yellow: number, red: number): Status {
  if (value >= red) return "red";
  if (value >= yellow) return "yellow";
  return "green";
}

function pickWorst(...statuses: Status[]): Status {
  if (statuses.includes("red")) return "red";
  if (statuses.includes("yellow")) return "yellow";
  return "green";
}

function getMetricStatuses(metrics: any): MetricStatus[] {
  const t = metrics.thresholds;
  return [
    {
      key: "connections",
      label: "Database connections",
      value: Number(metrics.connections.used_pct ?? 0),
      unit: "%",
      yellow: Math.max(Number(t.connections_yellow_pct ?? 0), 75),
      red: Math.max(Number(t.connections_red_pct ?? 0), 90),
      status: "green",
    },
    {
      key: "webs",
      label: "Active sites 24h",
      value: Number(metrics.webs.with_heartbeat_24h ?? 0),
      unit: " sites",
      yellow: Number(t.webs_yellow ?? 80),
      red: Number(t.webs_red ?? 150),
      status: "green",
    },
    {
      key: "alerts",
      label: "Alerts per minute",
      value: Number(metrics.activity.alerts_per_min_1h ?? 0),
      unit: "/min",
      yellow: Number(t.alerts_per_min_yellow ?? 5),
      red: Number(t.alerts_per_min_red ?? 20),
      status: "green",
    },
    {
      key: "users",
      label: "Active users",
      value: Number(metrics.sessions.users_active_30min ?? 0),
      unit: " users",
      yellow: Number(t.users_active_yellow ?? 6),
      red: Number(t.users_active_red ?? metrics.auth_pool?.absolute_limit ?? 10),
      status: "green",
    },
  ].map((metric) => ({ ...metric, status: getStatus(metric.value, metric.yellow, metric.red) }));
}

function describeMetric(metric: MetricStatus): string {
  const value = metric.unit === "%" ? `${metric.value}%` : `${metric.value}${metric.unit}`;
  return `${metric.label}: ${value} (yellow >= ${metric.yellow}${metric.unit}, red >= ${metric.red}${metric.unit})`;
}

function getTriggerSummary(metricStatuses: MetricStatus[]): string {
  const triggered = metricStatuses
    .filter((metric) => metric.status !== "green")
    .sort((a, b) => (a.status === "red" ? -1 : b.status === "red" ? 1 : b.value - a.value));

  if (triggered.length === 0) return "All metrics are below their thresholds";
  return triggered.map(describeMetric).join(" · ");
}

function shouldSendEmail(
  newStatus: Status,
  prev: { current_status: string | null; last_alerted_at: string | null; last_alert_status: string | null }
): { send: boolean; reason: string } {
  const prevStatus = (prev.current_status ?? "green") as Status;
  const lastAlertStatus = (prev.last_alert_status ?? null) as Status | null;
  const lastAlertedAt = prev.last_alerted_at ? new Date(prev.last_alerted_at).getTime() : 0;
  const hoursSinceLast = lastAlertedAt ? (Date.now() - lastAlertedAt) / 3600000 : Infinity;

  // 1. Escalada a ROJO: siempre dispara (es lo crítico, no esperamos cooldown)
  if (newStatus === "red" && lastAlertStatus !== "red") {
    return { send: true, reason: "escalated-to-red" };
  }

  // 2. Cooldown global de 24h: cualquier otro envío respeta el descanso
  if (hoursSinceLast < COOLDOWN_HOURS) {
    return { send: false, reason: `cooldown-24h (${Math.round(hoursSinceLast * 10) / 10}h since the last one)` };
  }

  // 3. Re-aviso si sigue en rojo y han pasado 24h
  if (newStatus === "red") {
    return { send: true, reason: "still-red-24h" };
  }
  // 4. Escalada a amarillo (cooldown ya pasado)
  if (newStatus === "yellow" && prevStatus !== "yellow") {
    return { send: false, reason: "yellow-pending-confirmation" };
  }
  // 4b. Amarillo persistente: evita avisos por picos breves de conexiones.
  if (newStatus === "yellow" && lastAlertStatus !== "yellow") {
    return { send: true, reason: "persistent-yellow" };
  }
  // 5. Recovery: tras estar en rojo/amarillo, hemos vuelto a verde
  if (newStatus === "green" && (lastAlertStatus === "red" || lastAlertStatus === "yellow")) {
    return { send: true, reason: "recovery" };
  }
  return { send: false, reason: "no-change" };
}

function buildEmailHtml(status: Status, reason: string, metrics: any, triggerSummary: string): string {
  const color = status === "red" ? "#dc2626" : status === "yellow" ? "#d97706" : "#16a34a";
  const emoji = status === "red" ? "🔴" : status === "yellow" ? "🟡" : "🟢";
  const titles: Record<Status, string> = {
    red: "SIEM WordPress capacity alert — act now",
    yellow: "SIEM WordPress capacity warning — keep an eye on it",
    green: "SIEM WordPress capacity back to normal",
  };
  const c = metrics.connections;
  const w = metrics.webs;
  const a = metrics.activity;
  const s = metrics.sessions;

  return `
<!DOCTYPE html>
<html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a;background:#f8fafc">
  <div style="background:white;border-radius:12px;padding:24px;border-left:4px solid ${color}">
    <h1 style="margin:0 0 8px;font-size:22px;color:${color}">${emoji} ${titles[status]}</h1>
    <p style="color:#64748b;margin:0 0 24px;font-size:13px">Reason: <code>${reason}</code> · ${new Date().toISOString()}</p>
    <p style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin:0 0 16px;font-size:14px"><strong>Metrics over the threshold:</strong> ${triggerSummary}</p>

    <h2 style="font-size:15px;margin:24px 0 12px">Current metrics</h2>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0">Database connections</td><td style="text-align:right;font-family:monospace"><strong>${c.used} / ${c.max}</strong> (${c.used_pct}%)</td></tr>
      <tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0">Active sites (24h)</td><td style="text-align:right;font-family:monospace"><strong>${w.with_heartbeat_24h}</strong> of ${w.total}</td></tr>
      <tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0">Alerts in the last hour</td><td style="text-align:right;font-family:monospace"><strong>${a.alerts_1h}</strong> (${a.alerts_per_min_1h}/min)</td></tr>
      <tr><td style="padding:8px 0">Active users (30 min)</td><td style="text-align:right;font-family:monospace"><strong>${s.users_active_30min}</strong> / auth pool ${metrics.auth_pool.absolute_limit}</td></tr>
    </table>

    <a href="${appUrl()}/admin" style="display:inline-block;margin-top:24px;background:${color};color:white;padding:10px 20px;border-radius:8px;text-decoration:none;font-size:14px">Open the capacity panel</a>

    <p style="color:#94a3b8;font-size:12px;margin-top:24px">SIEM WordPress Capacity Monitor · triggered by events · cooldown ${COOLDOWN_HOURS} h (except when it turns red)</p>
  </div>
</body></html>`;
}

Deno.serve(async (req) => {
  const configuredSecret = Deno.env.get("CRON_SECRET") ?? "";
  const providedSecret = req.headers.get("x-cron-secret") ?? "";
  if (!configuredSecret || providedSecret !== configuredSecret) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const resendKey = Deno.env.get("RESEND_API_KEY");

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: metrics, error: metricsError } = await supabase.rpc("get_capacity_metrics");
    if (metricsError || !metrics) {
      throw new Error(`get_capacity_metrics failed: ${metricsError?.message ?? "no data"}`);
    }

    const metricStatuses = getMetricStatuses(metrics);
    const overall = pickWorst(...metricStatuses.map((metric) => metric.status));
    const triggerSummary = getTriggerSummary(metricStatuses);

    const { data: state } = await supabase
      .from("capacity_alert_state")
      .select("current_status,last_alerted_at,last_alert_status")
      .eq("id", true)
      .maybeSingle();

    const decision = shouldSendEmail(overall, state ?? { current_status: "green", last_alerted_at: null, last_alert_status: null });

    let emailSent = false;
    if (decision.send) {
      if (!resendKey) {
        console.warn("[capacity-alert-monitor] RESEND_API_KEY no configurada, no se envía email");
      } else {
        const subject = `${overall === "red" ? "🔴" : overall === "yellow" ? "🟡" : "🟢"} SIEM WordPress capacity: ${overall} — ${triggerSummary}`;
        const resp = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: RESEND_FROM,
            to: [ALERT_RECIPIENT],
            reply_to: ALERT_RECIPIENT,
            subject,
            html: buildEmailHtml(overall, decision.reason, metrics, triggerSummary),
          }),
        });
        if (!resp.ok) {
          const txt = await resp.text().catch(() => "");
          console.error("[capacity-alert-monitor] Resend error:", resp.status, txt);
        } else {
          emailSent = true;
          console.log(`[capacity-alert-monitor] Email enviado: status=${overall} reason=${decision.reason}`);
        }
      }
    }

    const updates: Record<string, unknown> = {
      current_status: overall,
      last_metrics: { ...metrics, alert_thresholds: metricStatuses, trigger_summary: triggerSummary },
      updated_at: new Date().toISOString(),
    };
    if (emailSent) {
      updates.last_alerted_at = new Date().toISOString();
      updates.last_alert_status = overall;
    }
    await supabase.from("capacity_alert_state").update(updates).eq("id", true);

    return new Response(
      JSON.stringify({
        ok: true,
        status: overall,
        decision: decision.reason,
        triggerSummary,
        emailSent,
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("[capacity-alert-monitor] error:", err);
    return new Response(
      JSON.stringify({ ok: false, error: "Internal server error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
