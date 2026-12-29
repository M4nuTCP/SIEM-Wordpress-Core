// ─── Informe de seguridad → PDF nativo (pdfmake) ────────────────────────────
//
// El PDF se DIBUJA a partir de los mismos datos que `renderReportHTML`
// (render-report/index.ts), sin pasar por HTML ni por un navegador. El diseño
// replica el del HTML (mismas secciones, orden, textos y colores; medidas px→pt
// ×0.75) pero no es idéntico al píxel: si cambias una sección en el renderer
// HTML, cámbiala también aquí.
//
// El límite de CPU de las Edge Functions (2 s por petición) no da para
// maquetar un informe grande de una vez, así que el informe se TROCEA en
// segmentos (`planReportPdf`): cada segmento se maqueta en una invocación
// aparte (render-report-pdf) y render-report une los PDFs y numera páginas.
// Cada segmento empieza en página nueva.
//
// Módulo PURO, sin imports: lo usan Deno (Edge Functions) y Vite (panel, para
// la vista previa con datos de ejemplo). Devuelve docDefinitions de pdfmake;
// quien lo usa pone pdfmake (`npm:pdfmake` o `pdfmake/build/pdfmake`).
//
// Fuente: Helvetica estándar de PDF (sin TTF embebido: rápido y ligero). Sólo
// cubre WinAnsi (latín occidental): `pdfText` transforma lo demás.

/* eslint-disable @typescript-eslint/no-explicit-any */

export const REPORT_PDF_FONTS = {
  Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' },
  Courier: { normal: 'Courier', bold: 'Courier-Bold', italics: 'Courier-Oblique', bolditalics: 'Courier-BoldOblique' },
};

// ─── Tipos (estructurales: mismos campos que ReportTemplateConfig/ReportData) ─

export type PdfRowsId = 'alerts' | 'blockedIPs' | 'mitigations' | 'updates';

export type PdfItem =
  | { kind: 'cover' }
  | { kind: 'section'; id: string; breakBefore?: boolean; topPad?: boolean }
  | { kind: 'rows'; id: PdfRowsId; from: number; to: number; first: boolean; last: boolean; breakBefore?: boolean; topPad?: boolean }
  | { kind: 'footer' };

export interface PdfSegment { items: PdfItem[] }

/** Totales calculados sobre el informe completo (los segmentos sólo reciben su trozo de filas). */
export interface PdfMeta {
  alertsRows: number;
  exactAlertsForFilter: number;
  blocked: { total: number; active: number; expired: number };
  mitigations: { total: number; block: number; rateLimit: number };
  updatesRows: number;
}

export interface PdfImage { kind: 'image' | 'svg'; data: string }
export interface PdfAssets { logo?: PdfImage | null; bg?: PdfImage | null; siemwpLogo?: string | null }

// ─── Medidas ────────────────────────────────────────────────────────────────

const PAGE_W = 595.28;
const PAGE_H = 841.89;
// @page 16mm + padding lateral de .page (56px) → mismo ancho útil que el HTML.
const MARGIN_X = 87;
const MARGIN_TOP = 45.35;
const MARGIN_BOTTOM = 56.7;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const COVER_PAD_X = 42;
const COVER_PAD_Y = 39;

const C = {
  ink: '#0f172a', slate700: '#334155', slate600: '#475569', slate500: '#64748b', slate400: '#94a3b8',
  slate300: '#cbd5e1', line: '#e2e8f0', bgSoft: '#f8fafc', green: '#15803d', amber: '#b45309', red: '#b91c1c',
  blue: '#1d4ed8',
};
const SEV_FILL: Record<string, string> = { critical: '#fca5a5', high: '#fdba74', medium: '#fde68a', low: '#bfdbfe', info: '#e2e8f0' };
const SEV_COLOR: Record<string, string> = { critical: '#dc2626', high: '#f97316', medium: '#eab308', low: '#3b82f6', info: '#94a3b8' };

// ─── Texto ──────────────────────────────────────────────────────────────────

// Puntos de código que codifica WinAnsi (cp1252) además de 0x20-0x7E y 0xA0-0xFF.
const CP1252_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d,
  0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);
const CHAR_REPLACEMENTS: Record<string, string> = {
  '→': '->', '←': '<-', '⇒': '=>', '✓': 'OK', '✔': 'OK', '✗': 'x', '✘': 'x', '≥': '>=', '≤': '<=', '≠': '!=',
  ' ': ' ', '​': '', ' ': ' ', '−': '-', '‑': '-', '‐': '-',
};

/** Texto apto para Helvetica estándar (WinAnsi): reemplaza o translitera lo que no cabe. */
export function pdfText(value: unknown): string {
  const text = String(value ?? '');
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (ch === '\n') { out += ch; continue; }
    if (ch === '\t' || ch === '\r') { out += ' '; continue; }
    if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || CP1252_EXTRA.has(cp)) { out += ch; continue; }
    if (CHAR_REPLACEMENTS[ch] !== undefined) { out += CHAR_REPLACEMENTS[ch]; continue; }
    if (cp < 0x20) continue;
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    out += /^[\x20-\x7e]+$/.test(base) ? base : '?';
  }
  return out;
}

