// Maqueta UN segmento de un informe en PDF (pdfmake, sin navegador ni
// servidor externo). Sólo la llama render-report con la service role: el
// informe se trocea para no pasar del límite de CPU por invocación y
// render-report une las partes (ver _shared/report-pdf.ts).
import pdfmake from 'npm:pdfmake@0.3.12';
import { buildReportPdfDocument, REPORT_PDF_FONTS } from '../_shared/report-pdf.ts';

pdfmake.setFonts(REPORT_PDF_FONTS);
// Todo lo que se dibuja llega en el cuerpo (imágenes ya en dataURL): nada de
// descargas ni lecturas de disco salvo las fuentes estándar de PDF.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((path: string) => /^(Helvetica|Courier)(-(Bold|Oblique|BoldOblique))?$/.test(path));

const MAX_BODY_BYTES = 8 * 1024 * 1024;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!serviceRoleKey || token !== serviceRoleKey) return json(401, { error: 'Unauthorized' });

  const declared = Number(req.headers.get('content-length') || '0');
  if (declared > MAX_BODY_BYTES) return json(413, { error: 'Payload too large' });

  try {
    const { config, data, meta, i18n, segment, assets, title } = await req.json();
    if (!config || !data || !meta || !i18n || !Array.isArray(segment?.items)) {
      return json(400, { error: 'Missing config, data, meta, i18n or segment' });
    }
    const doc = buildReportPdfDocument({ config, data, meta, i18n, segment, assets, title });
    const bytes: Uint8Array = await pdfmake.createPdf(doc).getBuffer();
    return new Response(bytes as unknown as BodyInit, { headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(bytes.length) } });
  } catch (error) {
    console.error('[RENDER-REPORT-PDF] Error:', error);
    return json(500, { error: (error as Error)?.message || 'PDF segment failed' });
  }
});
