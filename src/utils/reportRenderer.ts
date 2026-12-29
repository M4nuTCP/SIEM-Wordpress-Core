/**
 * Report HTML Renderer
 * Combines a ReportTemplateConfig + ReportData to produce a complete HTML document
 * that matches the reference template design.
 */
import type { ReportTemplateConfig, ReportData } from '@/types/reportTemplate';
import { SIEMWP_LOGO_DATA_URI } from '@/utils/siemwpBranding';
import { getReportStrings, type ReportI18nStrings } from '@/utils/reportI18n';
import { escapeHtml, safeCssColor, safeImageSrc } from '../../supabase/functions/_shared/html-escape';

// ─── CSS (extracted from reference template) ─────────────────────

const REPORT_CSS = `
*{margin:0;padding:0;box-sizing:border-box;-webkit-text-size-adjust:100%}
body{font-family:'Helvetica Neue',Arial,sans-serif;background:#fff;color:#0f172a;font-size:9.5pt;line-height:1.6;overflow-wrap:break-word;text-rendering:geometricPrecision;margin:0;padding:0}
@page{size:A4;margin:16mm 16mm 20mm 16mm}
@media print{body{background:#fff}.pb{page-break-before:always;break-before:page}.nopb{page-break-inside:avoid;break-inside:avoid}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}}
.cover{min-height:297mm;display:flex;flex-direction:column;padding:52px 56px;color:#fff}
.cover-agency{display:flex;flex-direction:row;align-items:center;gap:20px}
.cover-logo-img{height:56px;width:auto;max-width:200px;object-fit:contain;object-position:left center;display:block}
.cover-logo-placeholder{height:56px;width:160px;border:1px dashed rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;font-size:9px;text-transform:uppercase;letter-spacing:2px;color:rgba(255,255,255,.25)}
.cover-agency-name{font-size:15px;font-weight:700;color:#fff;letter-spacing:.2px;line-height:1.3}
.cover-agency-sub{font-size:10px;color:rgba(255,255,255,.35);margin-top:2px;letter-spacing:.3px}
.cover-main{flex:1;display:flex;flex-direction:column;justify-content:center}
.cover-label{font-size:9px;text-transform:uppercase;letter-spacing:3px;color:rgba(255,255,255,.3);margin-bottom:20px}
.cover-title{font-size:58px;font-weight:700;line-height:1;letter-spacing:-2px;color:#fff;margin-bottom:32px}
.cover-rule{width:40px;height:2px;background:rgba(255,255,255,.25)}
.cover-client{border-top:1px solid rgba(255,255,255,.1);padding-top:28px;display:grid;grid-template-columns:1fr 1fr;gap:32px}
.cover-client-label{font-size:8px;text-transform:uppercase;letter-spacing:2px;color:rgba(255,255,255,.3);margin-bottom:10px}
.cover-client-value{font-size:14px;font-weight:600;color:#fff;line-height:1.3}
.cover-client-date{font-size:13px;font-weight:600;color:rgba(255,255,255,.8)}
.cover-sites{display:flex;flex-direction:column;gap:6px}
.cover-site{font-size:12px;color:rgba(255,255,255,.65);display:flex;align-items:center;gap:8px}
.cover-site::before{content:'';width:4px;height:4px;border-radius:50%;background:rgba(255,255,255,.3);flex-shrink:0}
.page{max-width:794px;margin:0 auto;padding:24px 56px 40px 56px}
.sec{margin-bottom:50px}
.sec-head{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:16px;padding-bottom:8px;border-bottom:1px solid #e2e8f0}
.sec-title{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#0f172a}
.sec-sub{font-size:9px;color:#94a3b8;margin-left:10px}
.sec-count{font-size:9px;color:#64748b;text-transform:uppercase;letter-spacing:.5px}
.part-divider{padding:28px 0 24px;border-top:2px solid #0f172a;page-break-before:always;break-before:page}
.part-divider-title{font-size:18px;font-weight:700;letter-spacing:-.3px;color:#0f172a;margin-bottom:8px}
.part-divider-body{font-size:10px;color:#64748b;line-height:1.7;max-width:560px}
.big-numbers{display:grid;gap:0;border:1px solid #e2e8f0;margin-bottom:20px;width:100%}
.big-num{display:flex;flex-direction:column;justify-content:center;align-items:center;padding:22px 20px;border-right:1px solid #e2e8f0;text-align:center;overflow:hidden;min-height:95px}
.big-num:last-child{border-right:none}
.big-num-value{font-size:48px;font-weight:700;line-height:1;color:#0f172a;margin:0 0 14px 0;padding:0;letter-spacing:-1px;text-align:center}
.big-num-label{font-size:11px;color:#334155;line-height:1.4;margin:0;padding:0}
.activity-wrap{border:1px solid #e2e8f0;padding:20px;margin-bottom:12px}
.activity-title{font-size:9px;text-transform:uppercase;letter-spacing:1px;color:#94a3b8;margin-bottom:16px}
.day-chart{display:flex;align-items:flex-end;gap:3px;height:140px;padding:0 4px}
.day-bar{flex:1;min-width:4px;border-radius:2px 2px 0 0;background:#6366f1}
.day-bar.peak{background:#ef4444}
.day-bar.high{background:#f59e0b}
.day-bar.mid{background:#6366f1}
.day-axis{display:flex;gap:3px;padding:4px 4px 0;font-size:7px;color:#94a3b8;text-align:center}
.day-lbl{flex:1;min-width:4px;text-align:center}
.activity-desc{font-size:12px;color:#334155;line-height:1.6}
.activity-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #f1f5f9}
.activity-row:last-child{border-bottom:none}
.activity-dot{width:6px;height:6px;border-radius:50%;flex-shrink:0}
.activity-text{font-size:11px;color:#334155;line-height:1.5}
.activity-note{font-size:9px;color:#94a3b8;margin-top:10px}
.threat-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:0;border:1px solid #e2e8f0}
.threat-item{display:flex;align-items:center;padding:16px 20px;border-bottom:1px solid #e2e8f0;border-right:1px solid #e2e8f0}
.threat-item-text{flex:1;padding-right:16px}
.threat-item-num{width:64px;display:flex;align-items:center;justify-content:flex-end;flex-shrink:0}
.threat-item:nth-child(2n){border-right:none}
.threat-item:nth-last-child(-n+2){border-bottom:none}
.threat-name{font-size:12px;font-weight:600;color:#0f172a;margin-bottom:3px}
.threat-desc{font-size:9.5px;color:#64748b;line-height:1.5}
.threat-count{font-size:36px;font-weight:700;color:#0f172a;line-height:1;text-align:right;white-space:nowrap}
.updates-table{width:100%;border-collapse:collapse;border:1px solid #e2e8f0}
.updates-table thead{background:#f8fafc;border-bottom:1px solid #e2e8f0}
.updates-table th{padding:9px 14px;text-align:left;font-size:8.5px;text-transform:uppercase;letter-spacing:.8px;color:#64748b;font-weight:700;white-space:nowrap}
.updates-table td{padding:11px 14px;border-bottom:1px solid #e2e8f0;vertical-align:middle;font-size:10px}
.updates-table tbody tr:last-child td{border-bottom:none}
.update-name{font-weight:600;color:#0f172a;margin-bottom:2px}
.update-site{font-size:9px;color:#94a3b8}
.version-arrow{display:flex;align-items:center;gap:8px;font-family:'Courier New',monospace;font-size:9.5px}
.version-from{color:#64748b}
.version-sep{color:#94a3b8}
.version-to{color:#15803d;font-weight:700}
.update-type{display:inline-block;font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;padding:2px 7px;border:1px solid}
.update-type.security{color:#b91c1c;border-color:#b91c1c;background:#fef2f2}
.update-type.feature{color:#1d4ed8;border-color:#1d4ed8;background:#eff6ff}
.update-type.fix{color:#b45309;border-color:#b45309;background:#fffbeb}
.badge{display:inline-block;padding:3px 8px;font-size:8.5px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;white-space:nowrap;border-radius:3px}
.badge.resolved{color:#15803d;background:none;border:none;padding:0}
.badge.acknowledged{color:#b45309;background:none;border:none;padding:0}
.badge.open{color:#b91c1c;background:none;border:none;padding:0}
.badge.blocked{color:#b91c1c;background:none;border:none;padding:0}
.badge.active{color:#15803d;background:none;border:none;padding:0}
.badge.inactive{color:#94a3b8;background:none;border:none;padding:0}
.badge.permanent{color:#b91c1c;background:none;border:none;padding:0}
.badge.rate-limit{color:#b45309;background:none;border:none;padding:0}
.t-wrap{border:1px solid #e2e8f0;overflow:hidden;margin-bottom:8px;margin-top:12px}
.t{width:100%;border-collapse:collapse;font-size:9px;table-layout:fixed}
.t thead{background:#f8fafc;border-bottom:1px solid #e2e8f0}
.t th{padding:7px 8px;text-align:left;font-size:8px;text-transform:uppercase;letter-spacing:.8px;color:#64748b;font-weight:700;white-space:nowrap;overflow:hidden}
.t td{padding:8px 8px;border-bottom:1px solid #e2e8f0;vertical-align:middle;color:#334155;overflow:hidden;text-overflow:ellipsis;font-size:9px}
.t tbody tr:last-child td{border-bottom:none}
.td-bold{font-weight:700;color:#0f172a}
.td-mono{font-family:'Courier New',monospace;font-size:8.5px;color:#64748b}
.td-muted{color:#94a3b8;font-size:8.5px}
.td-wrap{white-space:normal;word-break:break-word}
.td-nowrap{white-space:nowrap}
.stat-strip{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #e2e8f0;margin-bottom:16px}
.stat-cell{padding:18px 20px;border-right:1px solid #e2e8f0;text-align:center}
.stat-cell:last-child{border-right:none}
.stat-num{font-size:32px;font-weight:700;color:#0f172a;line-height:1;margin-bottom:5px}
.stat-lbl{font-size:8.5px;text-transform:uppercase;letter-spacing:.8px;color:#94a3b8}
.page-last{display:flex;flex-direction:column;padding-top:40px}
.page-last-content{display:block}
.report-footer{margin-top:auto;padding-top:16px;border-top:1px solid #cbd5e1;display:flex;justify-content:space-between;align-items:flex-start;gap:40px}
.rf-brand{font-size:12px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:1px;margin-bottom:4px}
.rf-meta{font-size:9px;color:#94a3b8;line-height:1.7}
.rf-disc{font-size:8.5px;color:#94a3b8;line-height:1.7;max-width:420px;text-align:right}
.cover-header{display:flex;justify-content:space-between;align-items:flex-start}
.cover-siemwp{display:flex;align-items:center;gap:14px}
.cover-siemwp img{height:48px;width:auto}
.cover-siemwp-text{display:flex;flex-direction:column}
.cover-siemwp-name{font-size:15px;font-weight:700;color:rgba(255,255,255,.9);letter-spacing:.2px;line-height:1.3}
.cover-siemwp-sub{font-size:10px;color:rgba(255,255,255,.35);margin-top:2px;letter-spacing:.3px}
.footer-siemwp{margin-top:12px;padding-top:10px;border-top:1px solid #e2e8f0;display:flex;align-items:center;gap:10px;width:100%;justify-content:center}
.footer-siemwp img{height:20px;width:auto;opacity:.7}
.footer-siemwp span{font-size:9.5px;color:#94a3b8;letter-spacing:.3px}
`;

