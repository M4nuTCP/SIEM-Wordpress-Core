import { useEffect, useRef, useState, useMemo } from 'react';
import { renderReportHTML } from '@/utils/reportRenderer';
import type { ReportTemplateConfig, ReportData } from '@/types/reportTemplate';
import { getSampleReportData } from './sampleReportData';
import { Button } from '@/components/ui/button';
import { Download, CircleNotch as Loader2 } from "@phosphor-icons/react";
import { downloadReportPdf } from '@/utils/reportPdfBrowser';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';

interface ReportPreviewFrameProps {
  config: ReportTemplateConfig;
  data?: ReportData;
  lang?: string;
  className?: string;
}

export default function ReportPreviewFrame({ config, data, lang = 'es', className = '' }: ReportPreviewFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [iframeHeight, setIframeHeight] = useState(800);
  const [downloading, setDownloading] = useState(false);
  const { t } = useLanguage();

  const reportData = data || getSampleReportData(lang);

  const html = useMemo(() => renderReportHTML(config, reportData, lang), [config, reportData, lang]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) return;

    doc.open();
    doc.write(html);
    doc.close();

    const timer = setTimeout(() => {
      const body = doc.body;
      if (body) {
        setIframeHeight(body.scrollHeight);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [html]);

  const handleDownload = async () => {
    try {
      setDownloading(true);
      const filename = `${lang === 'en' ? 'sample-report' : 'ejemplo-informe'}-${config.cover.agencyName || 'siemwp'}`.replace(/\s+/g, '-').toLowerCase();
      // PDF built in the browser with the same renderer as the server reports.
      await downloadReportPdf(config, reportData, lang, filename);
      toast.success(t('rpf.pdf_downloaded'));
    } catch (err: any) {
      toast.error(err.message || t('rpf.pdf_error'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className={`bg-muted/30 rounded-lg border border-border overflow-hidden ${className}`}>
      <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted/50">
        <span className="text-sm font-medium text-muted-foreground">{t('rpf.preview')}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={handleDownload}
          disabled={downloading}
          className="gap-2"
        >
          {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {downloading ? t('rpf.generating') : t('rpf.download_pdf')}
        </Button>
      </div>
      <div className="overflow-auto max-h-[calc(100vh-240px)]">
        <iframe
          ref={iframeRef}
          className="w-full border-0"
          style={{ height: iframeHeight, minHeight: 600 }}
          sandbox="allow-same-origin"
          title={t('rpf.report_preview')}
        />
      </div>
    </div>
  );
}
