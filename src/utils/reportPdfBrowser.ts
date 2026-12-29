// PDF del informe generado en el navegador con el mismo código que las Edge
// Functions (supabase/functions/_shared/report-pdf.ts). Lo usa la vista previa
// de plantillas para descargar el PDF de ejemplo sin pasar por ningún servidor.
import {
  buildReportPdfDocument, mergeReportPdfParts, planReportPdf, prepareReportPdf, segmentPayload, stripCoverImages,
  type PdfImage,
} from '../../supabase/functions/_shared/report-pdf.ts';
import type { ReportData, ReportTemplateConfig } from '@/types/reportTemplate';
import { getReportStrings } from '@/utils/reportI18n';
import { SIEMWP_LOGO_DATA_URI } from '@/utils/siemwpBranding';

let pdfMakePromise: Promise<any> | null = null;

/** pdfmake (≈1 MB) sólo se descarga al pedir el primer PDF. */
function loadPdfMake(): Promise<any> {
  if (!pdfMakePromise) {
    pdfMakePromise = (async () => {
      const [mod, helvetica, courier] = await Promise.all([
        import('pdfmake/build/pdfmake'),
        import('pdfmake/build/standard-fonts/Helvetica'),
        import('pdfmake/build/standard-fonts/Courier'),
      ]);
      const pdfMake = (mod as any).default ?? mod;
      pdfMake.addFontContainer((helvetica as any).default ?? helvetica);
      pdfMake.addFontContainer((courier as any).default ?? courier);
      // Las imágenes llegan ya como dataURL: pdfmake no descarga nada.
      pdfMake.setUrlAccessPolicy?.(() => false);
      return pdfMake;
    })().catch((err) => { pdfMakePromise = null; throw err; });
  }
  return pdfMakePromise;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:${mime};base64,${btoa(binary)}`;
}

/** Logo / fondo de portada como PNG/JPEG en dataURL (o SVG). null si no se puede usar. */
async function resolveImage(src: string | null | undefined, allowSvg: boolean): Promise<PdfImage | null> {
  const text = String(src ?? '').trim();
  if (!text) return null;
  // dataURL: se lee directamente (la CSP no permite fetch de data:).
  const inline = text.match(/^data:image\/(png|jpe?g|svg\+xml);base64,([a-z0-9+/=\s]+)$/i);
  if (inline) {
    const kind = inline[1].toLowerCase();
    const b64 = inline[2].replace(/\s+/g, '');
    if (kind === 'svg+xml') return allowSvg ? { kind: 'svg', data: new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))) } : null;
    return { kind: 'image', data: `data:image/${kind === 'png' ? 'png' : 'jpeg'};base64,${b64}` };
  }
  if (!/^https:\/\//i.test(text)) return null;
  try {
    const res = await fetch(text);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type.includes('svg')) return allowSvg ? { kind: 'svg', data: new TextDecoder().decode(bytes) } : null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return { kind: 'image', data: bytesToDataUrl(bytes, 'image/png') };
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return { kind: 'image', data: bytesToDataUrl(bytes, 'image/jpeg') };
    return null;
  } catch {
    return null;
  }
}

export async function reportToPdfBlob(config: ReportTemplateConfig, data: ReportData, lang: string): Promise<Blob> {
  const [pdfMake, PDFLib, logo, bg] = await Promise.all([
    loadPdfMake(),
    import('pdf-lib'),
    resolveImage(config.cover?.logo, true),
    resolveImage(config.cover?.bgImage, false),
  ]);
  const reportLang = lang === 'en' ? 'en' : 'es';
  const i18n = getReportStrings(reportLang);
  const prep = prepareReportPdf(config, data);
  const plan = planReportPdf(config, prep.data);
  const baseConfig = stripCoverImages(config);
  const siemwpLogo = config.cover?.whiteLabel === false ? SIEMWP_LOGO_DATA_URI : null;

  const parts: Uint8Array[] = [];
  for (const segment of plan) {
    const payload = segmentPayload(prep.data, segment);
    const hasCover = segment.items.some((it) => it.kind === 'cover');
    const hasFooter = segment.items.some((it) => it.kind === 'footer');
    const doc = buildReportPdfDocument({
      config: baseConfig, data: payload.data, meta: prep.meta, i18n, segment: payload.segment,
      assets: { logo: hasCover ? logo : null, bg: hasCover ? bg : null, siemwpLogo: hasCover || hasFooter ? siemwpLogo : null },
    });
    const buffer = await pdfMake.createPdf(doc).getBuffer();
    parts.push(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
  }
  const merged = await mergeReportPdfParts(PDFLib, parts, reportLang, i18n.htmlTitle);
  return new Blob([merged as BlobPart], { type: 'application/pdf' });
}

export async function downloadReportPdf(config: ReportTemplateConfig, data: ReportData, lang: string, filename: string): Promise<void> {
  const blob = await reportToPdfBlob(config, data, lang);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(filename || (lang === 'en' ? 'security-report' : 'informe-seguridad')).replace(/[^a-zA-Z0-9\-_]/g, '-')}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