// ─── Helpers ─────────────────────────────────────────────────────

function esc(s: string): string { return escapeHtml(s); }

function fmtDate(iso: string, short = false): string {
  try {
    const d = new Date(iso);
    if (short) {
      return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch { return iso; }
}

function barClass(pct: number): string {
  if (pct >= 76) return 'peak';
  if (pct >= 51) return 'high';
  if (pct >= 26) return 'mid';
  return '';
}

function threatCountColor(count: number, max: number): string {
  const ratio = count / max;
  if (ratio >= 0.5) return '#b91c1c';
  if (ratio >= 0.2) return '#b45309';
  return '#64748b';
}

function statusBadge(status: string, i: ReportI18nStrings): string {
  const map: Record<string, [string, string]> = {
    resolved: ['resolved', i.statusResolved],
    acknowledged: ['acknowledged', i.statusReview],
    open: ['open', i.statusOpen],
  };
  const [cls, label] = map[status] || ['', status];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function actionBadge(action: string, i: ReportI18nStrings): string {
  const map: Record<string, [string, string]> = {
    block: ['blocked', i.actionBlock],
    rate_limit: ['rate-limit', i.actionRateLimit],
    quarantine: ['acknowledged', i.actionQuarantine],
  };
  const [cls, label] = map[action] || ['', action];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

// ─── Section Renderers ───────────────────────────────────────────

function renderCover(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  const bgStyle = safeImageSrc(cfg.cover.bgImage)
    ? `background:url('${safeImageSrc(cfg.cover.bgImage)}') center/cover no-repeat`
    : `background:${safeCssColor(cfg.cover.bgColor, '#0f172a')}`;

  const logoHtml = safeImageSrc(cfg.cover.logo)
    ? `<img class="cover-logo-img" src="${safeImageSrc(cfg.cover.logo)}" alt="Logo">`
    : `<div class="cover-logo-placeholder">${esc(i.logoPlaceholder)}</div>`;

  const titleLines = cfg.cover.reportTitle.split(/\s+/);
  const titleHtml = titleLines.length > 2
    ? titleLines.reduce((acc, word, idx) => acc + esc(word) + (idx % 2 === 0 && idx < titleLines.length - 1 ? '<br>' : ' '), '')
    : esc(cfg.cover.reportTitle);

  const siemwpBadge = cfg.cover.whiteLabel === false
    ? `<div class="cover-siemwp">
      <img src="${SIEMWP_LOGO_DATA_URI}" alt="SIEM WordPress" />
      <div class="cover-siemwp-text">
        <div class="cover-siemwp-name">SIEM WordPress</div>
        <div class="cover-siemwp-sub">Powered by SIEM WordPress</div>
      </div>
    </div>`
    : '';

  return `<div class="cover" data-pdf-section="cover" style="${bgStyle}">
  <div class="cover-header">
    <div class="cover-agency">
      ${logoHtml}
      <div>
        <div class="cover-agency-name">${esc(cfg.cover.agencyName)}</div>
        <div class="cover-agency-sub">${esc(cfg.cover.agencySubtitle)}</div>
      </div>
    </div>
    ${siemwpBadge}
  </div>
  <div class="cover-main">
    <div class="cover-label">${esc(cfg.cover.reportLabel)}</div>
    <div class="cover-title">${titleHtml}</div>
    <div class="cover-rule"></div>
  </div>
  <div class="cover-client">
    <div>
      <div class="cover-client-label">${esc(i.preparedFor)}</div>
      <div class="cover-client-value">${esc(data.client.name)}</div>
      <div style="margin-top:20px">
        <div class="cover-client-label">${esc(i.reportDate)}</div>
        <div class="cover-client-date">${esc(data.period.label)}</div>
      </div>
    </div>
    <div>
      <div class="cover-client-label">${esc(i.monitoredSites)}</div>
      <div class="cover-sites">
        ${data.sites.map(s => `<div class="cover-site">${esc(s)}</div>`).join('\n        ')}
      </div>
    </div>
  </div>
</div>`;
}

function renderKpis(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.kpis?.visible) return '';
  // Una plantilla puede traer sections.kpis sin items (JSON parcial).
  const items = Array.isArray(cfg.kpis.items) ? cfg.kpis.items : [];
  const activeItems = items.filter(it => it.active);
  if (activeItems.length === 0) return '';

  const valueMap: Record<string, { value: number; color: string }> = {
    kpi_attacks: { value: data.stats.totalAttacks, color: '#1d4ed8' },
    kpi_blocked: { value: data.stats.blockedAttacks, color: '#15803d' },
    kpi_resolved: { value: data.stats.resolvedAlerts ?? data.alerts.filter(a => a.status === 'resolved').length, color: '#0f172a' },
    kpi_ips: { value: data.stats.blockedIPs, color: '#0f172a' },
    kpi_updates: { value: data.stats.pluginsUpdated, color: '#0f172a' },
  };

  const cols = activeItems.length;
  return `<div class="sec nopb" data-pdf-section="kpis">
  <div class="sec-head">
    <span class="sec-title">${esc(i.kpisTitle)}</span>
    <span class="sec-count">${esc(data.period.label)}</span>
  </div>
  <div class="big-numbers" style="grid-template-columns:repeat(${cols},1fr)">
    ${activeItems.map(item => {
      const v = valueMap[item.id] || { value: 0, color: '#0f172a' };
      return `<div class="big-num">
      <div class="big-num-value" style="color:${v.color}">${v.value}</div>
      <div class="big-num-label">${esc(item.id === 'kpi_blocked' && /^(Ataques bloqueados|Attacks blocked)$/.test(item.label) ? (i.dateLocale === 'es-ES' ? 'Alertas con bloqueo' : 'Alerts with recorded blocks') : item.id === 'kpi_attacks' && /^(Ataques detectados|Attacks detected)$/.test(item.label) ? (i.dateLocale === 'es-ES' ? 'Alertas registradas' : 'Recorded alerts') : item.label)}</div>
    </div>`;
    }).join('\n    ')}
  </div>
</div>`;
}

function renderDailyActivity(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.dailyActivity.visible) return '';
  const max = Math.max(...data.dailyActivity, 1);
  const bars = data.dailyActivity.map((v) => {
    const pct = Math.round((v / max) * 100);
    const cls = barClass(pct);
    return `<div class="day-bar ${cls}" style="height:${Math.max(pct, 3)}%"></div>`;
  }).join('\n        ');
  const labels = data.dailyActivity.map((_, idx) => `<div class="day-lbl">${idx + 1}</div>`).join('');

  const noteText = cfg.dailyActivity.footerNote || '';

  return `<div class="sec nopb" data-pdf-section="dailyActivity">
  <div class="sec-head">
    <span class="sec-title">${esc(i.dailyTitle)}</span>
    <span class="sec-count">${esc(i.dailySub)}</span>
  </div>
  <div class="activity-wrap">
    <div class="activity-title">${esc(i.dailyChartTitle)}</div>
    <div class="day-chart">
      ${bars}
    </div>
    <div class="day-axis">${labels}</div>
    ${noteText ? `<div class="activity-note">${esc(noteText)}</div>` : ''}
  </div>
</div>`;
}

function renderThreatTypes(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.threatTypes.visible) return '';
  const items = data.threatTypes.slice(0, cfg.threatTypes.maxItems);
  if (items.length === 0) return '';
  const maxCount = Math.max(...items.map(it => it.count), 1);
  const totalCount = items.reduce((s, it) => s + it.count, 0);

  return `<div class="sec nopb" data-pdf-section="threatTypes">
  <div class="sec-head">
    <span class="sec-title">${esc(i.threatTitle)}</span>
    <span class="sec-count">${i.threatCount.replace('{count}', String(totalCount))}</span>
  </div>
  <div class="threat-grid">
    ${items.map(t => `<div class="threat-item">
      <div class="threat-item-text">
        <div class="threat-name">${esc(t.displayName)}</div>
        ${cfg.threatTypes.showDescription ? `<div class="threat-desc">${esc(t.description)}</div>` : ''}
      </div>
      <div class="threat-item-num"><div class="threat-count" style="color:${threatCountColor(t.count, maxCount)}">${t.count}</div></div>
    </div>`).join('\n    ')}
  </div>
</div>`;
}

function renderUpdates(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.updates.visible) return '';
  if (data.updates.length === 0) {
    return `<div class="sec nopb" data-pdf-section="updates">
  <div class="sec-head">
    <div>
      <span class="sec-title">${esc(i.updatesTitle)}</span>
      <span class="sec-sub">${esc(i.updatesSub)}</span>
    </div>
    <span class="sec-count">${i.updatesCount.replace('{count}', '0')}</span>
  </div>
  <div style="padding:24px;border:1px solid #e2e8f0;text-align:center;color:#94a3b8;font-size:10px">${esc(i.updatesEmpty)}</div>
</div>`;
  }
  const cols = cfg.updates.columns;

  return `<div class="sec nopb" data-pdf-section="updates">
  <div class="sec-head">
    <div>
      <span class="sec-title">${esc(i.updatesTitle)}</span>
      <span class="sec-sub">${esc(i.updatesSubMonth)}</span>
    </div>
    <span class="sec-count">${i.updatesCount.replace('{count}', String(data.updates.length))}</span>
  </div>
  <table class="updates-table">
    <thead><tr>
      ${cols.name ? `<th>${esc(i.colPluginTheme)}</th>` : ''}
      ${cols.version ? `<th>${esc(i.colVersion)}</th>` : ''}
      ${cols.site ? `<th>${esc(i.colSite)}</th>` : ''}
      ${cols.date ? `<th>${esc(i.colDate)}</th>` : ''}
    </tr></thead>
    <tbody>
      ${data.updates.map(u => `<tr>
        ${cols.name ? `<td><div class="update-name">${esc(u.name)}</div><div class="update-site">${esc(u.category)}</div></td>` : ''}
        ${cols.version ? `<td><div class="version-arrow"><span class="version-from">${esc(u.versionFrom)}</span><span class="version-sep">→</span><span class="version-to">${esc(u.versionTo)}</span></div></td>` : ''}
        ${cols.site ? `<td style="font-size:9.5px;color:#64748b">${esc(u.site)}</td>` : ''}
        ${cols.date ? `<td style="font-size:9.5px;color:#94a3b8">${fmtDate(u.date, true)}</td>` : ''}
      </tr>`).join('\n      ')}
    </tbody>
  </table>
</div>`;
}

