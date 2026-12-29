import { useState } from "react";
import { useReportTemplates } from "@/hooks/useReportTemplates";
import { useReportHistory } from "@/hooks/useReportHistory";
import { useSites } from "@/hooks/useSites";
import { isNewTemplateConfig, ReportTemplateConfig, getDefaultConfigForLanguage } from "@/types/reportTemplate";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from
"@/components/ui/alert-dialog";
import { Play, CircleNotch as Loader2, Layout as LayoutTemplate, Download, FloppyDisk as Save, DotsThreeVertical as MoreVertical, Trash as Trash2, MagnifyingGlass as Search, CheckCircle, XCircle, Clock, Archive, CaretUpDown as ChevronsUpDown, Check } from "@phosphor-icons/react";
import { toast } from "sonner";
import { reportService } from "@/services/ReportService";
import { format, subDays, subMonths } from "date-fns";
import { es, enUS } from "date-fns/locale";

import { supabase } from "@/integrations/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useLanguage } from "@/contexts/LanguageContext";

export default function ReportGenerator() {
  const { templates, loading: loadingTemplates } = useReportTemplates();
  const { history, loading: loadingHistory, deleteReport, refetch } = useReportHistory();
  const { sites } = useSites();
  const [templateId, setTemplateId] = useState<string>("");
  const [selectedSiteIds, setSelectedSiteIds] = useState<string[]>([]);
  const [periodPreset, setPeriodPreset] = useState<string>("30d");
  const [dateStart, setDateStart] = useState(format(subDays(new Date(), 30), "yyyy-MM-dd"));
  const [dateEnd, setDateEnd] = useState(format(new Date(), "yyyy-MM-dd"));
  const [generating, setGenerating] = useState(false);
  const [outputFormat, setOutputFormat] = useState<'pdf' | 'html'>('pdf');
  const [subTab, setSubTab] = useState<"generate" | "saved">("generate");
  const [searchHistory, setSearchHistory] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [reportName, setReportName] = useState("");
  const { t, language } = useLanguage();
  const loc = language === 'es' ? es : enUS;

  const selectedTemplate = templates.find((t) => t.id === templateId);

  const handlePeriodChange = (preset: string) => {
    setPeriodPreset(preset);
    const now = new Date();
    switch (preset) {
      case "last_7d":
        setDateStart(format(subDays(now, 7), "yyyy-MM-dd"));
        setDateEnd(format(now, "yyyy-MM-dd"));
        break;
      case "30d":
        setDateStart(format(subDays(now, 30), "yyyy-MM-dd"));
        setDateEnd(format(now, "yyyy-MM-dd"));
        break;
      case "last_quarter":
        setDateStart(format(subMonths(now, 3), "yyyy-MM-dd"));
        setDateEnd(format(now, "yyyy-MM-dd"));
        break;
    }
  };

  const doGenerate = async (saveToHistory: boolean) => {
    if (!selectedTemplate) {
      toast.error(t('rg.select_template'));
      return;
    }

    setGenerating(true);
    try {
      const sitesFilter = selectedSiteIds.length > 0 ? selectedSiteIds : undefined;
      const selectedSites = selectedSiteIds.length > 0 ?
      selectedSiteIds.map((id) => sites?.find((s) => s.id === id)?.domain || '').filter(Boolean) :
      sites?.map((s) => s.domain) || [];

      const fileLabel = selectedSites.length === 1 ? selectedSites[0] : selectedSites.length > 1 ? 'multi' : 'all';
      const defaultName = `siemwp-report-${fileLabel}-${format(new Date(dateStart), 'MMM-yyyy')}`;
      const reportFileName = reportName.trim() || defaultName;
      const periodStartIso = new Date(`${dateStart}T00:00:00.000Z`).toISOString();
      const periodEndIso = new Date(`${dateEnd}T23:59:59.999Z`).toISOString();

      const reportLanguage = (selectedTemplate.language || language) === 'es' ? 'es' : 'en';
      let templateConfig: ReportTemplateConfig;
      if (isNewTemplateConfig(selectedTemplate.sections)) {
        templateConfig = selectedTemplate.sections as unknown as ReportTemplateConfig;
      } else {
        const defaults = getDefaultConfigForLanguage(reportLanguage);
        templateConfig = {
          ...defaults,
          cover: {
            ...defaults.cover,
            bgColor: selectedTemplate.primary_color || defaults.cover.bgColor,
            logo: selectedTemplate.logo_url || null,
            agencyName: selectedTemplate.company_name || defaults.cover.agencyName,
            reportTitle: selectedTemplate.cover_title || defaults.cover.reportTitle,
            reportLabel: selectedTemplate.cover_subtitle || defaults.cover.reportLabel
          },
          footer: {
            ...defaults.footer,
            brandName: selectedTemplate.company_name || defaults.footer.brandName
          }
        };
      }

      // Force-disable sections marked as in-development so legacy templates
      // (saved before the flag existed) don't ship them to the renderer.
      templateConfig = {
        ...templateConfig,
        updates: { ...templateConfig.updates, visible: false },
      };

      toast.info(t('rg.generating_server'));

      const { data: renderResult, error: renderError } = await supabase.functions.invoke('render-report', {
        body: {
          user_id: (await supabase.auth.getUser()).data.user?.id,
          template_config: templateConfig,
          dateStart: periodStartIso,
          dateEnd: periodEndIso,
          siteIds: sitesFilter,
          clientName: selectedTemplate.company_name || undefined,
          filename: reportFileName,
          language: reportLanguage,
          format: outputFormat,
        }
      });

      if (renderError || !renderResult?.content) {
        throw new Error(renderResult?.error || renderError?.message || t('rg.server_error'));
      }

      const binaryStr = atob(renderResult.content);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);

      // Trust whatever the server says it returned — protects us if the
      // Edge Function hasn't been redeployed yet and still ships PDF for
      // every request: better fall back to a working PDF than write a
      // binary blob into an `.html` file.
      const serverContentType = String(renderResult.contentType || '').toLowerCase();
      const isHtmlResponse = serverContentType.includes('text/html');
      const blobMime = isHtmlResponse ? 'text/html;charset=utf-8' : 'application/pdf';
      const fileExt = isHtmlResponse ? 'html' : 'pdf';
      const blob = new Blob([bytes], { type: blobMime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${reportFileName}.${fileExt}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(isHtmlResponse ? t('rg.html_generated') : t('rg.pdf_generated'));

      if (saveToHistory) {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (user) {
            await supabase.from('report_history').insert({
              user_id: user.id,
              name: reportFileName,
              report_type: 'security',
              file_format: outputFormat,
              status: 'completed',
              generation_type: 'manual',
              template_id: selectedTemplate.id,
              period_start: periodStartIso,
              period_end: periodEndIso,
              date_range_start: periodStartIso,
              date_range_end: periodEndIso,
              sites_filter: selectedSiteIds.length > 0 ? selectedSiteIds : null,
              // El fichero no se sube a Storage: estos parámetros permiten
              // re-renderizar el informe al descargarlo desde el historial.
              parameters: {
                engine: 'render-report',
                user_id: user.id,
                template_config: templateConfig,
                dateStart: periodStartIso,
                dateEnd: periodEndIso,
                siteIds: sitesFilter ?? null,
                clientName: selectedTemplate.company_name || null,
                reportName: reportFileName,
                language: reportLanguage,
                format: outputFormat,
              }
            } as any);
            toast.success(t('rg.saved_history'));
            refetch();
          }
        } catch {
          toast.error(t('rg.save_error'));
        }
      }
    } catch (err: any) {
      toast.error(err.message || t('rg.generate_error'));
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (report: {id: string;name: string;file_format: string;download_url: string | null;}) => {
    try {
      let url = report.download_url;
      const isDirectUrl = !!url && /^https?:\/\//i.test(url);
      if (!isDirectUrl) {
        // Los informes guardados desde esta pantalla no suben fichero a
        // Storage: se re-renderizan con los parámetros guardados (mismo
        // patrón que el log de entregas). Los del SIEM sí van por Storage.
        const { data: row } = await supabase
          .from('report_history')
          .select('parameters')
          .eq('id', report.id)
          .maybeSingle();
        const params = (row as any)?.parameters;
        if (params?.engine === 'render-report') {
          const { data: renderResult, error: renderError } = await supabase.functions.invoke('render-report', {
            body: {
              user_id: params.user_id,
              template_config: params.template_config,
              dateStart: params.dateStart,
              dateEnd: params.dateEnd,
              siteIds: params.siteIds || undefined,
              clientName: params.clientName || undefined,
              filename: params.reportName || report.name,
              language: params.language === 'en' ? 'en' : 'es',
              format: params.format === 'html' ? 'html' : 'pdf',
            },
          });
          if (renderError || !renderResult?.content) {
            throw new Error(renderResult?.error || renderError?.message || t('rg.download_error'));
          }
          const binaryStr = atob(renderResult.content);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
          const isHtml = String(renderResult.contentType || '').toLowerCase().includes('text/html');
          const blob = new Blob([bytes], { type: isHtml ? 'text/html;charset=utf-8' : 'application/pdf' });
          const objUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = objUrl;
          a.download = `${report.name || 'report'}.${isHtml ? 'html' : 'pdf'}`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(objUrl);
          toast.success(t('rg.downloading'));
          return;
        }
        const data = await reportService.downloadExistingReport(report.id);
        url = data?.signedUrl || data?.signed_url || data?.download_url;
      }
      if (!url) {
        toast.error(t('rg.file_not_found'));
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = `${report.name || 'report'}.${report.file_format || 'pdf'}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast.success(t('rg.downloading'));
    } catch {
      toast.error(t('rg.download_error'));
    }
  };

  const handleDeleteReport = async () => {
    if (!deleteId) return;
    try {
      await deleteReport(deleteId);
      toast.success(t('rg.deleted'));
      setSelectedIds((prev) => {const n = new Set(prev);n.delete(deleteId);return n;});
    } catch {
      toast.error(t('rg.delete_error'));
    } finally {
      setDeleteId(null);
    }
  };

  const handleBulkDelete = async () => {
    setBulkDeleting(true);
    try {
      let deleted = 0;
      for (const id of selectedIds) {
        try {
          await deleteReport(id);
          deleted++;
        } catch {/* skip */}
      }
      toast.success(`${deleted} ${language === 'es' ? `informe${deleted !== 1 ? 's' : ''} eliminado${deleted !== 1 ? 's' : ''}` : `report${deleted !== 1 ? 's' : ''} deleted`}`);
      setSelectedIds(new Set());
      refetch();
    } catch {
      toast.error(t('rg.bulk_delete_error'));
    } finally {
      setBulkDeleting(false);
      setBulkDeleteOpen(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);else
      next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredHistory.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredHistory.map((r) => r.id)));
    }
  };

  const filteredHistory = history.filter((r) => {
    if ((r as any).generation_type === 'automated') return false;
    if (searchHistory && !r.name.toLowerCase().includes(searchHistory.toLowerCase())) return false;
    return true;
  });

  const statusBadge = (status: string) => {
    switch (status) {
      case 'completed':
        return <Badge variant="outline" className="text-[10px] gap-1 bg-green-50 text-green-700 border-green-200 dark:bg-green-950 dark:text-green-400 dark:border-green-800"><CheckCircle className="h-2.5 w-2.5" />{t('rht.completed')}</Badge>;
      case 'failed':
        return <Badge variant="outline" className="text-[10px] gap-1 bg-red-50 text-red-700 border-red-200 dark:bg-red-950 dark:text-red-400 dark:border-red-800"><XCircle className="h-2.5 w-2.5" />{t('rht.failed')}</Badge>;
      case 'generating':
        return <Badge variant="outline" className="text-[10px] gap-1"><Loader2 className="h-2.5 w-2.5 animate-spin" />{t('rht.generating')}</Badge>;
      default:
        return <Badge variant="outline" className="text-[10px] gap-1"><Clock className="h-2.5 w-2.5" />{t('rht.pending')}</Badge>;
    }
  };

  if (loadingTemplates) {
    return <LoadingSpinner size="sm" />;
  }

  const periodOptions = [
    { id: "last_7d", label: t('rg.7d') },
    { id: "30d", label: t('rg.30d') },
    { id: "last_quarter", label: t('rg.quarter') },
    { id: "custom", label: t('rg.custom') }
  ];

  return (
    <div className="space-y-4">
      <Tabs value={subTab} onValueChange={(v) => setSubTab(v as "generate" | "saved")}>
        <TabsList className="w-full grid grid-cols-2">
          <TabsTrigger value="generate" className="text-xs gap-1.5">
            <Play className="h-3.5 w-3.5" />
            {t('rg.generate_report')}
          </TabsTrigger>
          <TabsTrigger value="saved" className="text-xs gap-1.5">
            <Archive className="h-3.5 w-3.5" />
            {t('rg.saved_reports_tab')}
            {filteredHistory.length > 0 &&
            <Badge variant="secondary" className="ml-1 h-4 min-w-4 text-[9px] px-1">{filteredHistory.length}</Badge>
            }
          </TabsTrigger>
        </TabsList>

        <TabsContent value="generate" className="mt-4">
          {templates.length === 0 ?
          <Card className="flex flex-col items-center justify-center py-16 text-center">
              <LayoutTemplate className="h-10 w-10 text-muted-foreground mb-3" />
              <h3 className="text-sm font-semibold mb-1">{t('rg.need_template')}</h3>
              <p className="text-xs text-muted-foreground max-w-sm">
                {t('rg.need_template_desc')}
              </p>
            </Card> :

          <div className="grid gap-5 lg:grid-cols-3 items-stretch">
              <Card className="lg:col-span-2 overflow-hidden flex flex-col">
                  <CardHeader className="pb-4 border-b border-border/50">
                    <CardTitle className="text-sm font-semibold">{t('rg.config')}</CardTitle>
                  </CardHeader>
                  <CardContent className="p-5 space-y-5 flex-1">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-medium text-muted-foreground">{t('rg.report_name')}</Label>
                      <Input
                    value={reportName}
                    onChange={(e) => setReportName(e.target.value)}
                    placeholder={t('rg.report_name_placeholder')}
                    className="h-9" />
                  
                      <p className="text-[10px] text-muted-foreground">{"\n"}</p>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">{t('rg.template')}</Label>
                        <Select value={templateId} onValueChange={setTemplateId}>
                          <SelectTrigger className="h-9"><SelectValue placeholder={t('rg.select_template_ph')} /></SelectTrigger>
                          <SelectContent>
                            {templates.map((t) =>
                        <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                        )}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">{t('rg.sites')}</Label>
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button variant="outline" className="h-9 w-full justify-between text-sm font-normal">
                              <span className="truncate">
                                {selectedSiteIds.length === 0 ?
                            t('rg.all_sites') :
                            selectedSiteIds.length === 1 ?
                            sites?.find((s) => s.id === selectedSiteIds[0])?.domain || t('rg.one_site') :
                            `${selectedSiteIds.length} ${t('rg.sites_selected')}`}
                              </span>
                              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                            <div className="p-2 space-y-0.5 max-h-60 overflow-y-auto">
                              <button
                            type="button"
                            className="flex items-center gap-2 w-full rounded-sm px-2 py-1.5 text-sm hover:bg-muted transition-colors"
                            onClick={() => setSelectedSiteIds([])}>
                            
                                <div className={`h-4 w-4 rounded-sm border flex items-center justify-center ${selectedSiteIds.length === 0 ? 'bg-primary border-primary' : 'border-input'}`}>
                                  {selectedSiteIds.length === 0 && <Check className="h-3 w-3 text-primary-foreground" />}
                                </div>
                                {t('rg.all_sites')}
                              </button>
                              {(sites || []).map((s) => {
                            const checked = selectedSiteIds.includes(s.id);
                            return (
                              <button
                                key={s.id}
                                type="button"
                                className="flex items-center gap-2 w-full rounded-sm px-2 py-1.5 text-sm hover:bg-muted transition-colors"
                                onClick={() => {
                                  setSelectedSiteIds((prev) =>
                                  checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                                  );
                                }}>
                                
                                    <div className={`h-4 w-4 rounded-sm border flex items-center justify-center ${checked ? 'bg-primary border-primary' : 'border-input'}`}>
                                      {checked && <Check className="h-3 w-3 text-primary-foreground" />}
                                    </div>
                                    {s.domain}
                                  </button>);

                          })}
                            </div>
                          </PopoverContent>
                        </Popover>
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">{t('rg.period')}</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {periodOptions.map((p) =>
                      <Badge
                        key={p.id}
                        variant={periodPreset === p.id ? "default" : "outline"}
                        className="cursor-pointer text-[11px] px-2.5 py-0.5"
                        onClick={() => handlePeriodChange(p.id)}>
                        
                              {p.label}
                            </Badge>
                      )}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">{t('rg.output_format')}</Label>
                        <div className="flex gap-1.5">
                          {([['pdf', 'PDF'], ['html', 'HTML']] as const).map(([val, label]) =>
                      <Badge
                        key={val}
                        variant={outputFormat === val ? "default" : "outline"}
                        className="cursor-pointer text-[11px] px-2.5 py-0.5"
                        onClick={() => setOutputFormat(val)}>
                        
                              {label}
                            </Badge>
                      )}
                        </div>
                      </div>
                    </div>

                    {periodPreset === "custom" &&
                <div className="grid gap-4 md:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label className="text-xs font-medium text-muted-foreground">{t('rg.date_start')}</Label>
                          <Input type="date" value={dateStart} onChange={(e) => setDateStart(e.target.value)} className="h-9" />
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs font-medium text-muted-foreground">{t('rg.date_end')}</Label>
                          <Input type="date" value={dateEnd} onChange={(e) => setDateEnd(e.target.value)} className="h-9" />
                        </div>
                      </div>
                }
                  </CardContent>

                  <div className="p-5 pt-0 mt-auto space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <Button
                    onClick={() => doGenerate(false)}
                    disabled={!templateId || generating}
                    size="lg"
                    variant="outline"
                    className="w-full gap-2">
                    
                        {generating ?
                    <><Loader2 className="h-4 w-4 animate-spin" />{t('rg.generating')}</> :

                    <><Download className="h-4 w-4" />{t('rg.generate')}</>
                    }
                      </Button>
                      <Button
                    onClick={() => doGenerate(true)}
                    disabled={!templateId || generating}
                    size="lg"
                    className="w-full gap-2">
                    
                        {generating ?
                    <><Loader2 className="h-4 w-4 animate-spin" />{t('rg.generating')}</> :

                    <><Save className="h-4 w-4" />{t('rg.generate_save')}</>
                    }
                      </Button>
                    </div>
                  </div>
                </Card>

              <div className="flex flex-col">
                  <Card className="overflow-hidden flex-1 flex flex-col">
                    <CardHeader className="pb-3 border-b border-border/50">
                      <CardTitle className="text-sm font-semibold">{t('rg.summary')}</CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 space-y-0 flex-1 flex flex-col justify-center">
                      {[
                  { label: t('rg.name_label'), value: reportName.trim() || t('rg.automatic') },
                  { label: t('rg.template'), value: selectedTemplate?.name || '—' },
                  { label: t('rg.company'), value: selectedTemplate?.company_name || '—' },
                  { label: t('rg.language_label'), value: selectedTemplate ? selectedTemplate.language === 'es' ? t('rg.spanish') : 'English' : '—' },
                  { label: t('rg.period'), value: `${dateStart} → ${dateEnd}` },
                  { label: t('rg.format'), value: outputFormat.toUpperCase() }].
                  map((row, i) =>
                  <div key={row.label} className={`flex justify-between items-center py-2.5 ${i > 0 ? 'border-t border-border/40' : ''}`}>
                          <span className="text-xs text-muted-foreground">{row.label}</span>
                          <span className="text-xs font-medium text-right max-w-[60%] truncate">{row.value}</span>
                        </div>
                  )}
                      {selectedTemplate &&
                  <div className="flex justify-between items-center py-2.5 border-t border-border/40">
                          <span className="text-xs text-muted-foreground">{t('rg.cover_color')}</span>
                          <div className="w-6 h-6 rounded-md border border-border shadow-sm" style={{ backgroundColor: selectedTemplate.primary_color || '#0f172a' }} />
                        </div>
                  }
                      <div className="grid grid-cols-2 gap-3 pt-3 mt-1 border-t border-border/40">
                        <div className="flex flex-col items-center gap-2">
                          <span className="text-xs text-muted-foreground">{t('rg.logo')}</span>
                          {selectedTemplate?.logo_url ?
                      <div className="w-full flex items-center justify-center rounded-md bg-muted/50 p-3">
                              <img
                          src={selectedTemplate.logo_url}
                          alt={t('rg.logo_label')}
                          className="max-h-12 max-w-full object-contain" />
                        
                            </div> :

                      <div className="w-full flex items-center justify-center rounded-md bg-muted/50 p-3">
                              <span className="text-[11px] text-muted-foreground/60 italic">{t('rg.no_logo')}</span>
                            </div>
                      }
                        </div>
                        <div className="flex flex-col items-center gap-2">
                          <span className="text-xs text-muted-foreground">{t('ra.domains')}</span>
                          <div className="w-full rounded-md bg-muted/50 p-3 flex flex-col gap-1 overflow-y-auto max-h-24">
                            {selectedSiteIds.length === 0 ?
                        <span className="text-[11px] text-muted-foreground/60 italic text-center">{t('rg.all_sites')}</span> :

                        selectedSiteIds.map((id) => {
                          const domain = sites?.find((s) => s.id === id)?.domain;
                          return domain ?
                          <span key={id} className="text-[11px] font-medium truncate">{domain}</span> :
                          null;
                        })
                        }
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
              </div>
            </div>
          }
        </TabsContent>

        <TabsContent value="saved" className="mt-4">
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder={t('rg.search_saved')}
                  value={searchHistory}
                  onChange={(e) => setSearchHistory(e.target.value)}
                  className="pl-9 h-9" />
              </div>
              {selectedIds.size > 0 &&
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setBulkDeleteOpen(true)}
                className="h-9 gap-1.5 whitespace-nowrap">
                <Trash2 className="h-3.5 w-3.5" />
                {t('rht.delete')} ({selectedIds.size})
              </Button>
              }
            </div>

            {loadingHistory ?
            <div className="space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-48 w-full" />
              </div> :
            filteredHistory.length === 0 ?
            <Card className="flex flex-col items-center justify-center py-12 text-center">
                <Archive className="h-10 w-10 text-muted-foreground mb-3" />
                <h3 className="text-sm font-semibold">{t('rg.no_saved')}</h3>
                <p className="text-xs text-muted-foreground max-w-sm">
                  {t('rg.no_saved_desc')}
                </p>
              </Card> :

            <Card className="overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10 px-3">
                        <Checkbox
                        checked={filteredHistory.length > 0 && selectedIds.size === filteredHistory.length}
                        onCheckedChange={toggleSelectAll}
                        aria-label={t('rg.select_all')} />
                      </TableHead>
                      <TableHead className="text-xs">{t('rht.name')}</TableHead>
                      <TableHead className="text-xs">{t('rht.format')}</TableHead>
                      <TableHead className="text-xs">{t('rht.period')}</TableHead>
                      <TableHead className="text-xs">{t('rht.status')}</TableHead>
                      <TableHead className="text-xs">{t('rht.date')}</TableHead>
                      <TableHead className="text-xs w-10"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredHistory.map((report) =>
                  <TableRow key={report.id} className={selectedIds.has(report.id) ? "bg-muted/50" : ""}>
                        <TableCell className="px-3">
                          <Checkbox
                        checked={selectedIds.has(report.id)}
                        onCheckedChange={() => toggleSelect(report.id)}
                        aria-label={`${t('rg.select_all')} ${report.name}`} />
                        </TableCell>
                        <TableCell className="text-xs font-medium max-w-[200px] truncate">{report.name}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px] uppercase">{report.file_format}</Badge>
                        </TableCell>
                        <TableCell className="text-[11px] text-muted-foreground">
                          {report.period_start && report.period_end ?
                      `${format(new Date(report.period_start), "d MMM", { locale: loc })} - ${format(new Date(report.period_end), "d MMM yy", { locale: loc })}` :
                      report.date_range_start && report.date_range_end ?
                      `${format(new Date(report.date_range_start), "d MMM", { locale: loc })} - ${format(new Date(report.date_range_end), "d MMM yy", { locale: loc })}` :
                      "—"
                      }
                        </TableCell>
                        <TableCell>{statusBadge(report.status)}</TableCell>
                        <TableCell className="text-[11px] text-muted-foreground">
                          {format(new Date(report.generated_at), "d MMM yy HH:mm", { locale: loc })}
                        </TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-7 w-7">
                                <MoreVertical className="h-3.5 w-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {report.status === 'completed' &&
                          <DropdownMenuItem onClick={() => handleDownload(report)}>
                                  <Download className="h-4 w-4 mr-2" /> {t('rht.download')}
                                </DropdownMenuItem>
                          }
                              <DropdownMenuItem className="text-destructive" onClick={() => setDeleteId(report.id)}>
                                <Trash2 className="h-4 w-4 mr-2" /> {t('rht.delete')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                  )}
                  </TableBody>
                </Table>
              </Card>
            }
          </div>
        </TabsContent>
      </Tabs>

      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('rg.delete_confirm')}</AlertDialogTitle>
            <AlertDialogDescription>{t('rg.delete_permanent')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('rht.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteReport} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{t('rht.delete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{language === 'es' ? `¿Eliminar ${selectedIds.size} informe${selectedIds.size !== 1 ? 's' : ''}?` : `Delete ${selectedIds.size} report${selectedIds.size !== 1 ? 's' : ''}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {language === 'es'
                ? `Esta acción eliminará permanentemente ${selectedIds.size} informe${selectedIds.size !== 1 ? 's' : ''} seleccionado${selectedIds.size !== 1 ? 's' : ''}. No se puede deshacer.`
                : `This will permanently delete ${selectedIds.size} selected report${selectedIds.size !== 1 ? 's' : ''}. This cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleting}>{t('rht.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleBulkDelete}
              disabled={bulkDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {bulkDeleting ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{t('rg.deleting')}</> : t('rg.delete_all')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>);

}