// Upper bound of the advance width (in em) of a character in Helvetica.
function charWidth(ch: string, bold: boolean): number {
  if (/[ijl|'.,:;!/\\I[\]ft ()`r-]/.test(ch)) return bold ? 0.39 : 0.334;
  if (/[mMW%@\u2014\u2026\u2122\u0152\u0153\u00c6\u00bc-\u00be\u2030]/.test(ch)) return 1.02;
  if (/[A-Zw&+<=>~\u00c0-\u00de]/.test(ch)) return 0.79;
  return bold ? 0.612 : 0.557;
}

type TextStyle = { bold?: boolean; font?: string; characterSpacing?: number };

function textWidth(text: string, fontSize: number, style: TextStyle): number {
  let w = 0;
  for (const ch of text) w += (style.font === 'Courier' ? 0.6 : charWidth(ch, !!style.bold)) * fontSize + (style.characterSpacing || 0);
  return w;
}

/**
 * Cuts a text after about `maxLines` lines. Table rows are not split between
 * pages and pdfmake loses a row taller than one page.
 */
function clipLines(value: unknown, width: number, fontSize: number, maxLines: number, style: TextStyle = {}): string {
  const text = pdfText(value);
  let used = 0;
  let i = 0;
  for (const ch of text) {
    used = ch === '\n' ? (Math.floor(used / width) + 1) * width : used + textWidth(ch, fontSize, style);
    if (used > maxLines * width) return `${text.slice(0, i).trimEnd()}...`;
    i += ch.length;
  }
  return text;
}

/**
 * `pdfText` for a cell `width` points wide: splits the words that do not fit in
 * one line (URLs, long tokens). pdfmake never splits a word, so a longer one
 * would widen the '*' column and push the table off the page.
 */
export function pdfCellText(value: unknown, width: number, fontSize: number, style: TextStyle = {}): string {
  return pdfText(value).replace(/\S+/g, (word) => {
    let out = '';
    let used = 0;
    for (const ch of word) {
      const w = textWidth(ch, fontSize, style);
      if (used > 0 && used + w > width) { out += '\n'; used = 0; }
      out += ch;
      used += w;
    }
    return out;
  });
}

/** Text node that always fits in `width`, with about `maxLines` lines at most. */
function cellText(value: unknown, width: number, node: TextStyle & { fontSize: number; [key: string]: unknown }, maxLines = 24) {
  return { ...node, text: pdfCellText(clipLines(value, width, node.fontSize, maxLines, node), width, node.fontSize, node) };
}

/**
 * Width of the '*' column of a table as wide as the page content. The caller
 * sets it as a number: the spanned title row can make a '*' column grow.
 */
function starWidth(widths: (number | string)[], padX: number): number {
  const fixed = widths.reduce<number>((sum, w) => sum + (typeof w === 'number' ? w : 0), 0);
  return CONTENT_W - fixed - widths.length * padX * 2 - 1.5;
}

function fmtDate(iso: string, short = false): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return pdfText(iso);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    if (short) return `${dd}/${mm}`;
    return `${dd}/${mm} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch { return pdfText(iso); }
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
function hexToRgb(hex: string): [number, number, number] | null {
  if (!HEX.test(hex)) return null;
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
/** Color sólido equivalente a `fg` con opacidad `alpha` sobre `bg` (rgba() del HTML). */
function blend(fg: string, alpha: number, bg: string): string {
  const f = hexToRgb(fg) ?? [255, 255, 255];
  const b = hexToRgb(bg) ?? [15, 23, 42];
  const mix = f.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)));
  return '#' + mix.map((v) => v.toString(16).padStart(2, '0')).join('');
}
function safeHex(value: unknown, fallback: string): string {
  const text = String(value ?? '').trim();
  return HEX.test(text) ? text : fallback;
}

// ─── Preparación y troceo ───────────────────────────────────────────────────

const ROW_SECTIONS: PdfRowsId[] = ['alerts', 'blockedIPs', 'mitigations', 'updates'];
const ALWAYS_BREAK_BEFORE = new Set(['part2Divider', 'blockedIPs']);

/** Filtra las alertas por severidad (como el HTML) y calcula los totales del informe completo. */
export function prepareReportPdf(config: any, data: any): { data: any; meta: PdfMeta } {
  const severityFilter: string[] = Array.isArray(config?.alerts?.severityFilter) ? config.alerts.severityFilter : [];
  const alerts = (data.alerts || []).filter((a: any) => severityFilter.includes(a.severity));
  const exact = data.severityCounts || null;
  const exactAlertsForFilter = exact
    ? severityFilter.reduce((s: number, sev: string) => s + (Number(exact[sev]) || 0), 0)
    : alerts.length;
  const blockedIPs = data.blockedIPs || [];
  const active = blockedIPs.filter((ip: any) => ip.status === 'active').length;
  const mitigations = data.mitigations || [];
  // Los segmentos no reciben todas las filas: lo que el HTML calcula a partir
  // de `data.alerts` se fija aquí sobre el informe completo.
  const allAlerts = data.alerts || [];
  const severityCounts = data.severityCounts || allAlerts.reduce((acc: Record<string, number>, a: any) => {
    acc[a.severity] = (acc[a.severity] || 0) + 1; return acc;
  }, {});
  const stats = {
    ...(data.stats || {}),
    resolvedAlerts: data.stats?.resolvedAlerts ?? allAlerts.filter((a: any) => a.status === 'resolved').length,
  };
  return {
    data: { ...data, stats, severityCounts, alerts, blockedIPs, mitigations, updates: data.updates || [] },
    meta: {
      alertsRows: alerts.length,
      exactAlertsForFilter,
      blocked: { total: blockedIPs.length, active, expired: blockedIPs.length - active },
      mitigations: {
        total: mitigations.length,
        block: mitigations.filter((m: any) => m.action === 'block').length,
        rateLimit: mitigations.filter((m: any) => m.action === 'rate_limit').length,
      },
      updatesRows: (data.updates || []).length,
    },
  };
}

// Coste estimado en ms de CPU en el edge runtime (400 filas de alertas ≈ 0,9 s;
// 1000 filas de IPs ≈ 0,8 s). Presupuesto con margen para el arranque en frío;
// si aun así un segmento se pasa, quien orquesta lo parte en dos (`splitSegment`).
const SEGMENT_BUDGET = 550;
const COST_BASE = 60;
const COST_SECTION = 25;
const ROW_COST: Record<PdfRowsId, number> = { alerts: 2.6, blockedIPs: 1.4, mitigations: 1.1, updates: 1.6 };

function sectionCost(id: string, data: any): number {
  if (id === 'timeline') return 10 + 3 * (data.timelineEvents?.length || 0);
  if (id === 'threatTypes') return 10 + 3 * (data.threatTypes?.length || 0);
  return COST_SECTION;
}

/** Divide el informe en segmentos de coste acotado, en el orden del documento. */
export function planReportPdf(config: any, data: any, opts: { budget?: number } = {}): PdfSegment[] {
  const budget = opts.budget ?? SEGMENT_BUDGET;
  const segments: PdfSegment[] = [{ items: [{ kind: 'cover' }] }];
  let current: PdfSegment = { items: [] };
  let cost = COST_BASE;
  const flush = () => { if (current.items.length) segments.push(current); current = { items: [] }; cost = COST_BASE; };

  const part1: string[] = config?.sectionOrder?.part1 || [];
  const part2: string[] = config?.sectionOrder?.part2 || [];
  const sequence = [...part1.map((id) => ({ id })), ...part2.map((id) => ({ id }))];

  sequence.forEach(({ id }, idx) => {
    const topPad = idx === 0;
    const breakBefore = ALWAYS_BREAK_BEFORE.has(id);
    if (breakBefore && current.items.length) flush();
    const rowsId = ROW_SECTIONS.includes(id as PdfRowsId) ? (id as PdfRowsId) : null;
    const rows = rowsId ? (data[rowsId] || []).length : 0;
    if (!rowsId || rows === 0) {
      const c = sectionCost(id, data);
      if (cost + c > budget && current.items.length) flush();
      current.items.push({ kind: 'section', id, breakBefore, topPad });
      cost += c;
      return;
    }
    let from = 0;
    while (from < rows) {
      const room = Math.max(1, Math.floor((budget - cost - COST_SECTION) / ROW_COST[rowsId]));
      if (room < 25 && current.items.length) { flush(); continue; }
      const to = Math.min(rows, from + room);
      current.items.push({ kind: 'rows', id: rowsId, from, to, first: from === 0, last: to === rows, breakBefore: from === 0 && breakBefore, topPad: from === 0 && topPad });
      cost += COST_SECTION + (to - from) * ROW_COST[rowsId];
      from = to;
      if (from < rows) flush();
    }
  });
  if (cost + COST_SECTION > budget && current.items.length) flush();
  current.items.push({ kind: 'footer' });
  flush();
  return segments;
}

/** Parte un segmento en dos (por la mitad de su tramo de filas o de sus elementos). Null si no se puede. */
export function splitSegment(segment: PdfSegment): [PdfSegment, PdfSegment] | null {
  const rowsIdx = segment.items.findIndex((it) => it.kind === 'rows' && it.to - it.from >= 20);
  if (rowsIdx >= 0) {
    const it = segment.items[rowsIdx] as Extract<PdfItem, { kind: 'rows' }>;
    const mid = it.from + Math.floor((it.to - it.from) / 2);
    const a: PdfItem = { ...it, to: mid, last: false };
    const b: PdfItem = { ...it, from: mid, first: false, breakBefore: false, topPad: false };
    return [
      { items: [...segment.items.slice(0, rowsIdx), a] },
      { items: [b, ...segment.items.slice(rowsIdx + 1)] },
    ];
  }
  if (segment.items.length >= 2) {
    const mid = Math.ceil(segment.items.length / 2);
    return [{ items: segment.items.slice(0, mid) }, { items: segment.items.slice(mid) }];
  }
  return null;
}

/** Datos mínimos para un segmento: sólo su tramo de filas (índices rebasados a 0). */
export function segmentPayload(data: any, segment: PdfSegment): { data: any; segment: PdfSegment } {
  const out: any = { ...data };
  for (const id of ROW_SECTIONS) out[id] = [];
  const items = segment.items.map((it) => {
    if (it.kind !== 'rows') return it;
    out[it.id] = (data[it.id] || []).slice(it.from, it.to);
    return { ...it, from: 0, to: it.to - it.from };
  });
  // Lo que ningún elemento del segmento usa no viaja.
  const used = new Set(items.map((it: any) => it.id).filter(Boolean));
  if (!used.has('timeline')) out.timelineEvents = [];
  if (!used.has('uptime')) out.uptimeDaily = [];
  if (!used.has('dailyActivity')) out.dailyActivity = [];
  if (!used.has('threatTypes')) out.threatTypes = [];
  return { data: out, segment: { items } };
}

/** Copia del config sin las imágenes de portada (viajan aparte, sólo al segmento de portada). */
export function stripCoverImages(config: any): any {
  return { ...config, cover: { ...(config?.cover || {}), logo: null, bgImage: null } };
}

// ─── Piezas comunes ─────────────────────────────────────────────────────────

const noLines = { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 };

function boxLayout(padX: number, padY: number, fill?: string) {
  return {
    hLineWidth: () => 0.75, vLineWidth: () => 0.75, hLineColor: () => C.line, vLineColor: () => C.line,
    paddingLeft: () => padX, paddingRight: () => padX, paddingTop: () => padY, paddingBottom: () => padY,
    fillColor: fill ? () => fill : undefined,
  };
}

/** Recuadro con borde #e2e8f0 (los `border:1px solid #e2e8f0` del HTML). */
function box(content: any, padX: number, padY: number, extra: any = {}) {
  return { table: { widths: ['*'], body: [[content]] }, layout: boxLayout(padX, padY), ...extra };
}

function hr(color = C.line, width = 0.75, w = CONTENT_W) {
  return { canvas: [{ type: 'line', x1: 0, y1: 0, x2: w, y2: 0, lineWidth: width, lineColor: color }] };
}

function sectionHead(title: string, right: string, sub?: string) {
  return {
    stack: [
      {
        columns: [
          { width: '*', text: [
            { text: pdfText(title).toUpperCase(), bold: true, fontSize: 8.25, characterSpacing: 1.1, color: C.ink },
            ...(sub ? [{ text: '   ' + pdfText(sub), fontSize: 6.75, color: C.slate400 }] : []),
          ] },
          { width: 'auto', text: pdfText(right).toUpperCase(), fontSize: 6.75, color: C.slate500, characterSpacing: 0.4, margin: [0, 1.5, 0, 0] },
        ],
        margin: [0, 0, 0, 6],
      },
      hr(),
    ],
    margin: [0, 0, 0, 12],
  };
}

function emptyBox(text: string) {
  return box({ text: pdfText(text), alignment: 'center', color: C.slate400, fontSize: 7.5 }, 18, 18);
}

function statStrip(cells: { value: string; label: string; color?: string }[]) {
  return {
    table: {
      widths: cells.map(() => '*'),
      body: [cells.map((c) => ({ stack: [
        { text: pdfText(c.value), fontSize: 24, bold: true, color: c.color || C.ink, alignment: 'center', lineHeight: 1 },
        { text: pdfText(c.label).toUpperCase(), fontSize: 6.4, color: C.slate400, characterSpacing: 0.6, alignment: 'center', margin: [0, 4, 0, 0] },
      ] }))],
    },
    layout: boxLayout(15, 13.5),
    unbreakable: true,
    margin: [0, 0, 0, 12],
  };
}

const SECTION_GAP = 37.5;

function headerCell(text: string, alignment: 'left' | 'center' | 'right' = 'left') {
  return { text: pdfText(text).toUpperCase(), bold: true, fontSize: 6.75, color: C.slate500, characterSpacing: 0.4, fillColor: C.bgSoft, alignment };
}

/**
 * Fila con el título de la sección dentro de la cabecera de la tabla
 * (headerRows + keepWithHeaderRows): el título nunca se queda solo al pie de
 * una página y se repite en las páginas siguientes de la tabla.
 */
function titleRow(head: any, ncols: number, padX: number, padY: number): any[] {
  return [
    { stack: [head], colSpan: ncols, border: [false, false, false, false], margin: [-padX, -padY, -padX, -padY] },
    ...Array.from({ length: ncols - 1 }, () => ({})),
  ];
}

function gridLayout(padX: number, padY: number, opts: { vLines?: boolean; titled?: boolean } = {}) {
  return {
    hLineWidth: (i: number) => (opts.titled && i === 0 ? 0 : 0.75),
    vLineWidth: (i: number, node: any) => (opts.vLines || i === 0 || i === node.table.widths.length ? 0.75 : 0),
    hLineColor: () => C.line, vLineColor: () => C.line,
    paddingLeft: () => padX, paddingRight: () => padX, paddingTop: () => padY, paddingBottom: () => padY,
  };
}

function statusBadge(status: string, i: any) {
  const m: Record<string, [string, string]> = { resolved: [C.green, i.statusResolved], acknowledged: [C.amber, i.statusReview], open: [C.red, i.statusOpen] };
  const [color, label] = m[status] || [C.slate500, status];
  return { text: pdfText(label).toUpperCase(), color, bold: true, fontSize: 6, characterSpacing: 0.2, alignment: 'right' };
}

function actionBadge(action: string, i: any) {
  const m: Record<string, [string, string]> = { block: [C.red, i.actionBlock], rate_limit: [C.amber, i.actionRateLimit], quarantine: [C.amber, i.actionQuarantine] };
  const [color, label] = m[action] || [C.slate500, action];
  return { text: pdfText(label).toUpperCase(), color, bold: true, fontSize: 6.4, characterSpacing: 0.3 };
}

// ─── Portada ────────────────────────────────────────────────────────────────

function imageNode(img: PdfImage, fit: [number, number]): any {
  return img.kind === 'svg' ? { svg: img.data, fit } : { image: img.data, fit };
}

function buildCoverDoc(cfg: any, data: any, i: any, assets: PdfAssets) {
  const cover = cfg.cover || {};
  const bgColor = safeHex(cover.bgColor, '#0f172a');
  const base = assets.bg ? '#0f172a' : bgColor;
  const white = (a: number) => blend('#ffffff', a, base);

  const logo = assets.logo
    ? { ...imageNode(assets.logo, [150, 42]), width: 'auto' }
    : { width: 120, stack: [
        { canvas: [{ type: 'rect', x: 0, y: 0, w: 120, h: 42, lineWidth: 0.75, lineColor: white(0.2), dash: { length: 3 } }] },
        { text: pdfText(i.logoPlaceholder).toUpperCase(), fontSize: 6.75, characterSpacing: 1.5, color: white(0.25), alignment: 'center', margin: [0, -26, 0, 0] },
      ] };

  const siemwpBadge = cover.whiteLabel === false && assets.siemwpLogo
    ? { width: 'auto', columns: [
        { image: assets.siemwpLogo, fit: [70, 36], width: 'auto' },
        { width: 'auto', stack: [
          { text: 'SIEM WordPress', bold: true, fontSize: 11.25, color: white(0.9) },
          { text: 'Powered by SIEM WordPress', fontSize: 7.5, color: white(0.35), margin: [0, 1.5, 0, 0] },
        ], margin: [10.5, 8, 0, 0] },
      ] }
    : { width: 'auto', text: '' };

  // Título: el HTML parte cada dos palabras cuando hay más de dos.
  const words = String(cover.reportTitle || '').split(/\s+/).filter(Boolean);
  const title = words.length > 2
    ? words.reduce((acc: string, w: string, idx: number) => acc + w + (idx % 2 === 0 && idx < words.length - 1 ? '\n' : ' '), '').trim()
    : String(cover.reportTitle || '');

  const innerW = PAGE_W - COVER_PAD_X * 2;
  const halfW = (innerW - 24) / 2;
  // Space left for the agency next to the logo (150 at most) and the badge.
  const agencyW = innerW - 150 - 15 - (siemwpBadge.columns ? 210 : 0);
  const MAX_SITES = 18;
  const sites: string[] = data.sites || [];
  const shownSites = sites.slice(0, MAX_SITES);
  const extraSites = sites.length - shownSites.length;
  const sitesStack = [
    ...shownSites.map((s) => ({ columns: [
      { width: 7, canvas: [{ type: 'ellipse', x: 1.5, y: 5.5, r1: 1.5, r2: 1.5, color: white(0.3) }] },
      { width: '*', ...cellText(s, halfW - 7, { fontSize: 9, color: white(0.65) }, 2) },
    ], margin: [0, 0, 0, 4.5] })),
    ...(extraSites > 0 ? [{ text: `+${extraSites}`, fontSize: 9, color: white(0.5) }] : []),
  ];
  const clientStyle = { fontSize: 10.5, bold: true, color: '#ffffff' };
  // Lines beyond the first of the client name and of each site.
  const extraLines = (text: string, width: number, style: { fontSize: number; bold?: boolean }, max: number) =>
    Math.min(max, Math.ceil(textWidth(pdfText(text), style.fontSize, style) / width) || 1) - 1;
  const siteExtra = shownSites.reduce((sum, site) => sum + extraLines(site, halfW - 7, { fontSize: 9 }, 2), 0);
  const clientExtra = extraLines(data.client?.name ?? '', halfW, clientStyle, 4);
  const clientHeight = 21 + Math.max(75 + clientExtra * 12, sitesStack.length * 13.5 + 20 + siteExtra * 11);
  const clientY = PAGE_H - COVER_PAD_Y - clientHeight;

  const label = (text: string) => ({ text: pdfText(text).toUpperCase(), fontSize: 6, characterSpacing: 1.5, color: white(0.3), margin: [0, 0, 0, 7.5] });

  const background = () => {
    if (assets.bg && assets.bg.kind === 'image') {
      return { image: assets.bg.data, cover: { width: PAGE_W, height: PAGE_H, align: 'center', valign: 'center' }, absolutePosition: { x: 0, y: 0 } };
    }
    return { canvas: [{ type: 'rect', x: 0, y: 0, w: PAGE_W, h: PAGE_H, color: bgColor }] };
  };

  return {
    pageSize: 'A4',
    pageMargins: [COVER_PAD_X, COVER_PAD_Y, COVER_PAD_X, COVER_PAD_Y],
    defaultStyle: { font: 'Helvetica', fontSize: 9.5, color: '#ffffff' },
    background,
    content: [
      { columns: [
        { width: '*', columns: [
          logo,
          { width: '*', stack: [
            cellText(cover.agencyName, agencyW, { bold: true, fontSize: 11.25, color: '#ffffff' }, 3),
            cellText(cover.agencySubtitle, agencyW, { fontSize: 7.5, color: white(0.35), margin: [0, 1.5, 0, 0] }),
          ], margin: [15, 12, 0, 0] },
        ] },
        siemwpBadge,
      ] },
      { absolutePosition: { x: COVER_PAD_X, y: 300 }, stack: [
        { ...cellText(String(cover.reportLabel ?? '').toUpperCase(), innerW, { fontSize: 6.75, characterSpacing: 2.25 }), color: white(0.3), margin: [0, 0, 0, 15] },
        { ...cellText(title, innerW, { fontSize: 43.5, bold: true, characterSpacing: -1.2 }), color: '#ffffff', lineHeight: 1, margin: [0, 0, 0, 24] },
        { canvas: [{ type: 'rect', x: 0, y: 0, w: 30, h: 1.5, color: white(0.25) }] },
      ] },
      { absolutePosition: { x: COVER_PAD_X, y: clientY }, stack: [
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: innerW, y2: 0, lineWidth: 0.75, lineColor: white(0.1) }], margin: [0, 0, 0, 21] },
        { columns: [
          { width: '*', stack: [
            label(i.preparedFor),
            cellText(data.client?.name, halfW, clientStyle, 3),
            { ...label(i.reportDate), margin: [0, 15, 0, 7.5] },
            { text: pdfText(data.period?.label), fontSize: 9.75, bold: true, color: white(0.8) },
          ] },
          { width: '*', stack: [label(i.monitoredSites), ...sitesStack] },
        ], columnGap: 24 },
      ] },
    ],
  };
}