function renderPart2Divider(cfg: ReportTemplateConfig): string {
  if (!cfg.part2Divider.visible) return '';
  return `<div class="part-divider" data-pdf-section="part2Divider">
  <div>
    <div class="part-divider-title">${esc(cfg.part2Divider.title)}</div>
    <div class="part-divider-body">${esc(cfg.part2Divider.body)}</div>
  </div>
</div>`;
}

function renderAlerts(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.alerts.visible) return '';
  const filtered = data.alerts.filter(a => cfg.alerts.severityFilter.includes(a.severity as any));
  if (filtered.length === 0) {
    return `<div class="sec" data-pdf-section="alerts">
  <div class="sec-head">
    <span class="sec-title">${esc(i.alertsTitle)}</span>
    <span class="sec-count">${i.alertsCount.replace('{count}', '0')}</span>
  </div>
  <div style="padding:24px;border:1px solid #e2e8f0;text-align:center;color:#94a3b8;font-size:10px">${esc(i.alertsEmpty)}</div>
</div>`;
  }
  const cols = cfg.alerts.columns;

  const severityLabels: Record<string, string> = {
    critical: i.sevCriticalPlural, high: i.sevHighPlural, medium: i.sevMediumPlural, low: i.sevLowPlural, info: i.sevInfoPlural
  };
  const countParts = cfg.alerts.severityFilter
    .map(s => {
      const count = filtered.filter(a => a.severity === s).length;
      return count > 0 ? `${count} ${esc(severityLabels[s] || s)}` : null;
    })
    .filter(Boolean);
  const subtitleText = countParts.join(' · ');

  const badgeLabelMap: Record<string, string> = {
    critical: i.sevCritical, high: i.sevHigh, medium: i.sevMedium, low: i.sevLow, info: i.sevInfo
  };
  const sevColorMap: Record<string, string> = { critical: '#fca5a5', high: '#fdba74', medium: '#fde68a', low: '#bfdbfe', info: '#e2e8f0' };

  return `<div class="sec" data-pdf-section="alerts" style="margin-top:0;padding-top:0">
  <div class="sec-head">
    <span class="sec-title">${esc(i.alertsTitle)}</span>
    <span class="sec-sub">${subtitleText}</span>
  </div>
  <div style="border:1px solid #e2e8f0">
    <div style="display:flex;background:#f8fafc;border-bottom:1px solid #e2e8f0;">
      ${cols.severity ? `<div style="width:70px;min-width:70px;display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;padding:5px 4px;border-right:1px solid #e2e8f0">${esc(i.colSeverity)}</div>` : ''}
      <div style="flex:2;min-width:0;padding:5px 6px;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px">${esc(i.colTitle)}</div>
      ${cols.domain ? `<div style="flex:1;min-width:0;padding:5px 6px;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px">${esc(i.colDomain)}</div>` : ''}
      ${cols.ip ? `<div style="width:100px;flex-shrink:0;padding:5px 6px;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px">${esc(i.colSourceIP)}</div>` : ''}
      ${cols.date ? `<div style="width:75px;flex-shrink:0;padding:5px 6px;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;text-align:right">${esc(i.colDate)}</div>` : ''}
      ${cols.status ? `<div style="width:60px;flex-shrink:0;padding:5px 6px;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;text-align:right">${esc(i.colStatus)}</div>` : ''}
    </div>
    ${filtered.map((a, idx) => {
      const isLast = idx === filtered.length - 1;
      const borderBottom = isLast ? '' : 'border-bottom:1px solid #e2e8f0;';
      return `<div style="display:flex;${borderBottom}">
      ${cols.severity ? `<div style="width:70px;min-width:70px;display:flex;align-items:center;justify-content:center;background:${sevColorMap[a.severity] || '#e2e8f0'};color:#0f172a;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;border-right:1px solid #e2e8f0">${esc(badgeLabelMap[a.severity] || a.severity)}</div>` : ''}
      <div style="flex:2;min-width:0;padding:6px 6px;">
        <div style="font-size:10px;font-weight:700;color:#0f172a;line-height:1.4">${esc(a.summary || a.description)}</div>
        ${cols.description ? `<div style="font-size:10px;color:#64748b;line-height:1.5;margin-top:2px">${esc(a.description)}</div>` : ''}
      </div>
      ${cols.domain ? `<div style="flex:1;min-width:0;padding:6px 6px;font-size:10px;color:#475569;word-break:break-word">${esc(a.domain)}</div>` : ''}
      ${cols.ip ? `<div style="width:100px;flex-shrink:0;padding:6px 6px;font-family:'Courier New',monospace;font-size:10px;color:#64748b">${esc(a.sourceIP)}</div>` : ''}
      ${cols.date ? `<div style="width:75px;flex-shrink:0;padding:6px 6px;font-size:10px;color:#94a3b8;text-align:right">${fmtDate(a.date)}</div>` : ''}
      ${cols.status ? `<div style="width:60px;flex-shrink:0;padding:6px 6px;text-align:right">${statusBadge(a.status, i)}</div>` : ''}
    </div>`;
    }).join('\n    ')}
  </div>
</div>`;
}

