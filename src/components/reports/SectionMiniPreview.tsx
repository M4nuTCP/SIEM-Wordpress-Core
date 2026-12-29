import { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { renderSectionHTML } from '@/utils/reportRenderer';
import type { ReportTemplateConfig, ReportData } from '@/types/reportTemplate';
import { getSampleReportData } from './sampleReportData';
import { Eye, ArrowsOut as Maximize2 } from "@phosphor-icons/react";
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useLanguage } from '@/contexts/LanguageContext';

interface SectionMiniPreviewProps {
  sectionId: string;
  config: ReportTemplateConfig;
  data?: ReportData;
  lang?: string;
}

const SECTION_SCALE: Record<string, number> = {
  kpis: 0.85,
  dailyActivity: 0.8,
  threatTypes: 0.7,
  updates: 0.65,
  part2Divider: 0.9,
  alerts: 0.6,
  blockedIPs: 0.6,
  mitigations: 0.6,
  severityChart: 0.8,
  conclusion: 0.85,
  uptime: 0.7,
  timeline: 0.65,
};

const SECTION_LABEL_KEYS: Record<string, string> = {
  kpis: 'smp.kpis',
  dailyActivity: 'smp.daily_activity',
  threatTypes: 'smp.threat_types',
  updates: 'smp.updates',
  part2Divider: 'smp.part2_divider',
  alerts: 'smp.alerts',
  blockedIPs: 'smp.blocked_ips',
  mitigations: 'smp.mitigations',
  severityChart: 'smp.severity_chart',
  conclusion: 'smp.conclusion',
  uptime: 'smp.uptime',
  timeline: 'smp.timeline',
};

function writeHtmlToIframe(iframe: HTMLIFrameElement, html: string): (() => number) | null {
  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) return null;
  doc.open();
  doc.write(html);
  doc.close();
  return () => doc.body?.scrollHeight || 200;
}

export default function SectionMiniPreview({ sectionId, config, data, lang = 'es' }: SectionMiniPreviewProps) {
  const { t } = useLanguage();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [realHeight, setRealHeight] = useState(200);
  const [modalHeight, setModalHeight] = useState(400);

  const reportData = data || getSampleReportData(lang);
  const scale = SECTION_SCALE[sectionId] || 0.75;
  const label = SECTION_LABEL_KEYS[sectionId] ? t(SECTION_LABEL_KEYS[sectionId]) : sectionId;

  const html = useMemo(
    () => renderSectionHTML(sectionId, config, reportData, lang),
    [sectionId, config, reportData, lang]
  );

  // Write to mini preview iframe
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !html) return;
    const getH = writeHtmlToIframe(iframe, html);
    if (!getH) return;
    const t1 = setTimeout(() => setRealHeight(getH()), 100);
    const t2 = setTimeout(() => setRealHeight(getH()), 300);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [html]);

  // Callback ref for modal iframe — writes content as soon as it mounts
  const modalIframeCallback = useCallback((iframe: HTMLIFrameElement | null) => {
    if (!iframe || !html) return;
    const getH = writeHtmlToIframe(iframe, html);
    if (!getH) return;
    setTimeout(() => setModalHeight(getH()), 100);
    setTimeout(() => setModalHeight(getH()), 400);
  }, [html]);

  if (!html) {
    return (
      <div className="flex items-center justify-center py-4 text-xs text-muted-foreground border border-dashed border-border rounded-lg bg-muted/20">
        <Eye className="h-3.5 w-3.5 mr-1.5 opacity-50" />
        {t('smp.no_content')}
      </div>
    );
  }

  const scaledHeight = Math.ceil(realHeight * scale);

  return (
    <>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground uppercase tracking-wide font-medium">
            <Eye className="h-3 w-3" />
            {t('rpf.preview')}
          </div>
          <button
            onClick={() => setModalOpen(true)}
            className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
          >
            <Maximize2 className="h-3 w-3" />
            {t('smp.enlarge')}
          </button>
        </div>
        <div
          className="rounded-lg border border-border bg-white overflow-hidden shadow-sm relative cursor-pointer group"
          style={{ height: scaledHeight }}
          onClick={() => setModalOpen(true)}
        >
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/5 transition-colors z-10 flex items-center justify-center">
            <Maximize2 className="h-5 w-5 text-muted-foreground opacity-0 group-hover:opacity-60 transition-opacity" />
          </div>
          <iframe
            ref={iframeRef}
            className="border-0 pointer-events-none absolute top-0 left-0"
            style={{
              width: `${Math.ceil(100 / scale)}%`,
              height: realHeight,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              overflow: 'hidden',
            }}
            sandbox="allow-same-origin"
            scrolling="no"
            title={`${t('rpf.preview')}: ${label}`}
          />
        </div>
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-5xl w-[95vw] max-h-[90vh] p-0 gap-0 overflow-hidden" aria-describedby={undefined}>
          <DialogTitle className="sr-only">{label}</DialogTitle>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/30">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm font-medium">{label}</span>
              <span className="text-[10px] text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{t('te.sample_data')}</span>
            </div>
          </div>
          <div className="overflow-auto bg-white" style={{ maxHeight: 'calc(90vh - 52px)' }}>
            {modalOpen && (
              <iframe
                ref={modalIframeCallback}
                className="w-full border-0"
                style={{ height: Math.max(modalHeight, 200) }}
                sandbox="allow-same-origin"
                scrolling="no"
                title={`${t('smp.enlarged_preview')}: ${label}`}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
