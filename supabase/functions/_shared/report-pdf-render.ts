// Orquestación del PDF nativo de los informes (servidor). Ver report-pdf.ts.
import * as PDFLib from 'npm:pdf-lib@1.17.1';
import { encode as base64Encode } from 'https://deno.land/std@0.168.0/encoding/base64.ts';
import {
  mergeReportPdfParts, planReportPdf, prepareReportPdf, segmentPayload, splitSegment, stripCoverImages,
  type PdfAssets, type PdfImage, type PdfMeta, type PdfSegment,
} from './report-pdf.ts';

// ─── PDF nativo (sin navegador) ─────────────────────────────────
//
// El informe se trocea (planReportPdf), cada trozo lo maqueta una invocación
// de render-report-pdf (cada una con su propio límite de 2 s de CPU) y aquí se
// unen y se numeran las páginas. Si un trozo se pasa del límite, se parte en
// dos y se reintenta.

const PDF_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const PDF_SEGMENT_CONCURRENCY = 4;

/** Logo / fondo de portada como dataURL PNG/JPEG o SVG (pdfmake no lee webp/gif). */
export async function resolvePdfImage(src: unknown, allowSvg: boolean): Promise<PdfImage | null> {
  const text = String(src ?? '').trim();
  if (!text) return null;
  const dataUrl = text.match(/^data:image\/(png|jpe?g|svg\+xml);base64,([a-z0-9+/=\s]+)$/i);
  if (dataUrl) {
    const kind = dataUrl[1].toLowerCase();
    const b64 = dataUrl[2].replace(/\s+/g, '');
    if (kind === 'svg+xml') return allowSvg ? { kind: 'svg', data: new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))) } : null;
    return { kind: 'image', data: `data:image/${kind === 'png' ? 'png' : 'jpeg'};base64,${b64}` };
  }
  if (text.startsWith('data:')) { console.warn('[RENDER-REPORT] Imagen de portada en formato no soportado en PDF'); return null; }
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  try {
    const res = await fetch(url.href, { signal: AbortSignal.timeout(8000), redirect: 'follow' });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').toLowerCase();
    const raw = await res.arrayBuffer();
    const buf = new Uint8Array(raw);
    if (buf.length > PDF_IMAGE_MAX_BYTES) return null;
    if (type.includes('svg')) return allowSvg ? { kind: 'svg', data: new TextDecoder().decode(buf) } : null;
    const isPng = buf[0] === 0x89 && buf[1] === 0x50;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
    if (!isPng && !isJpeg) { console.warn(`[RENDER-REPORT] Imagen de portada no PNG/JPEG (${type}): se omite en el PDF`); return null; }
    return { kind: 'image', data: `data:image/${isPng ? 'png' : 'jpeg'};base64,${base64Encode(raw)}` };
  } catch (err) {
    console.warn('[RENDER-REPORT] No se pudo descargar la imagen de portada:', (err as Error)?.message);
    return null;
  }
}

class PdfSegmentError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** PDF completo del informe: trocea, maqueta cada trozo en render-report-pdf, une y numera. */
export async function renderNativeReportPdf(opts: {
  supabaseUrl: string; serviceRoleKey: string; config: any; data: any;
  lang: string; i18n: any; title: string; siemwpLogo: string;
}): Promise<Uint8Array> {
  const { supabaseUrl, serviceRoleKey, config, lang, i18n, title, siemwpLogo } = opts;
  const prep = prepareReportPdf(config, opts.data);
  const plan = planReportPdf(config, prep.data);
  const baseConfig = stripCoverImages(config);
  const needsSiemWp = config.cover?.whiteLabel === false;
  const [logo, bg] = await Promise.all([
    resolvePdfImage(config.cover?.logo, true),
    resolvePdfImage(config.cover?.bgImage, false),
  ]);

  const assetsFor = (segment: PdfSegment): PdfAssets => {
    const hasCover = segment.items.some((it) => it.kind === 'cover');
    const hasFooter = segment.items.some((it) => it.kind === 'footer');
    return {
      logo: hasCover ? logo : null,
      bg: hasCover ? bg : null,
      siemwpLogo: needsSiemWp && (hasCover || hasFooter) ? siemwpLogo : null,
    };
  };

  const renderOne = async (segment: PdfSegment): Promise<Uint8Array> => {
    const payload = segmentPayload(prep.data, segment);
    const res = await fetch(`${supabaseUrl}/functions/v1/render-report-pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
      body: JSON.stringify({
        config: baseConfig, data: payload.data, meta: prep.meta as PdfMeta, i18n,
        segment: payload.segment, assets: assetsFor(segment), title,
      }),
    });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('application/pdf')) {
      const body = await res.text().catch(() => '');
      throw new PdfSegmentError(`render-report-pdf ${res.status}: ${body.slice(0, 300)}`, res.status);
    }
    return new Uint8Array(await res.arrayBuffer());
  };

  // 546 = WORKER_RESOURCE_LIMIT (CPU/memoria): partir el trozo. Otros 5xx: un reintento.
  const renderAdaptive = async (segment: PdfSegment, depth = 0): Promise<Uint8Array[]> => {
    try {
      return [await renderOne(segment)];
    } catch (err) {
      const status = err instanceof PdfSegmentError ? err.status : 0;
      if (status === 546 && depth < 3) {
        const halves = splitSegment(segment);
        if (halves) {
          console.warn(`[RENDER-REPORT] Segmento sin recursos, se parte en dos (nivel ${depth + 1})`);
          return [...await renderAdaptive(halves[0], depth + 1), ...await renderAdaptive(halves[1], depth + 1)];
        }
      }
      if (status >= 500 && depth === 0) return [await renderOne(segment)];
      throw err;
    }
  };

  const results: Uint8Array[][] = new Array(plan.length);
  let next = 0;
  const worker = async () => {
    while (next < plan.length) {
      const idx = next++;
      results[idx] = await renderAdaptive(plan[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PDF_SEGMENT_CONCURRENCY, plan.length) }, worker));

  const parts = results.flat();
  const merged = await mergeReportPdfParts(PDFLib, parts, lang, title);
  console.log(`[RENDER-REPORT] PDF nativo: ${plan.length} segmentos, ${parts.length} partes, ${merged.length} bytes`);
  return merged;
}