// ─── Secciones ──────────────────────────────────────────────────────────────

function renderKpis(cfg: any, data: any, i: any) {
  if (!cfg.kpis?.visible) return null;
  const items = (Array.isArray(cfg.kpis.items) ? cfg.kpis.items : []).filter((it: any) => it.active);
  if (items.length === 0) return null;
  const valueMap: Record<string, { value: number; color: string }> = {
    kpi_attacks: { value: data.stats?.totalAttacks ?? 0, color: C.blue },
    kpi_blocked: { value: data.stats?.blockedAttacks ?? 0, color: C.green },
    kpi_resolved: { value: data.stats?.resolvedAlerts ?? 0, color: C.ink },
    kpi_ips: { value: data.stats?.blockedIPs ?? 0, color: C.ink },
    kpi_updates: { value: data.stats?.pluginsUpdated ?? 0, color: C.ink },
  };
  const es = i.dateLocale === 'es-ES';
  const labelFor = (item: any) => {
    if (item.id === 'kpi_blocked' && /^(Ataques bloqueados|Attacks blocked)$/.test(item.label)) return es ? 'Alertas con bloqueo' : 'Alerts with recorded blocks';
    if (item.id === 'kpi_attacks' && /^(Ataques detectados|Attacks detected)$/.test(item.label)) return es ? 'Alertas registradas' : 'Recorded alerts';
    return item.label;
  };
  return {
    stack: [
      sectionHead(i.kpisTitle, data.period?.label || ''),
      {
        table: {
          widths: items.map(() => '*'),
          heights: 71,
          body: [items.map((item: any) => {
            const v = valueMap[item.id] || { value: 0, color: C.ink };
            return { stack: [
              { text: String(v.value), fontSize: 36, bold: true, color: v.color, alignment: 'center', lineHeight: 1, characterSpacing: -0.75, margin: [0, 0, 0, 10.5] },
              cellText(labelFor(item), CONTENT_W / items.length - 31, { fontSize: 8.25, color: C.slate700, alignment: 'center' }),
            ] };
          })],
        },
        layout: boxLayout(15, 16.5),
      },
    ],
    unbreakable: true,
    margin: [0, 0, 0, SECTION_GAP],
  };
}