function renderBlockedIPs(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.blockedIPs.visible) return '';
  if (data.blockedIPs.length === 0) {
    return `<div class="sec" data-pdf-section="blockedIPs">
  <div class="sec-head">
    <span class="sec-title">${esc(i.blockedTitle)}</span>
    <span class="sec-count">0 total</span>
  </div>
  <div style="padding:24px;border:1px solid #e2e8f0;text-align:center;color:#94a3b8;font-size:10px">${esc(i.blockedEmpty)}</div>
</div>`;
  }
  const total = data.blockedIPs.length;
  const activeCount = data.blockedIPs.filter(ip => ip.status === 'active').length;
  const expiredCount = total - activeCount;

  const statStrip = cfg.blockedIPs.showStatStrip ? `<div class="stat-strip nopb">
    <div class="stat-cell"><div class="stat-num">${total}</div><div class="stat-lbl">${esc(i.blockedTotal)}</div></div>
    <div class="stat-cell"><div class="stat-num" style="color:#15803d">${activeCount}</div><div class="stat-lbl">${esc(i.blockedActive)}</div></div>
    <div class="stat-cell"><div class="stat-num" style="color:#94a3b8">${expiredCount}</div><div class="stat-lbl">${esc(i.blockedExpired)}</div></div>
  </div>` : '';

  return `<div class="sec" data-pdf-section="blockedIPs" style="page-break-before:always;">
  <div class="sec-head">
    <span class="sec-title">${esc(i.blockedTitle)}</span>
    <span class="sec-count">${total} total · ${activeCount} ${i.blockedActive.toLowerCase()} · ${expiredCount} ${i.blockedExpired.toLowerCase()}</span>
  </div>
  ${statStrip}
  <div style="border:1px solid #e2e8f0;border-radius:6px;overflow:hidden;">
    <div style="display:flex;background:#f8fafc;padding:5px 6px;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #e2e8f0;">
      <div style="flex:1;text-align:center;">${esc(i.colState)}</div>
      <div style="flex:1;text-align:center;">${esc(i.colIP)}</div>
      <div style="flex:1;text-align:center;">${esc(i.colDuration)}</div>
      <div style="flex:1;text-align:center;">${esc(i.colBlocked)}</div>
      <div style="flex:1;text-align:center;">${esc(i.colExpires)}</div>
      <div style="flex:1;text-align:center;">${esc(i.colSite)}</div>
    </div>
    ${data.blockedIPs.map(ip => {
      const isActive = ip.status === 'active';
      const statusBg = isActive ? 'background:#f0fdf4' : 'background:#f8fafc';
      const statusColor = isActive ? 'color:#15803d' : 'color:#94a3b8';
      const statusLabel = isActive ? i.statusActive : i.statusExpired;
      const durHtml = ip.duration === 'permanent'
        ? `<span style="color:#dc2626;font-weight:700;font-size:10px;text-transform:uppercase">${esc(i.permanent)}</span>`
        : `<span style="color:#64748b;font-size:10px">${esc(ip.duration)}</span>`;
      return `<div style="display:flex;border-bottom:1px solid #e2e8f0;">
        <div style="flex:1;display:flex;align-items:center;justify-content:center;${statusBg};${statusColor};font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:6px 4px;">
          ${statusLabel}
        </div>
        <div style="flex:5;min-width:0;">
          <div style="display:flex;align-items:center;padding:6px 6px;gap:4px;">
            <div style="flex:1;font-family:monospace;font-size:10px;font-weight:600;color:#1e293b;text-align:center;">${esc(ip.ip)}</div>
            <div style="flex:1;font-size:10px;text-align:center;">${durHtml}</div>
            <div style="flex:1;font-size:10px;color:#64748b;text-align:center;">${fmtDate(ip.blockedAt)}</div>
            <div style="flex:1;font-size:10px;color:#64748b;text-align:center;">${ip.expiresAt ? fmtDate(ip.expiresAt) : '—'}</div>
            <div style="flex:1;font-size:10px;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;">${esc(ip.site)}</div>
          </div>
          <div style="padding:0 6px 6px;font-size:10px;color:#475569;line-height:1.4;">
            ${esc(ip.reason)}
          </div>
        </div>
      </div>`;
    }).join('\n    ')}
  </div>
</div>`;
}

