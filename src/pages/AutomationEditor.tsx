import { useState, useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useReportAutomations } from "@/hooks/useReportAutomations";
import { useReportTemplates } from "@/hooks/useReportTemplates";
import { useSites } from "@/hooks/useSites";
import { supabase } from "@/integrations/supabase/client";
import { isNewTemplateConfig, getDefaultConfigForLanguage } from "@/types/reportTemplate";
import type { ReportTemplateConfig } from "@/types/reportTemplate";
import { resolveReportFilename, buildPeriodLabel, sanitizeFilename, cleanDomain } from "@/utils/reportFilenameResolver";
import { fetchSmtpAccountOptions } from "@/utils/smtpAccounts";
import { useLanguage } from "@/contexts/LanguageContext";
import { getDefaultTimezone } from "@/utils/timezone";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ArrowLeft, CircleNotch as Loader2, Trash as Trash2, Warning as AlertTriangle, Envelope as Mail, Gear as Settings, Globe, CaretDown as ChevronDown, Eye, PaperPlaneTilt as Send, FileText, Code, Info } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export default function AutomationEditor() {
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const { id } = useParams<{id: string;}>();
  const isEditing = !!id;

  const { automations, loading: automationsLoading, createAutomation, updateAutomation } = useReportAutomations();
  const { templates, loading: templatesLoading } = useReportTemplates();
  const { sites } = useSites();

  const [saving, setSaving] = useState(false);
  const [smtpAccounts, setSmtpAccounts] = useState<any[]>([]);
  const [smtpLoading, setSmtpLoading] = useState(true);
  const [sitesOpen, setSitesOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [testRecipient, setTestRecipient] = useState<string>("");

  // Read once: a later language change must not rewrite the form.
  const [defaults] = useState(() => ({
    subject: t('auto.default_subject'),
    body: t('auto.default_body'),
    filename: t('auto.default_filename')
  }));

  const [form, setForm] = useState({
    name: "",
    template_id: "",
    site_ids: [] as string[],
    frequency: "monthly",
    day_of_execution: 1,
    hour_of_execution: 9,
    minute_of_execution: 0,
    timezone: getDefaultTimezone(),
    period_type: "previous_month",
    report_format: "pdf" as "pdf" | "html",
    report_filename: defaults.filename,
    email_enabled: true,
    recipients: [""],
    email_subject: defaults.subject,
    email_body: defaults.body,
    smtp_account_id: "" as string
  });

  // Load SMTP accounts & get user email
  useEffect(() => {
    const loadSmtp = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setSmtpLoading(false); return; }
      setUserEmail(user.email || null);
      setTestRecipient(user.email || "");
      const { data: profile } = await supabase
        .from("profiles")
        .select("organization_id")
        .eq("user_id", user.id)
        .single();
      if (!profile?.organization_id) { setSmtpLoading(false); return; }
      const accounts = await fetchSmtpAccountOptions().catch(() => []);
      setSmtpAccounts([...accounts].sort((a, b) => a.created_at.localeCompare(b.created_at)) as any[]);
      setSmtpLoading(false);
    };
    loadSmtp();
  }, []);

  // Load existing automation for edit
  useEffect(() => {
    if (!isEditing || automationsLoading) return;
    const auto = automations.find((a) => a.id === id);
    if (!auto) return;
    setForm({
      name: auto.name,
      template_id: auto.template_id,
      site_ids: auto.site_ids || [],
      frequency: auto.frequency,
      day_of_execution: auto.day_of_execution,
      hour_of_execution: auto.hour_of_execution,
      minute_of_execution: (auto as any).minute_of_execution ?? 0,
      timezone: auto.timezone || getDefaultTimezone(),
      period_type: auto.period_type,
      report_format: (auto as any).report_format || "pdf",
      report_filename: (auto as any).report_filename || defaults.filename,
      email_enabled: auto.email_enabled,
      recipients: auto.recipients.length > 0 ? auto.recipients : [""],
      email_subject: auto.email_subject || defaults.subject,
      email_body: auto.email_body || defaults.body,
      smtp_account_id: (auto as any).smtp_account_id || ""
    });
  }, [isEditing, id, automations, automationsLoading, defaults]);

  // Set default template
  useEffect(() => {
    if (!form.template_id && templates.length > 0 && !isEditing) {
      setForm((f) => ({ ...f, template_id: templates[0].id }));
    }
  }, [templates, form.template_id, isEditing]);

  // Auto-select SMTP account if only one exists
  useEffect(() => {
    if (!form.smtp_account_id && smtpAccounts.length === 1 && !isEditing) {
      setForm((f) => ({ ...f, smtp_account_id: smtpAccounts[0].id }));
    }
  }, [smtpAccounts, form.smtp_account_id, isEditing]);

  // Collect suggested emails from selected sites' contact_email
  const suggestedEmails = (sites || []).
  filter((s) => form.site_ids.includes(s.id) && s.contact_email).
  map((s) => ({ email: s.contact_email!, domain: s.domain }));

  const addSuggestedEmail = (email: string) => {
    if (form.recipients.includes(email)) return;
    const newRecipients = form.recipients.filter((r) => r.trim());
    newRecipients.push(email);
    setForm((f) => ({ ...f, recipients: newRecipients.length > 0 ? newRecipients : [email] }));
  };

  const toggleSite = (siteId: string) => {
    setForm((f) => ({
      ...f,
      site_ids: f.site_ids.includes(siteId) ?
      f.site_ids.filter((s) => s !== siteId) :
      [...f.site_ids, siteId]
    }));
  };

  const toggleAllSites = () => {
    const allIds = (sites || []).map((s) => s.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => form.site_ids.includes(id));
    setForm((f) => ({ ...f, site_ids: allSelected ? [] : allIds }));
  };

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error(t('auto.name_required')); return; }
    if (!form.template_id) { toast.error(t('auto.template_required')); return; }
    if (form.site_ids.length === 0) { toast.error(t('auto.domain_required')); return; }
    if (!form.smtp_account_id || form.smtp_account_id.trim() === "") { toast.error(t('auto.smtp_required')); return; }
    const validRecipients = form.recipients.filter((r) => r.trim());
    if (form.email_enabled && validRecipients.length === 0) { toast.error(t('auto.recipient_required')); return; }
    // Validar el formato de los destinatarios: un email mal escrito impide la
    // entrega del informe.
    const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    const badRecipients = validRecipients.filter((r) => !EMAIL_RE.test(r.trim()));
    if (form.email_enabled && badRecipients.length > 0) {
      toast.error(`${t('auto.invalid_email')}: ${badRecipients.join(", ")}`);
      return;
    }
    if (!form.email_subject.trim()) { toast.error(t('auto.subject_required')); return; }
    if (!form.email_body.trim()) { toast.error(t('auto.body_required')); return; }
    if (!form.report_filename.trim()) { toast.error(t('auto.filename_required')); return; }
    setSaving(true);
    try {
      const data = {
        ...form,
        recipients: form.recipients.filter((r) => r.trim()),
        smtp_account_id: form.smtp_account_id && form.smtp_account_id.trim() !== "" ? form.smtp_account_id : null,
      };
      if (isEditing && id) {
        await updateAutomation(id, data as any);
        toast.success(t('auto.updated'));
      } else {
        await createAutomation(data as any);
        toast.success(t('auto.created'));
      }
      navigate("/app/reports?tab=automations");
    } catch (err: any) {
      const msg = err?.message || err?.toString() || t('auto.unknown_error');
      toast.error(t('auto.save_error') + ": " + msg);
    } finally {
      setSaving(false);
    }
  };

  const handleTestSend = async () => {
    if (!form.name.trim()) {toast.error(t('auto.name_required'));return;}
    if (!form.template_id) {toast.error(t('auto.test_template_required'));return;}
    if (form.site_ids.length === 0) {toast.error(t('auto.test_domain_required'));return;}
    if (!form.email_subject.trim()) {toast.error(t('auto.subject_required'));return;}
    if (!form.email_body.trim()) {toast.error(t('auto.body_required'));return;}
    if (!form.report_filename.trim()) {toast.error(t('auto.filename_required'));return;}
    if (!testRecipient.trim()) {toast.error(t('auto.test_recipient_required'));return;}
    const selectedSmtp = smtpAccounts.find(a => a.id === form.smtp_account_id);
    if (!selectedSmtp) {toast.error(t('auto.smtp_required'));return;}
    setSendingTest(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("No auth");
      const { data: profile } = await supabase.
      from("profiles").
      select("organization_id").
      eq("user_id", user.id).
      single();
      if (!profile?.organization_id) throw new Error("No org");

      // Get selected template
      const selectedTemplate = templates.find((t) => t.id === form.template_id);
      if (!selectedTemplate) throw new Error(t('auto.template_not_found'));

      // Get selected site names for variable replacement
      const selectedSites = (sites || []).filter((s) => form.site_ids.includes(s.id));
      const allDomains = selectedSites.map(s => cleanDomain(s.domain)).join(", ") || "site.example";

      // Calculate date range based on period_type
      const now = new Date();
      let startDate: Date, endDate: Date;
      switch (form.period_type) {
        case "last_7_days":{
            endDate = new Date(now);
            startDate = new Date(now);
            startDate.setDate(now.getDate() - 7);
            break;
          }
        case "last_15_days":{
            endDate = new Date(now);
            startDate = new Date(now);
            startDate.setDate(now.getDate() - 15);
            break;
          }
        case "last_30_days":{
            endDate = new Date(now);
            startDate = new Date(now);
            startDate.setDate(now.getDate() - 30);
            break;
          }
        case "previous_week":{
            // Última semana natural completa L-D con límites a medianoche UTC
            // (misma semántica que el scheduler).
            const daysSinceMonday = (now.getUTCDay() + 6) % 7; // L=0 ... D=6
            const mondayThisWeekMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - daysSinceMonday * 86400000;
            endDate = new Date(mondayThisWeekMs - 1); // domingo 23:59:59.999
            startDate = new Date(mondayThisWeekMs - 7 * 86400000); // lunes anterior 00:00
            break;
          }
        case "previous_quarter":{
            const q = Math.floor(now.getMonth() / 3);
            startDate = new Date(now.getFullYear(), (q - 1) * 3, 1);
            endDate = new Date(now.getFullYear(), q * 3, 0);
            break;
          }
        default:{// previous_month
            startDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            endDate = new Date(now.getFullYear(), now.getMonth(), 0);
          }
      }

      const periodLabel = buildPeriodLabel(startDate, form.period_type);
      const resolvedFilename = resolveReportFilename(form.report_filename, {
        sitio: allDomains,
        periodo: periodLabel,
        empresa: selectedTemplate.company_name || t('auto.company_fallback')
      });

      toast.info(t('auto.generating_report'));

      // Build template config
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

      // Generate the report via unified render-report edge function, honoring
      // the automation's format and the template language (same as the scheduler)
      const testFormat = form.report_format === 'html' ? 'html' : 'pdf';
      const { data: renderResult, error: renderError } = await supabase.functions.invoke('render-report', {
        body: {
          user_id: user.id,
          template_config: templateConfig,
          dateStart: startDate.toISOString(),
          dateEnd: endDate.toISOString(),
          siteIds: form.site_ids,
          clientName: selectedTemplate.company_name || undefined,
          filename: resolvedFilename,
          language: reportLanguage,
          format: testFormat,
        }
      });

      if (renderError || !renderResult?.content) {
        throw new Error(renderResult?.error || renderError?.message || t('auto.report_gen_error'));
      }

      const reportBase64 = renderResult.content;

      const smtpConfig = selectedSmtp;
      const fileName = sanitizeFilename(resolvedFilename) + "." + testFormat;

      toast.info(t('auto.sending_test'));

      // 6. Send via SMTP with real PDF attachment (credenciales resueltas en servidor)
      const { error } = await supabase.functions.invoke("test-smtp", {
        body: {
          smtp_account_id: smtpConfig.id,
          test_recipient: testRecipient,
          organization_id: profile.organization_id,
          test_subject: resolveReportFilename(form.email_subject, {
            sitio: allDomains,
            periodo: periodLabel,
            empresa: smtpConfig.from_name || selectedTemplate.company_name || t('auto.company_fallback')
          }),
          test_body: resolveReportFilename(form.email_body, {
            sitio: allDomains,
            periodo: periodLabel,
            empresa: smtpConfig.from_name || selectedTemplate.company_name || t('auto.company_fallback')
          }),
          attachment: {
            content: reportBase64,
            filename: fileName,
            contentType: testFormat === "html" ? "text/html" : "application/pdf"
          }
        }
      });

      if (error) throw error;
      toast.success(t('auto.test_sent').replace('{email}', testRecipient));
    } catch (err: any) {
      console.error("Test send error:", err);
      toast.error(t('auto.test_error') + ": " + (err.message || t('auto.unknown_error')));
    } finally {
      setSendingTest(false);
    }
  };

  const sitesTriggerLabel = () => {
    if (form.site_ids.length === 0) return t('auto.all_sites');
    if (form.site_ids.length === 1) {
      const s = (sites || []).find((s) => s.id === form.site_ids[0]);
      return s?.domain || t('auto.one_site');
    }
    return t('auto.sites_selected').replace('{count}', String(form.site_ids.length));
  };

  const previewDomains = (() => {
    const selected = (sites || []).filter((s) => form.site_ids.includes(s.id));
    return selected.map(s => cleanDomain(s.domain)).join(", ") || "site.example";
  })();

  const renderPreviewSubject = () => {
    return form.email_subject.
    replace("{sitio}", previewDomains).
    replace("{periodo}", t('auto.sample_period')).
    replace("{empresa}", t('auto.sample_company'));
  };

  const renderPreviewBody = () => {
    return form.email_body.
    replace("{sitio}", previewDomains).
    replace("{periodo}", t('auto.sample_period')).
    replace("{empresa}", t('auto.sample_company'));
  };

  if (automationsLoading || templatesLoading) {
    return (
      <div className="space-y-4 p-4 max-w-3xl mx-auto">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>);

  }

  if (isEditing && !automations.find((a) => a.id === id)) {
    return (
      <div className="p-4 max-w-3xl mx-auto text-center py-20">
        <p className="text-muted-foreground">{t('auto.not_found')}</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate("/app/reports?tab=automations")}>
          <ArrowLeft className="h-4 w-4 mr-2" /> {t('auto.back')}
        </Button>
      </div>);

  }

  return (
    <div className="space-y-6 p-4 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate("/app/reports?tab=automations")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-lg font-semibold text-foreground">
            {isEditing ? t('auto.edit_title') : t('auto.new_title')}
          </h1>
          <p className="text-xs text-muted-foreground">{t('auto.breadcrumb')}</p>
        </div>
      </div>

      {/* SMTP Warning */}
      {smtpAccounts.length === 0 && !smtpLoading &&
      <Card className="border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
          <CardContent className="flex items-start gap-3 py-3 px-4">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
                {t('auto.no_smtp_title')}
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                {t('auto.no_smtp_desc')}
              </p>
            </div>
            <Button
            variant="outline"
            size="sm"
            className="shrink-0 text-xs border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-300"
            onClick={() => navigate("/app/settings/email")}>
            
              <Settings className="h-3 w-3 mr-1" /> {t('auto.configure')}
            </Button>
          </CardContent>
        </Card>
      }

      {/* General */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">{t('auto.general')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs">{t('auto.name_label')}</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder={t('auto.name_placeholder')} />
            
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label className="text-xs">{t('auto.template_label')}</Label>
              <Select value={form.template_id} onValueChange={(v) => setForm((f) => ({ ...f, template_id: v }))}>
                <SelectTrigger><SelectValue placeholder={t('auto.select_template')} /></SelectTrigger>
                <SelectContent>
                  {templates.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">{t('auto.sites_label')}</Label>
              <Popover open={sitesOpen} onOpenChange={setSitesOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between h-9 text-xs font-normal">
                    <span className="flex items-center gap-1.5 truncate">
                      <Globe className="h-3 w-3 text-muted-foreground shrink-0" />
                      {sitesTriggerLabel()}
                    </span>
                    <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 p-2" align="start">
                  <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border mb-1">
                    <Checkbox
                      checked={
                      (sites || []).length > 0 &&
                      (sites || []).every((s) => form.site_ids.includes(s.id))
                      }
                      onCheckedChange={toggleAllSites}
                      id="all-sites-auto" />
                    
                    <label htmlFor="all-sites-auto" className="text-xs font-medium cursor-pointer">
                      {t('auto.select_all')}
                    </label>
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {(sites || []).map((s) =>
                    <div
                      key={s.id}
                      className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted/50 cursor-pointer"
                      onClick={() => toggleSite(s.id)}>
                      
                        <Checkbox checked={form.site_ids.includes(s.id)} />
                        <span className="text-xs truncate">{s.domain}</span>
                      </div>
                    )}
                    {(!sites || sites.length === 0) &&
                    <p className="text-xs text-muted-foreground px-2 py-2">{t('auto.no_sites')}</p>
                    }
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Report Format */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">{t('auto.report_format')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, report_format: "pdf" }))}
              className={`flex items-center gap-3 p-3 rounded-lg border-2 transition-all text-left ${
              form.report_format === "pdf" ?
              "border-primary bg-primary/5" :
              "border-border hover:border-muted-foreground/30"}`
              }>
              
              <FileText className={`h-5 w-5 shrink-0 ${form.report_format === "pdf" ? "text-primary" : "text-muted-foreground"}`} />
              <div>
                <p className={`text-sm font-medium ${form.report_format === "pdf" ? "text-foreground" : "text-muted-foreground"}`}>PDF</p>
                <p className="text-[10px] text-muted-foreground">{t('auto.pdf_desc')}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, report_format: "html" }))}
              className={`flex items-center gap-3 p-3 rounded-lg border-2 transition-all text-left ${
              form.report_format === "html" ?
              "border-primary bg-primary/5" :
              "border-border hover:border-muted-foreground/30"}`
              }>
              
              <Code className={`h-5 w-5 shrink-0 ${form.report_format === "html" ? "text-primary" : "text-muted-foreground"}`} />
              <div>
                <p className={`text-sm font-medium ${form.report_format === "html" ? "text-foreground" : "text-muted-foreground"}`}>HTML</p>
                <p className="text-[10px] text-muted-foreground">{t('auto.html_desc')}</p>
              </div>
            </button>
          </div>
          <div className="space-y-2 mt-4">
            <Label className="text-xs">{t('auto.filename_label')}</Label>
            <div className="flex items-center gap-1">
              <Input
                value={form.report_filename}
                onChange={(e) => setForm((f) => ({ ...f, report_filename: e.target.value }))}
                className="h-8 text-xs"
                placeholder={defaults.filename} />
              
              <span className="text-xs text-muted-foreground shrink-0">.{form.report_format}</span>
            </div>
            <p className="text-[10px] text-muted-foreground">Variables: {'{sitio}'}, {'{periodo}'}, {'{empresa}'}</p>
            <div className="flex items-center gap-1.5 mt-1 px-2.5 py-1.5 rounded bg-muted/50 border border-border">
              <FileText className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="text-[11px] text-muted-foreground truncate">
                {form.report_filename.replace(/\{sitio\}/g, previewDomains).replace(/\{periodo\}/g, t('auto.sample_period_slug')).replace(/\{empresa\}/g, t('auto.sample_company_slug'))}.{form.report_format}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Schedule */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">{t('auto.schedule')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-4 gap-4">
            <div className="space-y-2">
              <Label className="text-xs">{t('auto.frequency')}</Label>
              <Select value={form.frequency} onValueChange={(v) => setForm((f) => ({ ...f, frequency: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="weekly">{t('auto.weekly')}</SelectItem>
                  <SelectItem value="monthly">{t('auto.monthly')}</SelectItem>
                  <SelectItem value="quarterly">{t('auto.quarterly')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label className="text-xs inline-flex items-center gap-1">
                {t('auto.data_period')}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Info className="h-3 w-3 text-muted-foreground cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-[260px] text-xs">
                    <p className="font-medium mb-1">{t('auto.period_tooltip_title')}</p>
                    <ul className="space-y-0.5 text-muted-foreground">
                      <li><strong>{t('auto.last_7_days').replace('7', 'X')}:</strong> {t('auto.period_last_x')}</li>
                      <li><strong>{t('auto.prev_week')}:</strong> {t('auto.period_prev_week')}</li>
                      <li><strong>{t('auto.prev_month')}:</strong> {t('auto.period_prev_month')}</li>
                      <li><strong>{t('auto.prev_quarter')}:</strong> {t('auto.period_prev_quarter')}</li>
                    </ul>
                  </TooltipContent>
                </Tooltip>
              </Label>
              <Select value={form.period_type} onValueChange={(v) => setForm((f) => ({ ...f, period_type: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="last_7_days">{t('auto.last_7_days')}</SelectItem>
                  <SelectItem value="last_15_days">{t('auto.last_15_days')}</SelectItem>
                  <SelectItem value="last_30_days">{t('auto.last_30_days')}</SelectItem>
                  <SelectItem value="previous_week">{t('auto.prev_week')}</SelectItem>
                  <SelectItem value="previous_month">{t('auto.prev_month')}</SelectItem>
                  <SelectItem value="previous_quarter">{t('auto.prev_quarter')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label className="text-xs">{t('auto.day_label')}</Label>
              <Select
                value={String(form.day_of_execution)}
                onValueChange={(v) => setForm((f) => ({ ...f, day_of_execution: parseInt(v) }))}>
                
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) =>
                  <SelectItem key={d} value={String(d)}>{d}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
             <div className="space-y-2">
              <Label className="text-xs inline-flex items-center gap-1">
                {t('auto.hour_label')} <span className="text-muted-foreground font-normal">({form.timezone})</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Info className="h-3 w-3 text-muted-foreground cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-[240px] text-xs">
                    {t('auto.hour_tooltip')}
                  </TooltipContent>
                </Tooltip>
              </Label>
              <Select
                value={String(form.hour_of_execution)}
                onValueChange={(v) => setForm((f) => ({ ...f, hour_of_execution: parseInt(v) }))}>
                
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 24 }, (_, i) => i).map((h) =>
                  <SelectItem key={h} value={String(h)}>{String(h).padStart(2, '0')}:00</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Email */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <Mail className="h-4 w-4" /> {t('auto.email_sending')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
            {/* SMTP Account Selector */}
            <div className="space-y-2">
              <Label className="text-xs">{t('auto.email_account')}</Label>
              {smtpAccounts.length > 0 ? (
                <Select value={form.smtp_account_id} onValueChange={(v) => setForm((f) => ({ ...f, smtp_account_id: v }))}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder={t('auto.select_smtp')} />
                  </SelectTrigger>
                  <SelectContent>
                    {smtpAccounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        <span className="font-medium">{a.label}</span>
                        <span className="text-muted-foreground ml-1.5">— {a.from_email}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-xs text-muted-foreground">{t('auto.no_smtp_accounts')}</p>
              )}
              {form.smtp_account_id && !smtpAccounts.find(a => a.id === form.smtp_account_id) && form.smtp_account_id !== "" && (
                <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="h-3 w-3" />
                  <span className="text-[11px]">{t('auto.account_deleted_warning')}</span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label className="text-xs">{t('auto.recipients')}</Label>
              {form.recipients.map((r, i) =>
            <div key={i} className="flex gap-2">
                  <Input
                type="email"
                value={r}
                onChange={(e) => {
                  const newR = [...form.recipients];
                  newR[i] = e.target.value;
                  setForm((f) => ({ ...f, recipients: newR }));
                }}
                placeholder="name@company.example"
                className="h-8 text-xs" />
              
                  {form.recipients.length > 1 &&
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                onClick={() => setForm((f) => ({ ...f, recipients: f.recipients.filter((_, idx) => idx !== i) }))}>
                
                      <Trash2 className="h-3 w-3" />
                    </Button>
              }
                </div>
            )}
              <Button
              variant="outline"
              size="sm"
              className="text-xs h-7"
              onClick={() => setForm((f) => ({ ...f, recipients: [...f.recipients, ""] }))}>
              
                {t('auto.add_recipient')}
              </Button>
              {suggestedEmails.filter((s) => !form.recipients.includes(s.email)).length > 0 &&
            <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 overflow-hidden">
                  <div className="flex items-center gap-2 px-3 py-2 border-b border-primary/10">
                    <Mail className="h-3.5 w-3.5 text-primary" />
                    <p className="text-[11px] text-primary font-medium">{t('auto.suggested_contacts')}</p>
                  </div>
                  <div className="p-2.5 space-y-1">
                    {suggestedEmails.
                filter((s) => !form.recipients.includes(s.email)).
                map((s) =>
                <button
                  key={s.email}
                  type="button"
                  onClick={() => addSuggestedEmail(s.email)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary/10 transition-colors group text-left">
                  
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                              <Mail className="h-3 w-3 text-primary" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs text-foreground truncate">{s.email}</p>
                              <p className="text-[10px] text-muted-foreground truncate">{s.domain}</p>
                            </div>
                          </div>
                          <span className="text-[10px] text-primary opacity-0 group-hover:opacity-100 transition-opacity shrink-0">{t('auto.add_btn')}</span>
                        </button>
                )}
                  </div>
                </div>
            }
            </div>

            <div className="space-y-2">
              <Label className="text-xs">{t('auto.email_subject')}</Label>
              <Input
              value={form.email_subject}
              onChange={(e) => setForm((f) => ({ ...f, email_subject: e.target.value }))}
              className="h-8 text-xs" />
            
              <p className="text-[10px] text-muted-foreground">Variables: {'{sitio}'}, {'{periodo}'}, {'{empresa}'}</p>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">{t('auto.email_body')}</Label>
              <Textarea
              value={form.email_body}
              onChange={(e) => setForm((f) => ({ ...f, email_body: e.target.value }))}
              rows={5}
              className="text-xs" />
            
            </div>

            {/* Preview & Test Send */}
            <div className="flex items-center gap-2 pt-2 border-t border-border flex-wrap">
              <Button
              variant="outline"
              size="sm"
              className="text-xs h-8 gap-1.5"
              onClick={() => setPreviewOpen(true)}>
              
                <Eye className="h-3 w-3" /> {t('auto.preview')}
              </Button>
              <Button
              variant="outline"
              size="sm"
              className="text-xs h-8 gap-1.5 whitespace-nowrap"
              onClick={handleTestSend}
              disabled={sendingTest || smtpAccounts.length === 0 || !form.smtp_account_id || !testRecipient.trim()}>
              
                {sendingTest ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                {t('auto.test_send')}
              </Button>
              <div className="flex items-center gap-1.5 ml-auto">
                <span className="text-[11px] text-muted-foreground whitespace-nowrap">{t('auto.test_send_to')}</span>
                <Input
                type="email"
                placeholder={t('auto.test_email_placeholder')}
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                className="h-8 text-xs w-[220px]" />
              
              </div>
            </div>
          </CardContent>
      </Card>

      {/* Actions */}
      <div className="flex justify-end gap-3 pb-6">
        <Button variant="outline" onClick={() => navigate("/app/reports?tab=automations")}>
          {t('auto.cancel')}
        </Button>
        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
          {isEditing ? t('auto.update') : t('auto.create')}
        </Button>
      </div>

      {/* Email Preview Dialog */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm">{t('auto.preview_title')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">{t('auto.preview_subject')}</p>
              <p className="text-sm font-medium text-foreground bg-muted/50 rounded px-3 py-2">
                {renderPreviewSubject()}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">{t('auto.preview_body')}</p>
              <div className="border border-border rounded-lg overflow-hidden">
                <div className="bg-muted/30 px-4 py-2 border-b border-border">
                  <p className="text-[10px] text-muted-foreground">{t('auto.preview_from')}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {t('auto.preview_to')} {form.recipients.filter((r) => r.trim()).join(", ") || "name@company.example"}
                  </p>
                </div>
                <div className="px-4 py-3 bg-background">
                  <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                    {renderPreviewBody()}
                  </p>
                  <div className="mt-4 pt-3 border-t border-border">
                    <div className="flex items-center gap-2 text-muted-foreground">
                      {form.report_format === "pdf" ?
                      <FileText className="h-4 w-4" /> :

                      <Code className="h-4 w-4" />
                      }
                      <span className="text-[11px]">
                        {form.report_filename.replace("{sitio}", previewDomains).replace("{periodo}", t('auto.sample_period_slug')).replace("{empresa}", t('auto.sample_company_slug'))}.{form.report_format}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <p className="text-[10px] text-muted-foreground text-center">
              {t('auto.preview_vars_note')}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>);

}