function renderDailyActivity(cfg: any, data: any, i: any) {
  if (!cfg.dailyActivity?.visible) return null;
  const values: number[] = data.dailyActivity || [];
  if (values.length === 0) return null;
  const max = Math.max(...values, 1);
  const chartW = CONTENT_W - 30 - 6;
  const gap = values.length > 40 ? 1 : 2.25;
  const barW = Math.max(1, (chartW - gap * (values.length - 1)) / values.length);
  const chartH = 105;
  const bars = values.map((v, idx) => {
    const pct = Math.round((v / max) * 100);
    const h = Math.max(pct, 3) / 100 * chartH;
    const color = pct >= 76 ? '#ef4444' : pct >= 51 ? '#f59e0b' : '#6366f1';
    return { type: 'rect', x: 3 + idx * (barW + gap), y: chartH - h, w: barW, h, r: Math.min(1.5, barW / 2), color };
  });
  const labelEvery = values.length > 45 ? 5 : values.length > 31 ? 2 : 1;
  const axis = {
    columns: values.map((_, idx) => ({ width: barW, text: (idx % labelEvery === 0 ? String(idx + 1) : ''), fontSize: 5.25, color: C.slate400, alignment: 'center' })),
    columnGap: gap, margin: [3, 3, 0, 0],
  };
  const note = cfg.dailyActivity.footerNote || '';
  return {
    stack: [
      sectionHead(i.dailyTitle, i.dailySub),
      box({ stack: [
        { text: pdfText(i.dailyChartTitle).toUpperCase(), fontSize: 6.75, characterSpacing: 0.75, color: C.slate400, margin: [0, 0, 0, 12] },
        { canvas: bars },
        axis,
        ...(note ? [cellText(note, CONTENT_W - 32, { fontSize: 6.75, color: C.slate400, margin: [0, 7.5, 0, 0] })] : []),
      ] }, 15, 15),
    ],
    unbreakable: true,
    margin: [0, 0, 0, SECTION_GAP],
  };
}

