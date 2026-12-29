import { useState, useRef, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { ReportTemplate } from "@/types/reports";
import { ReportTemplateConfig, isNewTemplateConfig, getDefaultConfigForLanguage } from "@/types/reportTemplate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ArrowLeft, ArrowRight, FloppyDisk as Save, Eye, EyeSlash as EyeOff, Upload, X, CircleNotch as Loader2, CaretUp as ChevronUp, CaretDown as ChevronDown, Check, ChartBar as BarChart3, Shield, GearSix as Settings2, Prohibit as Ban, FileText, DotsSixVertical as GripVertical, ArrowUp as MoveUp, ArrowDown as MoveDown, ChartPie as PieChart, FileText as FileCheck, Pulse as Activity, Clock, ArrowLineUp as ArrowUpFromLine, ArrowLineDown as ArrowDownFromLine } from "@phosphor-icons/react";
import ReportPreviewFrame from "./ReportPreviewFrame";
import SectionMiniPreview from "./SectionMiniPreview";
import { SIEMWP_LOGO_DATA_URI } from "@/utils/siemwpBranding";
import { useLanguage } from "@/contexts/LanguageContext";

interface TemplateEditorProps {
  template: ReportTemplate | null;
  onSave: (data: Partial<ReportTemplate>) => Promise<void>;
  onCancel: () => void;
}

function getConfig(template: ReportTemplate | null, initialLang: string): ReportTemplateConfig {
  if (template?.sections && isNewTemplateConfig(template.sections)) {
    const saved = template.sections as unknown as ReportTemplateConfig;
    const defaults = getDefaultConfigForLanguage(template.language || initialLang);
    if (saved.threatTypes && saved.threatTypes.showDescription === undefined) {
      saved.threatTypes.showDescription = true;
    }
    if (saved.cover.whiteLabel === undefined) saved.cover.whiteLabel = true;
    if (!saved.severityChart) saved.severityChart = { visible: true };
    if (!saved.conclusion) saved.conclusion = { visible: true, text: defaults.conclusion.text };
    if (!saved.uptime) saved.uptime = { visible: true };
    if (!saved.timeline) saved.timeline = { visible: true, maxItems: 0 };
    if (!saved.part2Divider) saved.part2Divider = { ...defaults.part2Divider };
    const newPart1 = ['severityChart', 'conclusion', 'uptime'];
    newPart1.forEach(id => {
      if (!saved.sectionOrder.part1.includes(id) && !saved.sectionOrder.part2.includes(id)) saved.sectionOrder.part1.push(id);
    });
    if (saved.sectionOrder.part1.includes('timeline')) {
      saved.sectionOrder.part1 = saved.sectionOrder.part1.filter(id => id !== 'timeline');
    }
    if (!saved.sectionOrder.part2.includes('timeline')) saved.sectionOrder.part2.push('timeline');
    if (!saved.sectionOrder.part2.includes('part2Divider')) saved.sectionOrder.part2.unshift('part2Divider');
    return saved;
  }
  const cfg = structuredClone(getDefaultConfigForLanguage(initialLang));
  if (template) {
    cfg.cover.bgColor = template.primary_color || cfg.cover.bgColor;
    cfg.cover.logo = template.logo_url || null;
    cfg.cover.agencyName = template.company_name || cfg.cover.agencyName;
    cfg.cover.reportTitle = template.cover_title || cfg.cover.reportTitle;
    cfg.footer.brandName = template.company_name || cfg.footer.brandName;
  }
  return cfg;
}

const STEPS = [
  { id: 'info', labelKey: 'te.info', num: 1 },
  { id: 'cover', labelKey: 'te.cover', num: 2 },
  { id: 'sections', labelKey: 'te.sections', num: 3 },
  { id: 'footer', labelKey: 'te.footer_step', num: 4 },
] as const;

type StepId = typeof STEPS[number]['id'];

const SECTION_META = [
  { id: 'kpis', labelKey: 'kpis', descKey: 'kpis_desc', icon: BarChart3, part: 'part1' as const },
  { id: 'severityChart', labelKey: 'severityChart', descKey: 'severityChart_desc', icon: PieChart, part: 'part1' as const },
  { id: 'dailyActivity', labelKey: 'dailyActivity', descKey: 'dailyActivity_desc', icon: BarChart3, part: 'part1' as const },
  { id: 'uptime', labelKey: 'uptime', descKey: 'uptime_desc', icon: Activity, part: 'part1' as const },
  { id: 'threatTypes', labelKey: 'threatTypes', descKey: 'threatTypes_desc', icon: Shield, part: 'part1' as const },
  { id: 'conclusion', labelKey: 'conclusion', descKey: 'conclusion_desc', icon: FileCheck, part: 'part1' as const },
  { id: 'part2Divider', labelKey: 'part2Divider', descKey: 'part2Divider_desc', icon: FileText, part: 'part2' as const },
  { id: 'alerts', labelKey: 'alerts', descKey: 'alerts_desc', icon: Shield, part: 'part2' as const },
  { id: 'blockedIPs', labelKey: 'blockedIPs', descKey: 'blockedIPs_desc', icon: Ban, part: 'part2' as const },
  { id: 'timeline', labelKey: 'timeline', descKey: 'timeline_desc', icon: Clock, part: 'part2' as const },
];

// Translations for section labels and descriptions (used inside component)
const SECTION_LABELS: Record<string, { es: string; en: string }> = {
  kpis: { es: 'Resumen mensual (KPIs)', en: 'Monthly summary (KPIs)' },
  severityChart: { es: 'Gráfico de severidad', en: 'Severity chart' },
  dailyActivity: { es: 'Actividad por día', en: 'Daily activity' },
  uptime: { es: 'Días sin alertas críticas abiertas', en: 'Days without open critical alerts' },
  threatTypes: { es: 'Tipos de amenaza', en: 'Threat types' },
  conclusion: { es: 'Conclusión', en: 'Conclusion' },
  part2Divider: { es: 'Separador de sección', en: 'Section divider' },
  alerts: { es: 'Alertas detectadas', en: 'Detected alerts' },
  blockedIPs: { es: 'IPs bloqueadas', en: 'Blocked IPs' },
  timeline: { es: 'Línea temporal', en: 'Timeline' },
};

const SECTION_DESCS: Record<string, { es: string; en: string }> = {
  kpis: { es: '4 métricas clave del mes', en: '4 key metrics of the month' },
  severityChart: { es: 'Donut chart con distribución por severidad', en: 'Donut chart with severity distribution' },
  dailyActivity: { es: 'Gráfico de barras con la actividad diaria', en: 'Bar chart with daily activity' },
  uptime: { es: 'Qué días hubo alertas críticas abiertas y qué días no', en: 'Which days had open critical alerts and which did not' },
  threatTypes: { es: 'Alertas más frecuentes con descripción explicativa. Configura cuántas mostrar.', en: 'Most frequent alerts with description. Configure how many to show.' },
  conclusion: { es: 'Resumen editable con variables dinámicas', en: 'Editable summary with dynamic variables' },
  part2Divider: { es: 'Título y descripción entre la parte 1 y la parte 2', en: 'Title and description between part 1 and part 2' },
  alerts: { es: 'Tabla con alertas filtradas por severidad', en: 'Table with alerts filtered by severity' },
  blockedIPs: { es: 'Listado de IPs bloqueadas', en: 'List of blocked IPs' },
  timeline: { es: 'Cronología de los eventos más relevantes', en: 'Chronology of the most relevant events' },
};

export default function TemplateEditor({ template, onSave, onCancel }: TemplateEditorProps) {
  const [saving, setSaving] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [currentStep, setCurrentStep] = useState<StepId>('info');
  const [detailSection, setDetailSection] = useState<string | null>(null);
  const [dragState, setDragState] = useState<{ part: 'part1' | 'part2'; id: string } | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const { t, language: uiLang } = useLanguage();

  const isNewTemplate = !template;
  const initialLanguage = template?.language || uiLang || "es";

  const [name, setName] = useState(template?.name || "");
  const [description, setDescription] = useState(template?.description || "");
  const [language, setLanguageVal] = useState<string>(initialLanguage);
  const [config, setConfig] = useState<ReportTemplateConfig>(() => getConfig(template, initialLanguage));

  // Al cambiar el selector de idioma en una plantilla NUEVA (aún no guardada),
  // reemplazamos los textos prescritos de cover/footer/part2Divider que sigan
  // siendo los defaults del idioma anterior. Los campos ya editados por el
  // usuario se respetan. En plantillas ya guardadas no tocamos la config.
  const handleLanguageChange = useCallback((next: string) => {
    if (!isNewTemplate || language === next) {
      setLanguageVal(next);
      return;
    }
    const oldDefaults = getDefaultConfigForLanguage(language);
    const newDefaults = getDefaultConfigForLanguage(next);
    setConfig(current => ({
      ...current,
      cover: {
        ...current.cover,
        agencyName:     current.cover.agencyName     === oldDefaults.cover.agencyName     ? newDefaults.cover.agencyName     : current.cover.agencyName,
        agencySubtitle: current.cover.agencySubtitle === oldDefaults.cover.agencySubtitle ? newDefaults.cover.agencySubtitle : current.cover.agencySubtitle,
        reportTitle:    current.cover.reportTitle    === oldDefaults.cover.reportTitle    ? newDefaults.cover.reportTitle    : current.cover.reportTitle,
        reportLabel:    current.cover.reportLabel    === oldDefaults.cover.reportLabel    ? newDefaults.cover.reportLabel    : current.cover.reportLabel,
      },
      footer: {
        ...current.footer,
        brandName:  current.footer.brandName  === oldDefaults.footer.brandName  ? newDefaults.footer.brandName  : current.footer.brandName,
        disclaimer: current.footer.disclaimer === oldDefaults.footer.disclaimer ? newDefaults.footer.disclaimer : current.footer.disclaimer,
        lines: current.footer.lines.map((ln, i) => {
          if (i >= oldDefaults.footer.lines.length) return ln;
          if (ln !== oldDefaults.footer.lines[i]) return ln;
          return newDefaults.footer.lines[i] ?? ln;
        }),
      },
      part2Divider: {
        ...current.part2Divider,
        title: current.part2Divider.title === oldDefaults.part2Divider.title ? newDefaults.part2Divider.title : current.part2Divider.title,
        body:  current.part2Divider.body  === oldDefaults.part2Divider.body  ? newDefaults.part2Divider.body  : current.part2Divider.body,
      },
    }));
    setLanguageVal(next);
  }, [isNewTemplate, language]);

  const sectionLabel = (key: string) => SECTION_LABELS[key]?.[uiLang] || key;
  const sectionDesc = (key: string) => SECTION_DESCS[key]?.[uiLang] || key;

  const updateConfig = useCallback(<K extends keyof ReportTemplateConfig>(
    section: K,
    updates: Partial<ReportTemplateConfig[K]>
  ) => {
    setConfig(prev => ({
      ...prev,
      [section]: { ...prev[section], ...updates },
    }));
  }, []);

  const handleSave = async () => {
    if (!name.trim()) { toast.error(t('te.name_required_error')); return; }
    setSaving(true);
    try {
      // The updates section is not offered in the editor: always save it hidden.
      const sanitisedConfig: ReportTemplateConfig = {
        ...config,
        updates: { ...config.updates, visible: false },
      };
      await onSave({
        name,
        description,
        language,
        primary_color: config.cover.bgColor,
        logo_url: config.cover.logo || null,
        company_name: config.cover.agencyName,
        cover_title: config.cover.reportTitle,
        cover_subtitle: config.cover.reportLabel,
        footer_text: config.footer.brandName,
        sections: sanitisedConfig as any,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) { toast.error(t('te.max_2mb')); return; }
    setUploadingLogo(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error(t('te.not_authenticated'));
      const ext = file.name.split('.').pop() || 'png';
      const path = `logos/${user.id}/${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from('public-assets').upload(path, file, { upsert: true });
      if (error) throw error;
      const { data: urlData } = supabase.storage.from('public-assets').getPublicUrl(path);
      updateConfig('cover', { logo: urlData.publicUrl });
      toast.success(t('te.logo_uploaded'));
    } catch {
      toast.error(t('te.logo_error'));
    } finally {
      setUploadingLogo(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const toggleColumn = (section: 'alerts' | 'blockedIPs' | 'mitigations', col: string) => {
    setConfig(prev => ({
      ...prev,
      [section]: {
        ...prev[section],
        columns: { ...prev[section].columns, [col]: !prev[section].columns[col as keyof typeof prev[typeof section]['columns']] },
      },
    }));
  };

  const isSectionVisible = (id: string): boolean => {
    switch (id) {
      case 'kpis': return config.kpis.visible;
      case 'dailyActivity': return config.dailyActivity.visible;
      case 'threatTypes': return config.threatTypes.visible;
      case 'part2Divider': return config.part2Divider.visible;
      case 'alerts': return config.alerts.visible;
      case 'blockedIPs': return config.blockedIPs.visible;
      case 'mitigations': return config.mitigations.visible;
      case 'severityChart': return config.severityChart?.visible ?? true;
      case 'conclusion': return config.conclusion?.visible ?? true;
      case 'uptime': return config.uptime?.visible ?? true;
      case 'timeline': return config.timeline?.visible ?? true;
      default: return false;
    }
  };

  const toggleSectionVisible = (id: string) => {
    const map: Record<string, keyof ReportTemplateConfig> = {
      kpis: 'kpis', dailyActivity: 'dailyActivity', threatTypes: 'threatTypes',
      part2Divider: 'part2Divider', alerts: 'alerts',
      blockedIPs: 'blockedIPs', mitigations: 'mitigations',
      severityChart: 'severityChart', conclusion: 'conclusion',
      uptime: 'uptime', timeline: 'timeline',
    };
    const key = map[id];
    if (!key) return;
    const current = (config[key] as any).visible;
    updateConfig(key, { visible: !current } as any);
  };

  const moveSectionInPart = (part: 'part1' | 'part2', sectionId: string, direction: 'up' | 'down') => {
    setConfig(prev => {
      const order = [...prev.sectionOrder[part]];
      const idx = order.indexOf(sectionId);
      if (idx === -1) return prev;
      // Jump over stored sections that the editor does not show.
      const step = direction === 'up' ? -1 : 1;
      let swapIdx = idx + step;
      while (order[swapIdx] && !SECTION_META.some(s => s.id === order[swapIdx])) swapIdx += step;
      if (swapIdx < 0 || swapIdx >= order.length) return prev;
      [order[idx], order[swapIdx]] = [order[swapIdx], order[idx]];
      return { ...prev, sectionOrder: { ...prev.sectionOrder, [part]: order } };
    });
  };

  const moveSectionToPart = (fromPart: 'part1' | 'part2', sectionId: string) => {
    if (sectionId === 'part2Divider') return;
    const toPart = fromPart === 'part1' ? 'part2' : 'part1';
    setConfig(prev => {
      const fromOrder = prev.sectionOrder[fromPart].filter(id => id !== sectionId);
      const toOrder = [...prev.sectionOrder[toPart], sectionId];
      return { ...prev, sectionOrder: { ...prev.sectionOrder, [fromPart]: fromOrder, [toPart]: toOrder } };
    });
  };

  const handleDragStart = (part: 'part1' | 'part2', sectionId: string) => {
    setDragState({ part, id: sectionId });
  };

  const handleDragOver = (e: React.DragEvent, sectionId: string) => {
    e.preventDefault();
    setDragOverId(sectionId);
  };

  const handleDrop = (e: React.DragEvent, part: 'part1' | 'part2', targetId: string) => {
    e.preventDefault();
    if (!dragState || dragState.id === targetId) {
      setDragState(null);
      setDragOverId(null);
      return;
    }
    if (dragState.id === 'part2Divider' && part === 'part1') {
      setDragState(null);
      setDragOverId(null);
      return;
    }
    setConfig(prev => {
      if (dragState.part === part) {
        const order = [...prev.sectionOrder[part]];
        const fromIdx = order.indexOf(dragState.id);
        const toIdx = order.indexOf(targetId);
        if (fromIdx === -1 || toIdx === -1) return prev;
        order.splice(fromIdx, 1);
        order.splice(toIdx, 0, dragState.id);
        return { ...prev, sectionOrder: { ...prev.sectionOrder, [part]: order } };
      } else {
        const fromOrder = prev.sectionOrder[dragState.part].filter(id => id !== dragState.id);
        const toOrder = [...prev.sectionOrder[part]];
        const toIdx = toOrder.indexOf(targetId);
        if (toIdx === -1) {
          toOrder.push(dragState.id);
        } else {
          toOrder.splice(toIdx, 0, dragState.id);
        }
        return { ...prev, sectionOrder: { ...prev.sectionOrder, [dragState.part]: fromOrder, [part]: toOrder } };
      }
    });
    setDragState(null);
    setDragOverId(null);
  };

  const handleDragEnd = () => {
    setDragState(null);
    setDragOverId(null);
  };

  const getOrderedSectionsForPart = (part: 'part1' | 'part2') => {
    const order = config.sectionOrder[part];
    const ordered = order
      .map(id => SECTION_META.find(s => s.id === id))
      .filter(Boolean) as typeof SECTION_META;
    return ordered;
  };

  const enabledSections = SECTION_META.filter(s => isSectionVisible(s.id));

  const stepIndex = STEPS.findIndex(s => s.id === currentStep);
  const canNext = stepIndex < STEPS.length - 1;
  const canPrev = stepIndex > 0;

  const goNext = () => {
    if (currentStep === 'info' && !name.trim()) {
      toast.error(t('te.name_required_step'));
      return;
    }
    if (canNext) setCurrentStep(STEPS[stepIndex + 1].id);
  };
  const goPrev = () => { if (canPrev) setCurrentStep(STEPS[stepIndex - 1].id); };

  if (showPreview) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setShowPreview(false)} className="h-8 w-8">
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <h2 className="text-sm font-semibold text-foreground">{t('te.preview_title')}</h2>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-[10px]">{t('te.sample_data')}</Badge>
            <Button variant="outline" size="sm" onClick={() => setShowPreview(false)} className="gap-1.5">
              <EyeOff className="h-3.5 w-3.5" />
              {t('te.close_preview')}
            </Button>
          </div>
        </div>
        <ReportPreviewFrame config={config} lang={language} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={onCancel} className="h-8 w-8">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h2 className="text-sm font-semibold text-foreground">
            {template ? t('te.edit_template') : t('te.new_template')}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowPreview(true)} className="gap-1.5">
            <Eye className="h-3.5 w-3.5" />
            {t('te.preview')}
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving || !name.trim()} className="gap-1.5">
            <Save className="h-3.5 w-3.5" />
            {saving ? t('te.saving') : t('te.save')}
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-1">
        {STEPS.map((step, i) => {
          const isActive = step.id === currentStep;
          const isPast = i < stepIndex;
          return (
            <button
              key={step.id}
              onClick={() => {
                if (step.id === 'info' || name.trim()) setCurrentStep(step.id);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-primary text-primary-foreground'
                  : isPast
                    ? 'bg-primary/10 text-primary'
                    : 'bg-muted text-muted-foreground'
              }`}
            >
              {isPast ? <Check className="h-3 w-3" /> : <span className="tabular-nums">{step.num}</span>}
              <span className="hidden sm:inline">{t(step.labelKey)}</span>
            </button>
          );
        })}
      </div>

      <div className="min-h-[400px]">
        {currentStep === 'info' && (
          <div className="max-w-xl space-y-4">
            <div>
              <h3 className="text-base font-semibold mb-1">{t('te.template_info')}</h3>
              <p className="text-xs text-muted-foreground">{t('te.template_info_desc')}</p>
            </div>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">{t('te.name_required')}</Label>
                <Input value={name} onChange={e => setName(e.target.value)} placeholder={t('te.name_placeholder')} autoFocus />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t('te.internal_desc')}</Label>
                <Input value={description} onChange={e => setDescription(e.target.value)} placeholder={t('te.internal_desc_ph')} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t('te.report_language')}</Label>
                <Select value={language} onValueChange={handleLanguageChange}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="es">Español</SelectItem>
                    <SelectItem value="en">English</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}

        {currentStep === 'cover' && (
          <div className="max-w-xl space-y-4">
            <div>
              <h3 className="text-base font-semibold mb-1">{t('te.cover_title')}</h3>
              <p className="text-xs text-muted-foreground">{t('te.cover_desc')}</p>
            </div>

            <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleLogoUpload(f); }} />

            <div className="flex items-center justify-between rounded-lg border border-border p-3 bg-card">
              <div className="space-y-0.5 pr-4">
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-medium">{t('te.white_label')}</Label>
                </div>
                <p className="text-[10px] text-muted-foreground leading-relaxed">
                  {config.cover.whiteLabel !== false ? t('te.wl_on') : t('te.wl_off')}
                </p>
              </div>
              <Switch
                checked={config.cover.whiteLabel !== false}
                onCheckedChange={(checked) => updateConfig('cover', { whiteLabel: checked })}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.company_logo')}</Label>
              {config.cover.logo ? (
                <div className="flex items-center gap-2">
                  <img src={config.cover.logo} alt="Logo" className="h-8 w-auto max-w-[120px] object-contain" />
                  <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => updateConfig('cover', { logo: null })}>
                    <X className="h-3 w-3" />
                  </Button>
                  <button onClick={() => fileInputRef.current?.click()} className="text-[10px] text-muted-foreground hover:text-foreground transition-colors ml-1">
                    {t('te.change')}
                  </button>
                </div>
              ) : (
                <Button variant="outline" className="w-full h-10 border-dashed gap-2 text-xs" onClick={() => fileInputRef.current?.click()} disabled={uploadingLogo}>
                  {uploadingLogo ? <><Loader2 className="h-4 w-4 animate-spin" />{t('te.uploading')}</> : <><Upload className="h-4 w-4" />{t('te.upload_logo')}</>}
                </Button>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.bg_color')}</Label>
              <div className="flex items-center gap-2">
                <input type="color" value={config.cover.bgColor} onChange={e => updateConfig('cover', { bgColor: e.target.value })} className="w-9 h-9 rounded border border-border cursor-pointer" />
                <Input value={config.cover.bgColor} onChange={e => updateConfig('cover', { bgColor: e.target.value })} className="w-28 font-mono text-xs" />
              </div>
            </div>

            <Separator />

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">{t('te.company_name')}</Label>
                <Input value={config.cover.agencyName} onChange={e => updateConfig('cover', { agencyName: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t('te.subtitle')}</Label>
                <Input value={config.cover.agencySubtitle} onChange={e => updateConfig('cover', { agencySubtitle: e.target.value })} />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">{t('te.report_title')}</Label>
                <Input value={config.cover.reportTitle} onChange={e => updateConfig('cover', { reportTitle: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t('te.top_label')}</Label>
                <Input value={config.cover.reportLabel} onChange={e => updateConfig('cover', { reportLabel: e.target.value })} />
              </div>
            </div>

            <div className="rounded-lg overflow-hidden border border-border relative" style={{ backgroundColor: config.cover.bgColor }}>
              <div className="p-6 text-center space-y-2">
                {config.cover.logo && <img src={config.cover.logo} alt="" className="h-8 mx-auto object-contain" />}
                <p className="text-[10px] text-white/60 uppercase tracking-wider">{config.cover.reportLabel}</p>
                <p className="text-sm font-bold text-white">{config.cover.reportTitle}</p>
                <p className="text-xs text-white/80">{config.cover.agencyName}</p>
                <p className="text-[10px] text-white/50">{config.cover.agencySubtitle}</p>
              </div>
              {config.cover.whiteLabel === false && (
                <div className="absolute top-2 right-3 flex items-center gap-1.5">
                  <img src={SIEMWP_LOGO_DATA_URI} alt="SIEM WordPress" className="h-5 w-auto" />
                  <span className="text-[8px] text-white/90 font-bold">Powered by SIEM WordPress</span>
                </div>
              )}
            </div>
          </div>
        )}

        {currentStep === 'sections' && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-semibold mb-1">{t('te.sections_title')}</h3>
              <p className="text-xs text-muted-foreground">{t('te.sections_desc')}</p>
            </div>

            {(['part1', 'part2'] as const).map(part => {
              const partLabel = part === 'part1' ? t('te.part1') : t('te.part2');
              const orderedSections = getOrderedSectionsForPart(part);

              return (
                <div key={part} className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-foreground">{partLabel}</p>
                  <div className="space-y-1.5">
                    {orderedSections.map((section, idx) => {
                      const active = isSectionVisible(section.id);
                      const isFirst = idx === 0;
                      const isLast = idx === orderedSections.length - 1;
                      const isOpen = detailSection === section.id;
                      const hasDetail = ['kpis', 'dailyActivity', 'threatTypes', 'alerts', 'blockedIPs', 'conclusion', 'timeline', 'part2Divider'].includes(section.id);
                      return (
                        <div
                          key={section.id}
                          draggable
                          onDragStart={() => handleDragStart(part, section.id)}
                          onDragOver={(e) => handleDragOver(e, section.id)}
                          onDrop={(e) => handleDrop(e, part, section.id)}
                          onDragEnd={handleDragEnd}
                          className={`rounded-lg border transition-all ${
                            active
                              ? 'border-primary/40 bg-primary/5'
                              : 'border-border bg-card/60'
                          } ${dragOverId === section.id ? 'ring-2 ring-primary/50' : ''} ${dragState?.id === section.id ? 'opacity-40' : ''}`}
                        >
                          <div className="flex items-center gap-2 p-2.5">
                            <div className="shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground/50 hover:text-muted-foreground transition-colors">
                              <GripVertical className="h-4 w-4" />
                            </div>

                            <button
                              onClick={() => toggleSectionVisible(section.id)}
                              className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                            >
                              <div className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                                active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                              }`}>
                                <section.icon className="h-3.5 w-3.5" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-medium leading-tight flex items-center gap-1.5">
                                  {sectionLabel(section.id)}
                                </p>
                                <p className="text-[10px] text-muted-foreground truncate">{sectionDesc(section.id)}</p>
                              </div>
                              {active && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                            </button>

                            {active && hasDetail && (
                              <button
                                onClick={() => setDetailSection(isOpen ? null : section.id)}
                                className={`p-1.5 rounded-md transition-colors shrink-0 ${isOpen ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
                                title={uiLang === 'es' ? 'Configurar sección' : 'Configure section'}
                              >
                                <Settings2 className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {section.id !== 'part2Divider' && (
                              <button
                                onClick={() => moveSectionToPart(part, section.id)}
                                className="p-1 rounded hover:bg-muted transition-colors shrink-0"
                                title={part === 'part1' ? t('te.move_part2') : t('te.move_part1')}
                              >
                                {part === 'part1'
                                  ? <ArrowDownFromLine className="h-3.5 w-3.5 text-muted-foreground" />
                                  : <ArrowUpFromLine className="h-3.5 w-3.5 text-muted-foreground" />
                                }
                              </button>
                            )}

                            <div className="flex flex-col gap-0.5 shrink-0">
                              <button
                                onClick={() => moveSectionInPart(part, section.id, 'up')}
                                disabled={isFirst}
                                className="p-0.5 rounded hover:bg-muted disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
                              >
                                <MoveUp className="h-3 w-3 text-muted-foreground" />
                              </button>
                              <button
                                onClick={() => moveSectionInPart(part, section.id, 'down')}
                                disabled={isLast}
                                className="p-0.5 rounded hover:bg-muted disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
                              >
                                <MoveDown className="h-3 w-3 text-muted-foreground" />
                              </button>
                            </div>
                          </div>

                          {active && isOpen && (
                            <div className="px-3 pb-3 pt-1 border-t border-border/50 space-y-3">
                              {renderSectionDetail(section.id)}
                              <SectionMiniPreview sectionId={section.id} config={config} lang={language} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {enabledSections.length === 0 && (
              <p className="text-xs text-muted-foreground text-center py-4">{t('te.select_section')}</p>
            )}
          </div>
        )}

        {currentStep === 'footer' && (
          <div className="max-w-xl space-y-4">
            <div>
              <h3 className="text-base font-semibold mb-1">{t('te.footer_title')}</h3>
              <p className="text-xs text-muted-foreground">{t('te.footer_desc')}</p>
            </div>

            <div className="flex items-center justify-between">
              <Label className="text-xs">{t('te.show_footer')}</Label>
              <Switch checked={config.footer.visible} onCheckedChange={v => updateConfig('footer', { visible: v })} />
            </div>

            {config.footer.visible && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('te.brand_name')}</Label>
                  <Input value={config.footer.brandName} onChange={e => updateConfig('footer', { brandName: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('te.info_lines')}</Label>
                  <p className="text-[10px] text-muted-foreground">{t('te.info_lines_desc')} {'{date}'}, {'{nextReportDate}'}</p>
                  <Textarea value={config.footer.lines.join('\n')} onChange={e => updateConfig('footer', { lines: e.target.value.split('\n') })} rows={3} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('te.legal_notice')}</Label>
                  <Textarea value={config.footer.disclaimer} onChange={e => updateConfig('footer', { disclaimer: e.target.value })} rows={2} />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <Separator />
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={goPrev} disabled={!canPrev} className="gap-1.5">
          <ArrowLeft className="h-3.5 w-3.5" />
          {t('te.previous')}
        </Button>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {t('te.step_of')} {stepIndex + 1} {t('te.of')} {STEPS.length}
          </span>
        </div>
        {canNext ? (
          <Button size="sm" onClick={goNext} className="gap-1.5">
            {t('te.next')}
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <Button size="sm" onClick={handleSave} disabled={saving || !name.trim()} className="gap-1.5">
            <Save className="h-3.5 w-3.5" />
            {saving ? t('te.saving') : t('te.save_template')}
          </Button>
        )}
      </div>
    </div>
  );

  function renderSectionDetail(id: string) {
    switch (id) {
      case 'kpis':
        return (
          <div className="space-y-2">
            {config.kpis.items.map((item, idx) => (
              <div key={item.id} className="flex items-center gap-2 p-2 rounded border border-border bg-muted/20">
                <div className="flex flex-col gap-0.5">
                  <Button variant="ghost" size="icon" className="h-4 w-4" disabled={idx === 0}
                    onClick={() => {
                      const items = [...config.kpis.items];
                      [items[idx], items[idx - 1]] = [items[idx - 1], items[idx]];
                      updateConfig('kpis', { items });
                    }}>
                    <ChevronUp className="h-3 w-3" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-4 w-4" disabled={idx === config.kpis.items.length - 1}
                    onClick={() => {
                      const items = [...config.kpis.items];
                      [items[idx], items[idx + 1]] = [items[idx + 1], items[idx]];
                      updateConfig('kpis', { items });
                    }}>
                    <ChevronDown className="h-3 w-3" />
                  </Button>
                </div>
                <Switch checked={item.active} onCheckedChange={v => {
                  const items = config.kpis.items.map((i, j) => j === idx ? { ...i, active: v } : i);
                  updateConfig('kpis', { items });
                }} />
                <Input className="flex-1 h-7 text-xs" value={item.label} onChange={e => {
                  const items = config.kpis.items.map((i, j) => j === idx ? { ...i, label: e.target.value } : i);
                  updateConfig('kpis', { items });
                }} />
              </div>
            ))}
          </div>
        );

      case 'dailyActivity':
        return (
          <div className="space-y-1.5">
            <Label className="text-xs">{t('te.chart_note')}</Label>
            <Textarea value={config.dailyActivity.footerNote} onChange={e => updateConfig('dailyActivity', { footerNote: e.target.value })} placeholder={t('te.chart_note_ph')} rows={2} />
          </div>
        );

      case 'threatTypes':
        return (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.max_threats')}</Label>
              <Input type="number" min={3} max={8} value={config.threatTypes.maxItems} onChange={e => updateConfig('threatTypes', { maxItems: Math.min(8, Math.max(3, parseInt(e.target.value) || 6)) })} className="w-20 h-8" />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs cursor-pointer pb-1">
                <Switch checked={config.threatTypes.showDescription} onCheckedChange={v => updateConfig('threatTypes', { showDescription: v })} className="scale-75" />
                {t('te.show_description')}
              </label>
            </div>
          </div>
        );

      case 'part2Divider':
        return (
          <>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.title_label')}</Label>
              <Input value={config.part2Divider.title} onChange={e => updateConfig('part2Divider', { title: e.target.value })} className="h-8" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.text_label')}</Label>
              <Textarea value={config.part2Divider.body} onChange={e => updateConfig('part2Divider', { body: e.target.value })} rows={3} />
            </div>
          </>
        );

      case 'alerts':
        return (
          <>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.severity_filter')}</Label>
              <div className="flex flex-wrap gap-3">
                {([['critical', t('te.critical')], ['high', t('te.high')], ['medium', t('te.medium')], ['low', t('te.low')], ['info', 'Info']] as const).map(([sev, label]) => (
                  <label key={sev} className="flex items-center gap-2 text-xs cursor-pointer">
                    <Switch checked={config.alerts.severityFilter.includes(sev as any)} onCheckedChange={v => {
                      const f = v ? [...config.alerts.severityFilter, sev] : config.alerts.severityFilter.filter(s => s !== sev);
                      updateConfig('alerts', { severityFilter: f as any });
                    }} className="scale-75" />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.visible_columns')}</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {([['severity', t('te.severity_col')], ['domain', t('te.domain_col')], ['description', t('te.description_col')], ['ip', t('te.ip_col')], ['date', t('te.date_col')], ['status', t('te.status_col')]] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-xs cursor-pointer">
                    <Switch checked={config.alerts.columns[key]} onCheckedChange={() => toggleColumn('alerts', key)} className="scale-75" />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          </>
        );

      case 'blockedIPs':
        return (
          <>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Switch checked={config.blockedIPs.showStatStrip} onCheckedChange={v => updateConfig('blockedIPs', { showStatStrip: v })} className="scale-75" />
              {t('te.show_stats')}
            </label>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.visible_columns')}</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {([['ip', t('te.ip')], ['reason', t('te.reason')], ['duration', t('te.duration')], ['blockedAt', t('te.blocked_at')], ['expires', t('te.expires')], ['site', t('te.site')], ['status', t('te.status_col')]] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-xs cursor-pointer">
                    <Switch checked={config.blockedIPs.columns[key]} onCheckedChange={() => toggleColumn('blockedIPs', key)} className="scale-75" />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          </>
        );

      case 'mitigations':
        return (
          <>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Switch checked={config.mitigations.showStatStrip} onCheckedChange={v => updateConfig('mitigations', { showStatStrip: v })} className="scale-75" />
              {t('te.show_stats')}
            </label>
            <div className="space-y-1.5">
              <Label className="text-xs">{t('te.visible_columns')}</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {([['ip', t('te.ip')], ['action', t('te.action_col')], ['reason', t('te.reason')], ['site', t('te.site')], ['date', t('te.date_col')]] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-xs cursor-pointer">
                    <Switch checked={config.mitigations.columns[key]} onCheckedChange={() => toggleColumn('mitigations', key)} className="scale-75" />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          </>
        );

      case 'conclusion':
        return (
          <div className="space-y-1.5">
            <Label className="text-xs">{t('te.conclusion_text')}</Label>
            <p className="text-[10px] text-muted-foreground">
              {uiLang === 'es' ? 'Variables disponibles:' : 'Available variables:'} {'{numero_alertas}'}, {'{ips_bloqueadas}'}, {'{ataques_bloqueados}'}, {'{alertas_resueltas}'}, {'{sitios_monitorizados}'}
            </p>
            <Textarea
              value={config.conclusion?.text || ''}
              onChange={e => updateConfig('conclusion', { text: e.target.value })}
              rows={4}
              placeholder={t('te.conclusion_ph')}
            />
          </div>
        );

      case 'timeline': {
        const showAll = (config.timeline?.maxItems || 0) === 0;
        return (
          <div className="space-y-2">
            <Label className="text-xs">{t('te.event_count')}</Label>
            <Select value={showAll ? 'all' : 'limit'} onValueChange={v => {
              if (v === 'all') updateConfig('timeline', { maxItems: 0 });
              else updateConfig('timeline', { maxItems: 8 });
            }}>
              <SelectTrigger className="w-48 h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('te.all_events')}</SelectItem>
                <SelectItem value="limit">{t('te.limit_number')}</SelectItem>
              </SelectContent>
            </Select>
            {!showAll && (
              <Input
                type="number"
                min={3}
                max={50}
                value={config.timeline?.maxItems || 8}
                onChange={e => updateConfig('timeline', { maxItems: Math.min(50, Math.max(3, parseInt(e.target.value) || 8)) })}
                className="w-20 h-8"
              />
            )}
          </div>
        );
      }

      default:
        return null;
    }
  }
}