function renderMitigations(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.mitigations.visible) return '';
  if (data.mitigations.length === 0) {
    return `<div class="sec nopb" data-pdf-section="mitigations">
  <div class="sec-head">
    <span class="sec-title">${esc(i.mitigationsTitle)}</span>
    <span class="sec-count">0 ${i.colAction.toLowerCase()}</span>
  </div>
  <div style="padding:24px;border:1px solid #e2e8f0;text-align:center;color:#94a3b8;font-size:10px">${esc(i.mitigationsEmpty)}</div>
</div>`;
  }
  const cols = cfg.mitigations.columns;
  const total = data.mitigations.length;
  // Conteos reales por acción.
  const blockCount = data.mitigations.filter(m => m.action === 'block').length;
  const rateLimitCount = data.mitigations.filter(m => m.action === 'rate_limit').length;

  const statStrip = cfg.mitigations.showStatStrip ? `<div class="stat-strip nopb">
    <div class="stat-cell"><div class="stat-num">${total}</div><div class="stat-lbl">${esc(i.totalMitigations)}</div></div>
    <div class="stat-cell"><div class="stat-num" style="color:#15803d">${blockCount}</div><div class="stat-lbl">${esc(i.actionBlock)}</div></div>
    <div class="stat-cell"><div class="stat-num" style="color:#b45309">${rateLimitCount}</div><div class="stat-lbl">${esc(i.actionRateLimit)}</div></div>
  </div>` : '';

  return `<div class="sec nopb" data-pdf-section="mitigations">
  <div class="sec-head">
    <span class="sec-title">${esc(i.mitigationsTitle)}</span>
    <span class="sec-count">${i.mitigationsCount.replace('{count}', String(total))}</span>
  </div>
  ${statStrip}
  <div class="t-wrap"><table class="t">
    <thead><tr>
      ${cols.ip ? `<th>${esc(i.colIP)}</th>` : ''}
      ${cols.action ? `<th>${esc(i.colAction)}</th>` : ''}
      ${cols.reason ? `<th>${esc(i.colReason)}</th>` : ''}
      ${cols.site ? `<th>${esc(i.colSite)}</th>` : ''}
      ${cols.date ? `<th>${esc(i.colDate)}</th>` : ''}
    </tr></thead>
    <tbody>
      ${data.mitigations.map(m => `<tr>
        ${cols.ip ? `<td class="td-mono">${esc(m.ip)}</td>` : ''}
        ${cols.action ? `<td>${actionBadge(m.action, i)}</td>` : ''}
        ${cols.reason ? `<td class="td-muted">${esc(m.reason)}</td>` : ''}
        ${cols.site ? `<td class="td-muted">${esc(m.site)}</td>` : ''}
        ${cols.date ? `<td class="td-muted td-nowrap">${fmtDate(m.date)}</td>` : ''}
      </tr>`).join('\n      ')}
    </tbody>
  </table></div>
</div>`;
}