function renderThreatTypes(cfg: any, data: any, i: any) {
  if (!cfg.threatTypes?.visible) return null;
  const items = (data.threatTypes || []).slice(0, cfg.threatTypes.maxItems);
  if (items.length === 0) return null;
  const maxCount = Math.max(...items.map((t: any) => t.count), 1);
  const total = items.reduce((s: number, t: any) => s + t.count, 0);
  const countColor = (count: number) => { const r = count / maxCount; return r >= 0.5 ? C.red : r >= 0.2 ? C.amber : C.slate500; };
  const nameW = CONTENT_W / 2 - 32 - 60;
  const cell = (t: any) => t ? { columns: [
    { width: '*', stack: [
      cellText(t.displayName, nameW, { bold: true, fontSize: 9, color: C.ink, margin: [0, 0, 0, 2.25] }),
      ...(cfg.threatTypes.showDescription ? [cellText(t.description, nameW, { fontSize: 7.1, color: C.slate500, lineHeight: 1.2 })] : []),
    ] },
    { width: 48, text: String(t.count), fontSize: 27, bold: true, color: countColor(t.count), alignment: 'right', lineHeight: 1 },
  ], columnGap: 12 } : {};
  const body: any[] = [];
  for (let k = 0; k < items.length; k += 2) body.push([cell(items[k]), cell(items[k + 1])]);
  return {
    stack: [
      sectionHead(i.threatTitle, String(i.threatCount).replace('{count}', String(total))),
      { table: { widths: ['*', '*'], body, dontBreakRows: true }, layout: gridLayout(15, 12, { vLines: true }) },
    ],
    unbreakable: true,
    margin: [0, 0, 0, SECTION_GAP],
  };
}

function renderSeverityChart(cfg: any, data: any, i: any) {
  if (!cfg.severityChart?.visible) return null;
  const counts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  if (data.severityCounts) {
    for (const k of Object.keys(counts)) counts[k] = Number(data.severityCounts[k]) || 0;
  } else {
    (data.alerts || []).forEach((a: any) => { if (counts[a.severity] !== undefined) counts[a.severity]++; });
  }
  const total = Object.values(counts).reduce((s, v) => s + v, 0);
  if (total === 0) return null;
  const labels: Record<string, string> = { critical: i.sevCritical, high: i.sevHigh, medium: i.sevMedium, low: i.sevLow, info: i.sevInfo };
  const cx = 80, cy = 80, r = 60, r2 = 40;
  let angle = -90;
  const rad = (a: number) => (a * Math.PI) / 180;
  const nonZero = Object.entries(counts).filter(([, v]) => v > 0);
  const arcs = nonZero.map(([sev, count]) => {
    const sweep = Math.min(359.99, (count / total) * 360);
    const a0 = angle; angle += sweep; const a1 = angle;
    const large = sweep > 180 ? 1 : 0;
    const p = (rr: number, a: number) => `${(cx + rr * Math.cos(rad(a))).toFixed(2)},${(cy + rr * Math.sin(rad(a))).toFixed(2)}`;
    return `<path d="M${p(r, a0)} A${r},${r} 0 ${large} 1 ${p(r, a1)} L${p(r2, a1)} A${r2},${r2} 0 ${large} 0 ${p(r2, a0)} Z" fill="${SEV_COLOR[sev]}"/>`;
  }).join('');
  const svg = `<svg width="160" height="160" viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg">${arcs}</svg>`;
  const legend = Object.entries(counts).map(([sev, count]) => ({
    columns: [
      { width: 7.5, canvas: [{ type: 'rect', x: 0, y: 1.5, w: 7.5, h: 7.5, r: 1.5, color: SEV_COLOR[sev] }] },
      { width: '*', text: pdfText(labels[sev]), fontSize: 7.5, color: C.slate700 },
      { width: 22, text: String(count), fontSize: 8.25, bold: true, color: C.ink, alignment: 'right' },
      { width: 26, text: `${Math.round((count / total) * 100)}%`, fontSize: 6.75, color: C.slate400, alignment: 'right', margin: [0, 1, 0, 0] },
    ],
    columnGap: 6, margin: [0, 3, 0, 3],
  }));
  return {
    stack: [
      sectionHead(i.sevChartTitle, String(i.sevChartTotal).replace('{count}', String(total))),
      box({ columns: [
        { width: 120, stack: [
          { svg, width: 120 },
          { text: String(total), fontSize: 21, bold: true, color: C.ink, alignment: 'center', relativePosition: { x: 0, y: -76 } },
          { text: pdfText(i.sevChartCenter), fontSize: 6.75, color: C.slate400, alignment: 'center', relativePosition: { x: 0, y: -52 } },
        ] },
        { width: '*', stack: legend, margin: [0, 18, 0, 0] },
      ], columnGap: 24 }, 18, 18),
    ],
    unbreakable: true,
    margin: [0, 0, 0, SECTION_GAP],
  };
}

function renderConclusion(cfg: any, data: any, i: any) {
  if (!cfg.conclusion?.visible) return null;
  const s = data.stats || {};
  const text = String(cfg.conclusion.text || '')
    .replace(/\{numero_alertas\}/g, String(s.totalAttacks ?? 0))
    .replace(/\{ips_bloqueadas\}/g, String(s.blockedIPs ?? 0))
    .replace(/\{ataques_bloqueados\}/g, String(s.blockedAttacks ?? 0))
    .replace(/\{alertas_resueltas\}/g, String(s.resolvedAlerts ?? 0))
    .replace(/\{sitios_monitorizados\}/g, String((data.sites || []).length));
  return {
    stack: [
      sectionHead(i.conclusionTitle, ''),
      box({ columns: [
        { width: 24, canvas: [
          { type: 'ellipse', x: 12, y: 12, r1: 12, r2: 12, color: '#f0fdf4' },
          { type: 'polyline', points: [{ x: 7, y: 12.5 }, { x: 10.5, y: 16 }, { x: 17.5, y: 8.5 }], lineWidth: 1.9, lineColor: C.green, lineCap: 'round' },
        ] },
        { width: '*', ...cellText(text, CONTENT_W - 74, { fontSize: 8.25, color: C.slate700, lineHeight: 1.45 }, Infinity) },
      ], columnGap: 12 }, 18, 15),
    ],
    unbreakable: true,
    margin: [0, 0, 0, SECTION_GAP],
  };
}

function renderUptime(cfg: any, data: any, i: any) {
  if (!cfg.uptime?.visible) return null;
  const days: { date: string; up: boolean }[] = data.uptimeDaily || [];
  if (days.length === 0) return null;
  const upDays = days.filter((d) => d.up).length;
  const downDays = days.length - upDays;
  const pct = Math.round((upDays / days.length) * 1000) / 10;
  const status = downDays === 0 ? i.noIncidents : String(i.daysDown).replace('{count}', String(downDays)).replace('{s}', downDays > 1 ? 's' : '');
  const SQ = 12, GAP = 3;
  const perRow = Math.max(1, Math.floor((CONTENT_W - 30 + GAP) / (SQ + GAP)));
  const rows: any[] = [];
  for (let k = 0; k < days.length; k += perRow) {
    rows.push({
      columns: days.slice(k, k + perRow).map((d) => ({ width: SQ, stack: [
        { canvas: [{ type: 'rect', x: 0, y: 0, w: SQ, h: SQ, r: 2.25, color: d.up ? '#22c55e' : '#ef4444' }] },
        { text: String(new Date(d.date).getDate()), fontSize: 5.25, color: C.slate400, alignment: 'center', margin: [0, 2, 0, 0] },
      ] })),
      columnGap: GAP, margin: [0, 0, 0, 4],
    });
  }
  const legendItem = (color: string, text: string) => ({ width: 'auto', columns: [
    { width: 7.5, canvas: [{ type: 'rect', x: 0, y: 0.5, w: 7.5, h: 7.5, r: 1.5, color }] },
    { width: 'auto', text: pdfText(text), fontSize: 6.75, color: C.slate500, margin: [3, 0, 0, 0] },
  ] });
  return {
    stack: [
      sectionHead(i.uptimeTitle, data.period?.label || ''),
      statStrip([
        { value: `${pct}%`, label: i.availability, color: C.green },
        { value: String((data.sites || []).length), label: i.sitesMonitored },
        { value: downDays === 0 ? 'OK' : String(downDays), label: status, color: downDays === 0 ? C.green : C.red },
      ]),
      box({ stack: [
        { text: pdfText(i.dailyStatus).toUpperCase(), fontSize: 6.75, characterSpacing: 0.75, color: C.slate400, margin: [0, 0, 0, 9] },
        ...rows,
        { columns: [legendItem('#22c55e', i.online), legendItem('#ef4444', i.downtime)], columnGap: 12, margin: [0, 5, 0, 0] },
      ] }, 15, 12),
    ],
    unbreakable: true,
    margin: [0, 0, 0, SECTION_GAP],
  };
}

