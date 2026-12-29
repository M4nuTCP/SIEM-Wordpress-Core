export type WebResult =
  | "responding"
  | "http_error"
  | "unreachable"
  | "not_checked";
export type ConnectionCheck = {
  checked_at?: string;
  plugin_verified_at?: string;
  consecutive_failures?: number;
  web_result?: WebResult;
  http_status?: number | null;
};
export function connectionIndicator(
  site: {
    status: string;
    inactive_reason?: string | null;
    last_heartbeat?: string;
    heartbeat_timeout_hours?: number | null;
    connection_check?: ConnectionCheck;
  },
  organizationMinutes = 1560,
  now = Date.now(),
): {
  status: "active" | "warning" | "never" | "disconnected";
  minutes?: number;
} {
  if (
    site.status === "inactive" &&
    ["plugin_disconnected", "plugin_deactivated_by_user", "token_invalidated"]
      .includes(site.inactive_reason || "")
  ) return { status: "disconnected" };
  const check = site.connection_check;
  const verifiedAge = check?.plugin_verified_at
    ? now - Date.parse(check.plugin_verified_at)
    : Infinity;
  const minutes = site.last_heartbeat
    ? Math.max(0, Math.floor((now - Date.parse(site.last_heartbeat)) / 60000))
    : undefined;
  if (
    verifiedAge >= 0 && verifiedAge < 8 * 3600000 &&
    check?.consecutive_failures === 0
  ) return { status: "active", minutes };
  if (minutes === undefined || !Number.isFinite(minutes)) {
    return { status: "never" };
  }
  const timeout = heartbeatTimeoutHours(
    site.heartbeat_timeout_hours,
    organizationMinutes / 60,
  ) * 60;
  if (minutes < Math.min(480, timeout / 2)) {
    return { status: "active", minutes };
  }
  // A delayed schedule is a warning until the external checker has repeated its verification.
  return {
    status: minutes >= timeout && (check?.consecutive_failures || 0) >= 2
      ? "disconnected"
      : "warning",
    minutes,
  };
}
export function heartbeatTimeoutHours(
  siteValue: unknown,
  organizationValue: unknown,
  fallback = 26,
): number {
  for (const candidate of [siteValue, organizationValue, fallback]) {
    if (
      typeof candidate === "number" && Number.isFinite(candidate) &&
      candidate >= 8 && candidate <= 168
    ) return candidate;
  }
  return 26;
}
export function connectionObservation(
  pluginVerified: boolean,
  webStatus: number | null,
  attempted: boolean,
) {
  const webResult: WebResult = !attempted
    ? "not_checked"
    : webStatus === null
    ? "unreachable"
    : webStatus >= 500
    ? "http_error"
    : "responding";
  return {
    pluginVerified,
    webResult,
    webStatus,
    kind: pluginVerified
      ? "plugin_verified"
      : webResult === "responding"
      ? "plugin_signal_lost"
      : webResult === "http_error"
      ? "website_http_error"
      : webResult === "unreachable"
      ? "website_unreachable"
      : "verification_unavailable",
  };
}
