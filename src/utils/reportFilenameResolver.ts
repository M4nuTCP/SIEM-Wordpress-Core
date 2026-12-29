/**
 * Centralized utility for resolving report filename variables.
 * Used by: AutomationEditor (test send), schedule-reports (automated), UI previews.
 */

export function resolveReportFilename(
  template: string,
  vars: {
    sitio?: string;
    periodo?: string;
    empresa?: string;
  }
): string {
  return template
    .replace(/\{sitio\}/g, vars.sitio || 'sitio')
    .replace(/\{periodo\}/g, vars.periodo || 'periodo')
    .replace(/\{empresa\}/g, vars.empresa || 'empresa');
}

export function buildPeriodLabel(startDate: Date, periodType?: string): string {
  const fmtDate = (d: Date) => `${d.getDate()}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const now = new Date();

  if (periodType === 'last_7_days' || periodType === 'last_15_days' || periodType === 'last_30_days') {
    return `${fmtDate(startDate)} - ${fmtDate(now)}`;
  }

  // For calendar-based periods, compute the actual end date
  if (periodType === 'previous_month') {
    const endDate = new Date(now.getFullYear(), now.getMonth(), 0); // last day of prev month
    const start = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
    return `${fmtDate(start)} - ${fmtDate(endDate)}`;
  }

  if (periodType === 'previous_week') {
    const dayOfWeek = now.getDay();
    const lastSunday = new Date(now);
    lastSunday.setDate(now.getDate() - dayOfWeek);
    const lastMonday = new Date(lastSunday);
    lastMonday.setDate(lastSunday.getDate() - 6);
    return `${fmtDate(lastMonday)} - ${fmtDate(lastSunday)}`;
  }

  if (periodType === 'previous_quarter') {
    const currentQ = Math.floor(now.getMonth() / 3);
    const qStart = new Date(now.getFullYear(), (currentQ - 1) * 3, 1);
    if (currentQ === 0) { qStart.setFullYear(now.getFullYear() - 1); qStart.setMonth(9); }
    const qEnd = new Date(qStart.getFullYear(), qStart.getMonth() + 3, 0);
    return `${fmtDate(qStart)} - ${fmtDate(qEnd)}`;
  }

  return `${fmtDate(startDate)} - ${fmtDate(now)}`;
}

/**
 * Strip protocol (http://, https://) and trailing slash from a domain string.
 */
export function cleanDomain(domain: string): string {
  return domain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

/**
 * Sanitize filename for use as attachment or download.
 */
export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9_.-]/g, '-').replace(/-+/g, '-');
}