function renderTimeline(cfg: any, data: any, i: any) {
  if (!cfg.timeline?.visible) return null;
  const all = data.timelineEvents || [];
  const events = cfg.timeline.maxItems > 0 ? all.slice(0, cfg.timeline.maxItems) : all;
  if (events.length === 0) return null;
  const textW = CONTENT_W - 64.5;
  const rows = events.map((evt: any) => {
    const color = SEV_COLOR[evt.severity || 'info'] || C.slate400;
    return [
      { canvas: [
        { type: 'ellipse', x: 7.5, y: 6.5, r1: 6.25, r2: 6.25, color: blend(color, 0.19, '#ffffff') },
        { type: 'ellipse', x: 7.5, y: 6.5, r1: 4.5, r2: 4.5, color },
      ] },
      { stack: [
        { text: fmtDate(evt.date), fontSize: 6.75, color: C.slate400, margin: [0, 0, 0, 1.5] },
        cellText(evt.title, textW, { fontSize: 8.25, bold: true, color: C.ink, margin: [0, 0, 0, 1.5] }, 10),
        cellText(evt.description, textW, { fontSize: 7.5, color: C.slate500, lineHeight: 1.25 }),
      ] },
    ];
  });
  const head = sectionHead(i.timelineTitle, String(i.timelineCount).replace('{count}', String(events.length)));
  const body = [titleRow(head, 2, 18, 0), ...rows];
  const last = body.length - 1;
  return {
    table: { headerRows: 1, keepWithHeaderRows: 1, widths: [15, '*'], body, dontBreakRows: true },
    layout: {
      // Recuadro exterior (el título va fuera, sin bordes).
      hLineWidth: (k: number) => (k === 1 || k === body.length ? 0.75 : 0),
      vLineWidth: (k: number) => (k === 0 || k === 2 ? 0.75 : 0),
      hLineColor: () => C.line, vLineColor: () => C.line,
      paddingLeft: (col: number) => (col === 0 ? 18 : 12),
      paddingRight: (col: number) => (col === 1 ? 18 : 0),
      paddingTop: (row: number) => (row === 0 ? 0 : row === 1 ? 15 : 0),
      paddingBottom: (row: number) => (row === 0 ? 0 : row === last ? 15 : 12),
    },
    margin: [0, 0, 0, SECTION_GAP],
  };
}

function renderPart2Divider(cfg: any) {
  if (!cfg.part2Divider?.visible) return null;
  return {
    stack: [
      hr(C.ink, 1.5),
      cellText(cfg.part2Divider.title, CONTENT_W, { fontSize: 13.5, bold: true, color: C.ink, margin: [0, 21, 0, 6] }),
      cellText(cfg.part2Divider.body, CONTENT_W, { fontSize: 7.5, color: C.slate500, lineHeight: 1.45 }, Infinity),
    ],
    margin: [0, 0, 0, 18],
  };
}

// ─── Secciones con filas (troceables) ───────────────────────────────────────

function renderAlertsRows(cfg: any, data: any, meta: PdfMeta, i: any, item: { from: number; to: number; first: boolean; last: boolean } | null) {
  if (!cfg.alerts?.visible) return null;
  const head = () => {
    const plural: Record<string, string> = { critical: i.sevCriticalPlural, high: i.sevHighPlural, medium: i.sevMediumPlural, low: i.sevLowPlural, info: i.sevInfoPlural };
    const exact = data.severityCounts || null;
    const parts = (cfg.alerts.severityFilter || []).map((s: string) => {
      const c = exact ? (Number(exact[s]) || 0) : 0;
      return c > 0 ? `${c} ${plural[s] || s}` : null;
    }).filter(Boolean);
    return sectionHead(i.alertsTitle, '', parts.join(' · '));
  };
  if (!item || meta.alertsRows === 0) {
    return { stack: [sectionHead(i.alertsTitle, String(i.alertsCount).replace('{count}', '0')), emptyBox(i.alertsEmpty)], margin: [0, 0, 0, SECTION_GAP] };
  }
  const cols = cfg.alerts.columns || {};
  const badge: Record<string, string> = { critical: i.sevCritical, high: i.sevHigh, medium: i.sevMedium, low: i.sevLow, info: i.sevInfo };
  const widths: any[] = [];
  const header: any[] = [];
  if (cols.severity) { widths.push(43.5); header.push(headerCell(i.colSeverity, 'center')); }
  widths.push('*'); header.push(headerCell(i.colTitle));
  if (cols.domain) { widths.push(70); header.push(headerCell(i.colDomain)); }
  if (cols.ip) { widths.push(60); header.push(headerCell(i.colSourceIP)); }
  if (cols.date) { widths.push(44); header.push(headerCell(i.colDate, 'right')); }
  if (cols.status) { widths.push(42); header.push(headerCell(i.colStatus, 'right')); }
  const textW = starWidth(widths, 4.5);
  if (widths.includes('*')) widths[widths.indexOf('*')] = textW;
  const rows = (data.alerts || []).slice(item.from, item.to).map((a: any) => {
    const r: any[] = [];
    if (cols.severity) r.push({ text: pdfText(badge[a.severity] || a.severity).toUpperCase(), fillColor: SEV_FILL[a.severity] || C.line, bold: true, fontSize: 6.75, characterSpacing: 0.4, alignment: 'center', color: C.ink });
    r.push({ stack: [
      cellText(a.summary || a.description, textW, { bold: true, fontSize: 7.5, color: C.ink, lineHeight: 1.2 }, 10),
      ...(cols.description ? [cellText(a.description, textW, { fontSize: 7.5, color: C.slate500, lineHeight: 1.25, margin: [0, 1.5, 0, 0] })] : []),
    ] });
    if (cols.domain) r.push(cellText(a.domain, 70, { fontSize: 7.5, color: C.slate600 }));
    if (cols.ip) r.push(cellText(a.sourceIP, 60, { font: 'Courier', fontSize: 6.75, color: C.slate500 }));
    if (cols.date) r.push({ text: fmtDate(a.date), fontSize: 7.5, color: C.slate400, alignment: 'right' });
    if (cols.status) r.push(statusBadge(a.status, i));
    return r;
  });
  const truncated = item.last && meta.exactAlertsForFilter > meta.alertsRows
    ? [box({ text: pdfText(String(i.alertsShowingLatest).replace('{shown}', String(meta.alertsRows)).replace('{total}', String(meta.exactAlertsForFilter))), fontSize: 6.75, color: C.slate500, alignment: 'center', fillColor: C.bgSoft }, 7.5, 6, { margin: [0, -0.75, 0, 0] })]
    : [];
  return {
    stack: [
      { table: { headerRows: 2, keepWithHeaderRows: 1, widths, body: [titleRow(head(), widths.length, 4.5, 4.5), header, ...rows], dontBreakRows: true }, layout: gridLayout(4.5, 4.5, { titled: true }) },
      ...truncated,
    ],
    margin: [0, 0, 0, item.last ? SECTION_GAP : 0],
  };
}