function renderFooter(cfg: ReportTemplateConfig, _data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.footer.visible) return '';
  const now = new Date();
  const dateStr = now.toLocaleDateString(i.dateLocale, { day: 'numeric', month: 'long', year: 'numeric' });
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const nextDateStr = nextMonth.toLocaleDateString(i.dateLocale, { day: 'numeric', month: 'long', year: 'numeric' });

  const lines = cfg.footer.lines
    .map(l => esc(l).replace('{date}', dateStr).replace('{nextReportDate}', nextDateStr))
    .join('<br>');

  const siemwpFooter = cfg.cover.whiteLabel === false
    ? `<div class="footer-siemwp">
      <img src="${SIEMWP_LOGO_DATA_URI}" alt="SIEM WordPress" />
      <span>${esc(i.protectedBy)}</span>
    </div>`
    : '';

  return `<div data-pdf-section="footer">
  <div class="report-footer">
    <div>
      <div class="rf-brand">${esc(cfg.footer.brandName)}</div>
      <div class="rf-meta">${lines}</div>
    </div>
    <div class="rf-disc">${esc(cfg.footer.disclaimer)}</div>
  </div>
  ${siemwpFooter}
</div>`;
}

// ─── New Section Renderers ────────────────────────────────────────

function renderSeverityChart(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.severityChart?.visible) return '';
  
  const sevCounts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  data.alerts.forEach(a => { if (sevCounts[a.severity] !== undefined) sevCounts[a.severity]++; });
  const total = Object.values(sevCounts).reduce((s, v) => s + v, 0);
  if (total === 0) return '';

  const sevColors: Record<string, string> = { critical: '#dc2626', high: '#f97316', medium: '#eab308', low: '#3b82f6', info: '#94a3b8' };
  const sevLabels: Record<string, string> = {
    critical: i.sevCritical, high: i.sevHigh, medium: i.sevMedium, low: i.sevLow, info: i.sevInfo
  };

  const cx = 80, cy = 80, r = 60, r2 = 40;
  let angle = -90;
  const arcs = Object.entries(sevCounts).filter(([, v]) => v > 0).map(([sev, count]) => {
    const pct = count / total;
    const sweep = pct * 360;
    const startAngle = angle;
    angle += sweep;
    const endAngle = angle;
    const largeArc = sweep > 180 ? 1 : 0;
    const rad = (a: number) => (a * Math.PI) / 180;
    const x1 = cx + r * Math.cos(rad(startAngle));
    const y1 = cy + r * Math.sin(rad(startAngle));
    const x2 = cx + r * Math.cos(rad(endAngle));
    const y2 = cy + r * Math.sin(rad(endAngle));
    const ix1 = cx + r2 * Math.cos(rad(endAngle));
    const iy1 = cy + r2 * Math.sin(rad(endAngle));
    const ix2 = cx + r2 * Math.cos(rad(startAngle));
    const iy2 = cy + r2 * Math.sin(rad(startAngle));
    return `<path d="M${x1},${y1} A${r},${r} 0 ${largeArc} 1 ${x2},${y2} L${ix1},${iy1} A${r2},${r2} 0 ${largeArc} 0 ${ix2},${iy2} Z" fill="${sevColors[sev]}"/>`;
  }).join('');

  const legend = Object.entries(sevCounts).map(([sev, count]) => {
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    return `<div style="display:flex;align-items:center;gap:8px;padding:4px 0">
      <div style="width:10px;height:10px;border-radius:2px;background:${sevColors[sev]};flex-shrink:0"></div>
      <span style="font-size:10px;color:#334155;flex:1">${sevLabels[sev]}</span>
      <span style="font-size:11px;font-weight:700;color:#0f172a;min-width:24px;text-align:right">${count}</span>
      <span style="font-size:9px;color:#94a3b8;min-width:30px;text-align:right">${pct}%</span>
    </div>`;
  }).join('');

  return `<div class="sec nopb" data-pdf-section="severityChart">
  <div class="sec-head">
    <span class="sec-title">${esc(i.sevChartTitle)}</span>
    <span class="sec-count">${i.sevChartTotal.replace('{count}', String(total))}</span>
  </div>
  <div style="display:flex;align-items:center;gap:32px;border:1px solid #e2e8f0;padding:24px">
    <div style="flex-shrink:0">
      <svg width="160" height="160" viewBox="0 0 160 160">
        ${arcs}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="28" font-weight="700" fill="#0f172a">${total}</text>
        <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="9" fill="#94a3b8">${i.sevChartCenter}</text>
      </svg>
    </div>
    <div style="flex:1">${legend}</div>
  </div>
</div>`;
}