function renderBlockedIPsRows(cfg: any, data: any, meta: PdfMeta, i: any, item: { from: number; to: number; first: boolean; last: boolean } | null) {
  if (!cfg.blockedIPs?.visible) return null;
  const { total, active, expired } = meta.blocked;
  if (!item || total === 0) {
    return { stack: [sectionHead(i.blockedTitle, '0 total'), emptyBox(i.blockedEmpty)], margin: [0, 0, 0, SECTION_GAP] };
  }
  const rightW = (CONTENT_W - 1.5) * 5 / 6;
  const reasonW = rightW - 12;
  const cellW = (reasonW - 4 * 3) / 5;
  const inner = (cells: any[]) => ({ columns: cells.map((c) => ({ width: '*', ...c })), columnGap: 3 });
  const header = [
    headerCell(i.colState, 'center'),
    { ...inner([i.colIP, i.colDuration, i.colBlocked, i.colExpires, i.colSite].map((t) => headerCell(t, 'center'))), fillColor: C.bgSoft },
  ];
  const rows = (data.blockedIPs || []).slice(item.from, item.to).map((ip: any) => {
    const isActive = ip.status === 'active';
    const dur = ip.duration === 'permanent'
      ? { text: pdfText(i.permanent).toUpperCase(), color: '#dc2626', bold: true, fontSize: 7.5, alignment: 'center' }
      : cellText(ip.duration, cellW, { color: C.slate500, fontSize: 7.5, alignment: 'center' });
    return [
      { text: pdfText(isActive ? i.statusActive : i.statusExpired).toUpperCase(), fillColor: isActive ? '#f0fdf4' : C.bgSoft, color: isActive ? C.green : C.slate400, bold: true, fontSize: 6.75, characterSpacing: 0.4, alignment: 'center' },
      { stack: [
        inner([
          cellText(ip.ip, cellW, { font: 'Courier', bold: true, fontSize: 7.5, color: '#1e293b', alignment: 'center' }),
          dur,
          { text: fmtDate(ip.blockedAt), fontSize: 7.5, color: C.slate500, alignment: 'center' },
          { text: ip.expiresAt ? fmtDate(ip.expiresAt) : '—', fontSize: 7.5, color: C.slate500, alignment: 'center' },
          cellText(ip.site, cellW, { fontSize: 7.5, color: C.slate500, alignment: 'center' }),
        ]),
        cellText(ip.reason, reasonW, { fontSize: 7.5, color: C.slate600, lineHeight: 1.2, margin: [0, 3, 0, 0] }),
      ] },
    ];
  });
  return {
    stack: [
      ...(item.first ? [
        sectionHead(i.blockedTitle, `${total} total · ${active} ${String(i.blockedActive).toLowerCase()} · ${expired} ${String(i.blockedExpired).toLowerCase()}`),
        ...(cfg.blockedIPs.showStatStrip ? [statStrip([
          { value: String(total), label: i.blockedTotal },
          { value: String(active), label: i.blockedActive, color: C.green },
          { value: String(expired), label: i.blockedExpired, color: C.slate400 },
        ])] : []),
      ] : []),
      { table: { headerRows: 1, widths: [CONTENT_W - rightW - 12, rightW - 12], body: [header, ...rows], dontBreakRows: true }, layout: gridLayout(4.5, 4.5, { vLines: false }) },
    ],
    margin: [0, 0, 0, item.last ? SECTION_GAP : 0],
  };
}

function renderMitigationsRows(cfg: any, data: any, meta: PdfMeta, i: any, item: { from: number; to: number; first: boolean; last: boolean } | null) {
  if (!cfg.mitigations?.visible) return null;
  const { total, block, rateLimit } = meta.mitigations;
  if (!item || total === 0) {
    return { stack: [sectionHead(i.mitigationsTitle, String(i.mitigationsCount).replace('{count}', '0')), emptyBox(i.mitigationsEmpty)], margin: [0, 0, 0, SECTION_GAP] };
  }
  const cols = cfg.mitigations.columns || {};
  const widths: any[] = []; const header: any[] = [];
  if (cols.ip) { widths.push(70); header.push(headerCell(i.colIP)); }
  if (cols.action) { widths.push(55); header.push(headerCell(i.colAction)); }
  if (cols.reason) { widths.push('*'); header.push(headerCell(i.colReason)); }
  if (cols.site) { widths.push(80); header.push(headerCell(i.colSite)); }
  if (cols.date) { widths.push(46); header.push(headerCell(i.colDate)); }
  if (widths.length === 0) return null;
  if (!widths.includes('*')) widths[widths.length - 1] = '*';
  // The last column takes the free space when there is no reason column.
  const freeW = starWidth(widths, 6);
  if (widths.includes('*')) widths[widths.indexOf('*')] = freeW;
  const rows = (data.mitigations || []).slice(item.from, item.to).map((m: any) => {
    const r: any[] = [];
    if (cols.ip) r.push(cellText(m.ip, 70, { font: 'Courier', fontSize: 6.4, color: C.slate500 }));
    if (cols.action) r.push(actionBadge(m.action, i));
    if (cols.reason) r.push(cellText(m.reason, freeW, { fontSize: 6.4, color: C.slate400 }));
    if (cols.site) r.push(cellText(m.site, 80, { fontSize: 6.4, color: C.slate400 }));
    if (cols.date) r.push({ text: fmtDate(m.date), fontSize: 6.4, color: C.slate400 });
    return r;
  });
  const head = sectionHead(i.mitigationsTitle, String(i.mitigationsCount).replace('{count}', String(total)));
  const strip = item.first && cfg.mitigations.showStatStrip ? statStrip([
    { value: String(total), label: i.totalMitigations },
    { value: String(block), label: i.actionBlock, color: C.green },
    { value: String(rateLimit), label: i.actionRateLimit, color: C.amber },
  ]) : null;
  // Con la tira de totales, título + tira van juntos antes de la tabla; sin
  // ella, el título va en la cabecera de la tabla (no puede quedar huérfano).
  return {
    stack: [
      ...(strip ? [{ stack: [head, strip], unbreakable: true }] : []),
      { table: { headerRows: strip ? 1 : 2, keepWithHeaderRows: 1, widths, body: [...(strip ? [] : [titleRow(head, widths.length, 6, 6)]), header, ...rows], dontBreakRows: true }, layout: gridLayout(6, 6, { titled: !strip }) },
    ],
    margin: [0, 0, 0, item.last ? SECTION_GAP : 0],
  };
}

function renderUpdatesRows(cfg: any, data: any, meta: PdfMeta, i: any, item: { from: number; to: number; first: boolean; last: boolean } | null) {
  if (!cfg.updates?.visible) return null;
  const subHead = (count: number) => sectionHead(i.updatesTitle, String(i.updatesCount).replace('{count}', String(count)), count === 0 ? i.updatesSub : i.updatesSubMonth);
  if (!item || meta.updatesRows === 0) {
    return { stack: [subHead(0), emptyBox(i.updatesEmpty)], margin: [0, 0, 0, SECTION_GAP] };
  }
  const cols = cfg.updates.columns || {};
  const widths: any[] = []; const header: any[] = [];
  if (cols.name) { widths.push('*'); header.push(headerCell(i.colPluginTheme)); }
  if (cols.version) { widths.push(100); header.push(headerCell(i.colVersion)); }
  if (cols.site) { widths.push(85); header.push(headerCell(i.colSite)); }
  if (cols.date) { widths.push(32); header.push(headerCell(i.colDate)); }
  if (widths.length === 0) return null;
  if (!widths.includes('*')) widths[0] = '*';
  const nameW = starWidth(widths, 10.5);
  if (widths.includes('*')) widths[widths.indexOf('*')] = nameW;
  const rows = (data.updates || []).slice(item.from, item.to).map((u: any) => {
    const r: any[] = [];
    if (cols.name) r.push({ stack: [
      cellText(u.name, nameW, { bold: true, fontSize: 7.5, color: C.ink, margin: [0, 0, 0, 1.5] }, 10),
      cellText(u.category, nameW, { fontSize: 6.75, color: C.slate400 }),
    ] });
    if (cols.version) r.push({ text: [
      { text: pdfCellText(u.versionFrom, 100, 7.1, { font: 'Courier' }), color: C.slate500 },
      { text: '  ->  ', color: C.slate400 },
      { text: pdfCellText(u.versionTo, 100, 7.1, { font: 'Courier' }), color: C.green, bold: true },
    ], font: 'Courier', fontSize: 7.1 });
    if (cols.site) r.push(cellText(u.site, 85, { fontSize: 7.1, color: C.slate500 }));
    if (cols.date) r.push({ text: fmtDate(u.date, true), fontSize: 7.1, color: C.slate400 });
    return r;
  });
  return {
    table: { headerRows: 2, keepWithHeaderRows: 1, widths, body: [titleRow(subHead(meta.updatesRows), widths.length, 10.5, 7.5), header, ...rows], dontBreakRows: true },
    layout: gridLayout(10.5, 7.5, { titled: true }),
    margin: [0, 0, 0, item.last ? SECTION_GAP : 0],
  };
}

type RowRenderer = (cfg: any, data: any, meta: PdfMeta, i: any, item: { from: number; to: number; first: boolean; last: boolean } | null) => any;
const ROW_RENDERERS: Record<PdfRowsId, RowRenderer> = {
  alerts: renderAlertsRows, blockedIPs: renderBlockedIPsRows, mitigations: renderMitigationsRows, updates: renderUpdatesRows,
};

function renderSection(id: string, cfg: any, data: any, meta: PdfMeta, i: any): any {
  switch (id) {
    case 'kpis': return renderKpis(cfg, data, i);
    case 'dailyActivity': return renderDailyActivity(cfg, data, i);
    case 'threatTypes': return renderThreatTypes(cfg, data, i);
    case 'severityChart': return renderSeverityChart(cfg, data, i);
    case 'conclusion': return renderConclusion(cfg, data, i);
    case 'uptime': return renderUptime(cfg, data, i);
    case 'timeline': return renderTimeline(cfg, data, i);
    case 'part2Divider': return renderPart2Divider(cfg);
    case 'alerts': case 'blockedIPs': case 'mitigations': case 'updates':
      return ROW_RENDERERS[id as PdfRowsId](cfg, data, meta, i, null);
    default: return null;
  }
}

function renderFooter(cfg: any, i: any, assets: PdfAssets) {
  if (!cfg.footer?.visible) return null;
  const now = new Date();
  const dateStr = `${now.getDate()} ${i.months[now.getMonth()]} ${now.getFullYear()}`;
  const next = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const nextStr = `${next.getDate()} ${i.months[next.getMonth()]} ${next.getFullYear()}`;
  const lines = (cfg.footer.lines || []).map((l: string) => String(l).replace('{date}', dateStr).replace('{nextReportDate}', nextStr));
  const siemwp = cfg.cover?.whiteLabel === false && assets.siemwpLogo
    ? [
        { ...hr(), margin: [0, 9, 0, 7.5] },
        { columns: [
          { width: '*', text: '' },
          { width: 'auto', image: assets.siemwpLogo, fit: [40, 15], opacity: 0.7 },
          { width: 'auto', text: pdfText(i.protectedBy), fontSize: 7.1, color: C.slate400, margin: [7.5, 3.5, 0, 0] },
          { width: '*', text: '' },
        ] },
      ]
    : [];
  const linesW = CONTENT_W - 230 - 30;
  return {
    stack: [
      hr(C.slate300),
      { columns: [
        { width: '*', stack: [
          cellText(String(cfg.footer.brandName ?? '').toUpperCase(), linesW, { bold: true, fontSize: 9, characterSpacing: 0.75, color: C.ink, margin: [0, 0, 0, 3] }),
          cellText(lines.join('\n'), linesW, { fontSize: 6.75, color: C.slate400, lineHeight: 1.45 }, Infinity),
        ] },
        { width: 230, ...cellText(cfg.footer.disclaimer, 230, { fontSize: 6.4, color: C.slate400, alignment: 'right', lineHeight: 1.45 }, Infinity) },
      ], columnGap: 30, margin: [0, 12, 0, 0] },
      ...siemwp,
    ],
    unbreakable: true,
  };
}

// ─── Documento de un segmento ───────────────────────────────────────────────

/**
 * docDefinition de pdfmake para un segmento. `data` y `segment` vienen de
 * `segmentPayload` (sólo el tramo de filas del segmento).
 */
export function buildReportPdfDocument(args: { config: any; data: any; meta: PdfMeta; i18n: any; segment: PdfSegment; assets?: PdfAssets; title?: string }): any {
  const { config, data, meta, i18n: i, segment } = args;
  const assets = args.assets || {};
  if (segment.items.some((it) => it.kind === 'cover')) {
    return { ...buildCoverDoc(config, data, i, assets), info: { title: pdfText(args.title || i.htmlTitle), creator: 'SIEM WordPress' } };
  }
  const content: any[] = [];
  segment.items.forEach((item, idx) => {
    let node: any = null;
    if (item.kind === 'section') node = renderSection(item.id, config, data, meta, i);
    else if (item.kind === 'rows') node = ROW_RENDERERS[item.id](config, data, meta, i, item);
    else if (item.kind === 'footer') node = renderFooter(config, i, assets);
    if (!node) return;
    const breakBefore = (item.kind === 'section' || item.kind === 'rows') && item.breakBefore && content.length > 0 && idx > 0;
    const topPad = (item.kind === 'section' || item.kind === 'rows') && item.topPad;
    if (breakBefore) node = { ...node, pageBreak: 'before' };
    if (topPad) node = { stack: [node], margin: [0, 18, 0, 0] };
    content.push(node);
  });
  if (content.length === 0) content.push({ text: '' });
  // El hueco inferior de la última sección no debe empujar a una página en blanco.
  const lastNode = content[content.length - 1];
  if (Array.isArray(lastNode.margin)) lastNode.margin = [lastNode.margin[0], lastNode.margin[1], lastNode.margin[2], 0];
  return {
    pageSize: 'A4',
    pageMargins: [MARGIN_X, MARGIN_TOP, MARGIN_X, MARGIN_BOTTOM],
    defaultStyle: { font: 'Helvetica', fontSize: 9.5, color: C.ink, lineHeight: 1.15 },
    info: { title: pdfText(args.title || i.htmlTitle), creator: 'SIEM WordPress' },
    content,
  };
}

/** Texto del pie de página (lo dibuja quien une los segmentos, que conoce el total). */
export function pageLabel(lang: string, page: number, total: number): string {
  return lang === 'en' ? `Page ${page} of ${total}` : `Página ${page} de ${total}`;
}

/**
 * Une los PDFs de los segmentos (en orden) y numera las páginas, salvo la
 * portada. `PDFLib` es el módulo pdf-lib (`npm:pdf-lib` en Deno, `pdf-lib` en Vite).
 */
export async function mergeReportPdfParts(PDFLib: any, parts: Uint8Array[], lang: string, title?: string): Promise<Uint8Array> {
  const out = await PDFLib.PDFDocument.create();
  for (const part of parts) {
    const src = await PDFLib.PDFDocument.load(part);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p: any) => out.addPage(p));
  }
  const font = await out.embedFont(PDFLib.StandardFonts.Helvetica);
  const pages = out.getPages();
  const total = pages.length;
  pages.forEach((page: any, idx: number) => {
    if (idx === 0) return; // portada
    const label = pageLabel(lang, idx + 1, total);
    const size = 6.75;
    const { width } = page.getSize();
    page.drawText(label, { x: width - MARGIN_X - font.widthOfTextAtSize(label, size), y: 26, size, font, color: PDFLib.rgb(0.58, 0.64, 0.72) });
  });
  out.setTitle(pdfText(title || (lang === 'en' ? 'Security Report' : 'Informe de Seguridad')));
  out.setCreator('SIEM WordPress');
  out.setProducer('SIEM WordPress');
  return await out.save();
}