function renderConclusion(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.conclusion?.visible) return '';
  const text = (cfg.conclusion.text || '')
    .replace(/\{numero_alertas\}/g, String(data.stats.totalAttacks))
    .replace(/\{ips_bloqueadas\}/g, String(data.stats.blockedIPs))
    .replace(/\{ataques_bloqueados\}/g, String(data.stats.blockedAttacks)).replace(/\{alertas_resueltas\}/g, String(data.stats.resolvedAlerts ?? data.alerts.filter(a => a.status === 'resolved').length))
    .replace(/\{sitios_monitorizados\}/g, String(data.sites.length));

  return `<div class="sec nopb" data-pdf-section="conclusion">
  <div class="sec-head">
    <span class="sec-title">${esc(i.conclusionTitle)}</span>
  </div>
  <div style="border:1px solid #e2e8f0;padding:20px 24px;display:flex;gap:16px;align-items:flex-start">
    <div style="width:32px;height:32px;border-radius:50%;background:#f0fdf4;display:flex;align-items:center;justify-content:center;flex-shrink:0">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#15803d" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
    </div>
    <p style="font-size:11px;color:#334155;line-height:1.7;margin:0">${esc(text)}</p>
  </div>
</div>`;
}

function renderUptime(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.uptime?.visible) return '';
  const days = data.uptimeDaily || [];
  if (days.length === 0) return '';

  const upDays = days.filter(d => d.up).length;
  const downDays = days.length - upDays;
  const pct = Math.round((upDays / days.length) * 1000) / 10;
  const status = downDays === 0
    ? i.noIncidents
    : i.daysDown.replace('{count}', String(downDays)).replace('{s}', downDays > 1 ? 's' : '');
  const statusColor = downDays === 0 ? '#15803d' : '#b91c1c';

  const grid = days.map(d => {
    const color = d.up ? '#22c55e' : '#ef4444';
    const dayNum = new Date(d.date).getDate();
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:3px">
      <div style="width:16px;height:16px;border-radius:3px;background:${color}" title="${esc(String(d.date))}: ${d.up ? i.online : i.downtime}"></div>
      <span style="font-size:7px;color:#94a3b8">${dayNum}</span>
    </div>`;
  }).join('');

  return `<div class="sec nopb" data-pdf-section="uptime">
  <div class="sec-head">
    <span class="sec-title">${esc(i.uptimeTitle)}</span>
    <span class="sec-count">${esc(data.period.label)}</span>
  </div>
  <div class="stat-strip nopb" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px">
    <div class="stat-cell"><div class="stat-num" style="color:#15803d">${pct}%</div><div class="stat-lbl">${esc(i.availability)}</div></div>
    <div class="stat-cell"><div class="stat-num">${data.sites.length}</div><div class="stat-lbl">${esc(i.sitesMonitored)}</div></div>
    <div class="stat-cell"><div class="stat-num" style="color:${statusColor}">${downDays === 0 ? '✓' : downDays}</div><div class="stat-lbl">${esc(status)}</div></div>
  </div>
  <div style="border:1px solid #e2e8f0;padding:16px 20px">
    <div style="font-size:9px;text-transform:uppercase;letter-spacing:1px;color:#94a3b8;margin-bottom:12px">${esc(i.dailyStatus)}</div>
    <div style="display:flex;gap:4px;flex-wrap:wrap">${grid}</div>
    <div style="display:flex;gap:16px;margin-top:12px">
      <div style="display:flex;align-items:center;gap:4px"><div style="width:10px;height:10px;border-radius:2px;background:#22c55e"></div><span style="font-size:9px;color:#64748b">${esc(i.online)}</span></div>
      <div style="display:flex;align-items:center;gap:4px"><div style="width:10px;height:10px;border-radius:2px;background:#ef4444"></div><span style="font-size:9px;color:#64748b">${esc(i.downtime)}</span></div>
    </div>
  </div>
</div>`;
}

function renderTimeline(cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings): string {
  if (!cfg.timeline?.visible) return '';
  const allEvents = data.timelineEvents || [];
  const events = cfg.timeline.maxItems > 0 ? allEvents.slice(0, cfg.timeline.maxItems) : allEvents;
  if (events.length === 0) return '';

  const sevColors: Record<string, string> = { critical: '#dc2626', high: '#f97316', medium: '#eab308', low: '#3b82f6', info: '#94a3b8' };

  const items = events.map((evt, idx) => {
    const color = sevColors[evt.severity || 'info'] || '#94a3b8';
    const isLast = idx === events.length - 1;
    const dateStr = fmtDate(evt.date);
    return `<div style="display:flex;gap:16px;min-height:48px">
      <div style="display:flex;flex-direction:column;align-items:center;width:20px;flex-shrink:0">
        <div style="width:12px;height:12px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 0 2px ${color}30;flex-shrink:0;margin-top:2px"></div>
        ${!isLast ? '<div style="flex:1;width:2px;background:#e2e8f0;margin:4px 0"></div>' : ''}
      </div>
      <div style="flex:1;padding-bottom:${isLast ? '0' : '16'}px">
        <div style="font-size:9px;color:#94a3b8;margin-bottom:2px">${dateStr}</div>
        <div style="font-size:11px;font-weight:600;color:#0f172a;margin-bottom:2px">${esc(evt.title)}</div>
        <div style="font-size:10px;color:#64748b;line-height:1.5">${esc(evt.description)}</div>
      </div>
    </div>`;
  }).join('');

  return `<div class="sec nopb" data-pdf-section="timeline">
  <div class="sec-head">
    <span class="sec-title">${esc(i.timelineTitle)}</span>
    <span class="sec-count">${i.timelineCount.replace('{count}', String(events.length))}</span>
  </div>
  <div style="border:1px solid #e2e8f0;padding:20px 24px">
    ${items}
  </div>
</div>`;
}

// ─── Section dispatch map ────────────────────────────────────────

type SectionRenderer = (cfg: ReportTemplateConfig, data: ReportData, i: ReportI18nStrings) => string;

const SECTION_RENDERERS: Record<string, SectionRenderer> = {
  kpis: renderKpis,
  dailyActivity: renderDailyActivity,
  threatTypes: renderThreatTypes,
  updates: renderUpdates,
  alerts: renderAlerts,
  blockedIPs: renderBlockedIPs,
  mitigations: renderMitigations,
  severityChart: renderSeverityChart,
  conclusion: renderConclusion,
  uptime: renderUptime,
  timeline: renderTimeline,
};

// ─── Single Section Renderer (for mini previews) ─────────────────

export function renderSectionHTML(sectionId: string, config: ReportTemplateConfig, data: ReportData, lang: string = 'es'): string {
  const i = getReportStrings(lang);
  let sectionHtml = '';

  if (sectionId === 'part2Divider') {
    sectionHtml = renderPart2Divider(config);
  } else {
    const renderer = SECTION_RENDERERS[sectionId];
    if (renderer) {
      const cfgCopy = JSON.parse(JSON.stringify(config));
      if (sectionId in cfgCopy && typeof cfgCopy[sectionId] === 'object') {
        cfgCopy[sectionId].visible = true;
      }
      sectionHtml = renderer(cfgCopy, data, i);
    }
  }

  if (!sectionHtml) return '';

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8">
<style>${REPORT_CSS}
body { padding: 8px 12px; background: #fff; margin: 0; overflow: hidden; }
.sec { margin-bottom: 0 !important; }
.sec-head { margin-bottom: 12px !important; }
.part-divider { padding: 16px 0 !important; }
</style>
</head>
<body>
<div class="page" style="padding:0">
${sectionHtml}
</div>
</body>
</html>`;
}

// ─── Main Renderer ───────────────────────────────────────────────

export function renderReportHTML(config: ReportTemplateConfig, data: ReportData, lang: string = 'es'): string {
  const i = getReportStrings(lang);
  const coverHtml = renderCover(config, data, i);

  const part1Html = config.sectionOrder.part1
    .map(id => SECTION_RENDERERS[id]?.(config, data, i) || '')
    .filter(Boolean)
    .join('\n\n');

  const part2Html = config.sectionOrder.part2
    .map(id => {
      if (id === 'part2Divider') return renderPart2Divider(config);
      return SECTION_RENDERERS[id]?.(config, data, i) || '';
    })
    .filter(Boolean)
    .join('\n\n');

  const footerHtml = renderFooter(config, data, i);

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(i.htmlTitle)}</title>
<style>${REPORT_CSS}</style>
</head>
<body>

${coverHtml}

<div class="page pb">
${part1Html}
</div>

<div class="page">
${part2Html}
</div>

<div class="page-last" style="padding:0 56px 40px 56px;">
<div class="page-last-content"></div>
${footerHtml}
</div>

</body>
</html>`;
}
