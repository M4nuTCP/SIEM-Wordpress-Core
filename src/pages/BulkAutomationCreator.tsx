import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useReportAutomations } from "@/hooks/useReportAutomations";
import { useReportTemplates } from "@/hooks/useReportTemplates";
import { useSites } from "@/hooks/useSites";
import { supabase } from "@/integrations/supabase/client";
import { fetchSmtpAccountOptions } from "@/utils/smtpAccounts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ArrowLeft, ArrowRight, CircleNotch as Loader2, Warning as AlertTriangle, Gear as Settings, Globe, MagnifyingGlass as Search, FileText, Code, Info, CheckCircle as CheckCircle2, XCircle, StackSimple as Layers } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { useLanguage } from "@/contexts/LanguageContext";
import { getDefaultTimezone } from "@/utils/timezone";

interface SiteRow {
  id: string;
  domain: string;
  client?: string;
  contact_email?: string;
  selected: boolean;
  customEmail: string;
}

export default function BulkAutomationCreator() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { createBulkAutomations } = useReportAutomations();
  const { templates, loading: templatesLoading } = useReportTemplates();
  const { sites, loading: sitesLoading } = useSites();

  const [step, setStep] = useState(1);
  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ created: number; noEmail: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [smtpAccounts, setSmtpAccounts] = useState<any[]>([]);
  const [smtpLoading, setSmtpLoading] = useState(true);

  const [form, setForm] = useState({
    template_id: "",
    frequency: "monthly",
    day_of_execution: 1,
    hour_of_execution: 9,
    minute_of_execution: 0,
    timezone: getDefaultTimezone(),
    period_type: "previous_month",
    report_format: "pdf" as "pdf" | "html",
    report_filename: t('auto.default_filename'),
    email_enabled: true,
    email_subject: t('auto.default_subject'),
    email_body: t('auto.default_body'),
    smtp_account_id: "",
  });

  const [siteRows, setSiteRows] = useState<SiteRow[]>([]);

  // Load SMTP accounts
  useEffect(() => {
    const loadSmtp = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setSmtpLoading(false); return; }
      const { data: profile } = await supabase.from("profiles").select("organization_id").eq("user_id", user.id).single();
      if (!profile?.organization_id) { setSmtpLoading(false); return; }
      const accounts = await fetchSmtpAccountOptions().catch(() => []);
      setSmtpAccounts([...accounts].sort((a, b) => a.created_at.localeCompare(b.created_at)) as any[]);
      setSmtpLoading(false);
    };
    loadSmtp();
  }, []);

  // Initialize site rows
  useEffect(() => {
    if (sites && sites.length > 0 && siteRows.length === 0) {
      setSiteRows(sites.map(s => ({
        id: s.id,
        domain: s.domain,
        client: s.client,
        contact_email: s.contact_email,
        selected: false,
        customEmail: s.contact_email || "",
      })));
    }
  }, [sites, siteRows.length]);

  // Set default template & SMTP
  useEffect(() => {
    if (!form.template_id && templates.length > 0) setForm(f => ({ ...f, template_id: templates[0].id }));
  }, [templates, form.template_id]);

  useEffect(() => {
    if (!form.smtp_account_id && smtpAccounts.length === 1) setForm(f => ({ ...f, smtp_account_id: smtpAccounts[0].id }));
  }, [smtpAccounts, form.smtp_account_id]);

  const filteredRows = useMemo(() => {
    if (!searchQuery.trim()) return siteRows;
    const q = searchQuery.toLowerCase();
    return siteRows.filter(r =>
      r.domain.toLowerCase().includes(q) ||
      (r.client || "").toLowerCase().includes(q) ||
      r.customEmail.toLowerCase().includes(q)
    );
  }, [siteRows, searchQuery]);

  const selectedCount = siteRows.filter(r => r.selected).length;

  const toggleAll = () => {
    const visibleIds = new Set(filteredRows.map(r => r.id));
    const allVisible = filteredRows.every(r => r.selected);
    setSiteRows(prev => prev.map(r =>
      visibleIds.has(r.id) ? { ...r, selected: !allVisible } : r
    ));
  };

  const toggleSite = (id: string) => {
    setSiteRows(prev => prev.map(r => r.id === id ? { ...r, selected: !r.selected } : r));
  };

  const updateEmail = (id: string, email: string) => {
    setSiteRows(prev => prev.map(r => r.id === id ? { ...r, customEmail: email } : r));
  };

  const canProceedStep1 = form.template_id && form.smtp_account_id;

  const handleCreate = async () => {
    const selected = siteRows.filter(r => r.selected);
    if (selected.length === 0) { toast.error(t('bulk.select_one')); return; }

    // Un email mal escrito impide la entrega. Se permite dejarlo vacío
    // (automatización sin email), pero no un formato inválido.
    const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    const badEmails = selected.filter(r => r.customEmail.trim() && !EMAIL_RE.test(r.customEmail.trim()));
    if (badEmails.length > 0) {
      toast.error(`${t('auto.invalid_email')}: ${badEmails.map(r => r.domain).join(", ")}`);
      return;
    }

    setCreating(true);
    setProgress(0);

    try {
      const items = selected.map(r => ({
        site_id: r.id,
        domain: r.domain,
        recipients: r.customEmail.trim() ? [r.customEmail.trim()] : [],
      }));

      const BATCH_SIZE = 50;
      let created = 0;
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const batch = items.slice(i, i + BATCH_SIZE);
        await createBulkAutomations(form, batch);
        created += batch.length;
        setProgress(Math.round((created / items.length) * 100));
      }

      const noEmail = items.filter(i => i.recipients.length === 0).length;
      setResult({ created, noEmail });
      toast.success(t('bulk.n_created').replace('{count}', String(created)));
    } catch (err: any) {
      console.error("Bulk create error:", err);
      toast.error(t('bulk.error') + ': ' + (err.message || t('auto.unknown_error')));
    } finally {
      setCreating(false);
    }
  };

  if (templatesLoading || sitesLoading) {
    return (
      <div className="space-y-4 p-4 max-w-4xl mx-auto">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  // Result screen
  if (result) {
    return (
      <div className="space-y-6 p-4 max-w-3xl mx-auto">
        <Card className="p-8 text-center space-y-4">
          <CheckCircle2 className="h-12 w-12 text-emerald-500 mx-auto" />
          <h2 className="text-lg font-semibold text-foreground">{t('bulk.created_title')}</h2>
          <p className="text-sm text-muted-foreground">
            {t('bulk.n_created').replace('{count}', String(result.created))}
          </p>
          {result.noEmail > 0 && (
            <div className="flex items-center gap-2 justify-center text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4" />
              <span className="text-sm">{t('bulk.created_no_recipient').replace('{count}', String(result.noEmail))}</span>
            </div>
          )}
          <Button onClick={() => navigate("/app/reports?tab=automations")} className="mt-4">
            {t('bulk.view_automations')}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate("/app/reports?tab=automations")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1">
          <h1 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Layers className="h-5 w-5" />
            {t('bulk.title')}
          </h1>
          <p className="text-xs text-muted-foreground">{t('bulk.subtitle')}</p>
        </div>
        <Badge variant="outline" className="text-xs">{t('bulk.step_of').replace('{step}', String(step)).replace('{total}', '2')}</Badge>
      </div>

      {/* Progress bar */}
      {creating && (
        <Card className="p-4">
          <p className="text-sm text-muted-foreground mb-2">{t('bulk.creating_progress').replace('{pct}', String(progress))}</p>
          <Progress value={progress} className="h-2" />
        </Card>
      )}

      {/* STEP 1: Shared config */}
      {step === 1 && (
        <>
          {/* SMTP Warning */}
          {smtpAccounts.length === 0 && !smtpLoading && (
            <Card className="border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
              <CardContent className="flex items-start gap-3 py-3 px-4">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{t('bulk.no_smtp_title')}</p>
                  <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">{t('bulk.no_smtp_desc')}</p>
                </div>
                <Button variant="outline" size="sm" className="shrink-0 text-xs border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-300" onClick={() => navigate("/app/settings/email")}>
                  <Settings className="h-3 w-3 mr-1" /> {t('auto.configure')}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* General */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">{t('bulk.shared_config')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs">{t('auto.template_label')}</Label>
                  <Select value={form.template_id} onValueChange={v => setForm(f => ({ ...f, template_id: v }))}>
                    <SelectTrigger><SelectValue placeholder={t('bulk.select_template')} /></SelectTrigger>
                    <SelectContent>
                      {templates.map(tmpl => <SelectItem key={tmpl.id} value={tmpl.id}>{tmpl.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">{t('bulk.smtp_account_label')}</Label>
                  <Select value={form.smtp_account_id} onValueChange={v => setForm(f => ({ ...f, smtp_account_id: v }))}>
                    <SelectTrigger><SelectValue placeholder={t('bulk.select_account')} /></SelectTrigger>
                    <SelectContent>
                      {smtpAccounts.map(a => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.label} ({a.from_email})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Schedule */}
              <div className="grid grid-cols-4 gap-3 items-end">
                <div className="space-y-2">
                  <Label className="text-xs">{t('auto.frequency')}</Label>
                  <Select value={form.frequency} onValueChange={v => setForm(f => ({ ...f, frequency: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="weekly">{t('bulk.weekly')}</SelectItem>
                      <SelectItem value="monthly">{t('bulk.monthly')}</SelectItem>
                      <SelectItem value="quarterly">{t('bulk.quarterly')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">{form.frequency === "weekly" ? t('bulk.day_of_week') : t('bulk.day_of_month')}</Label>
                  <Select value={String(form.day_of_execution)} onValueChange={v => setForm(f => ({ ...f, day_of_execution: Number(v) }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {form.frequency === "weekly"
                        ? [t('bulk.days_sunday'),t('bulk.days_monday'),t('bulk.days_tuesday'),t('bulk.days_wednesday'),t('bulk.days_thursday'),t('bulk.days_friday'),t('bulk.days_saturday')].map((d, i) => <SelectItem key={i} value={String(i)}>{d}</SelectItem>)
                        : Array.from({ length: 28 }, (_, i) => <SelectItem key={i + 1} value={String(i + 1)}>{i + 1}</SelectItem>)
                      }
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
                  <Select value={String(form.hour_of_execution)} onValueChange={v => setForm(f => ({ ...f, hour_of_execution: Number(v), minute_of_execution: 0 }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 24 }, (_, i) => <SelectItem key={i} value={String(i)}>{String(i).padStart(2, "0")}:00</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs flex items-center gap-1">
                    {t('auto.period_label')}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-3 w-3 text-muted-foreground cursor-help" />
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">
                        {t('bulk.period_tooltip')}
                      </TooltipContent>
                    </Tooltip>
                  </Label>
                  <Select value={form.period_type} onValueChange={v => setForm(f => ({ ...f, period_type: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="last_7_days">{t('bulk.last_7_days')}</SelectItem>
                      <SelectItem value="last_15_days">{t('bulk.last_15_days')}</SelectItem>
                      <SelectItem value="last_30_days">{t('bulk.last_30_days')}</SelectItem>
                      <SelectItem value="previous_week">{t('bulk.previous_week')}</SelectItem>
                      <SelectItem value="previous_month">{t('bulk.previous_month')}</SelectItem>
                      <SelectItem value="previous_quarter">{t('bulk.previous_quarter')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Format */}
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => setForm(f => ({ ...f, report_format: "pdf" }))}
                  className={`flex items-center gap-3 p-3 rounded-lg border-2 transition-all text-left ${form.report_format === "pdf" ? "border-primary bg-primary/5" : "border-border hover:border-muted-foreground/30"}`}>
                  <FileText className={`h-5 w-5 shrink-0 ${form.report_format === "pdf" ? "text-primary" : "text-muted-foreground"}`} />
                  <div>
                    <p className={`text-sm font-medium ${form.report_format === "pdf" ? "text-foreground" : "text-muted-foreground"}`}>PDF</p>
                    <p className="text-[10px] text-muted-foreground">{t('bulk.pdf')}</p>
                  </div>
                </button>
                <button type="button" onClick={() => setForm(f => ({ ...f, report_format: "html" }))}
                  className={`flex items-center gap-3 p-3 rounded-lg border-2 transition-all text-left ${form.report_format === "html" ? "border-primary bg-primary/5" : "border-border hover:border-muted-foreground/30"}`}>
                  <Code className={`h-5 w-5 shrink-0 ${form.report_format === "html" ? "text-primary" : "text-muted-foreground"}`} />
                  <div>
                    <p className={`text-sm font-medium ${form.report_format === "html" ? "text-foreground" : "text-muted-foreground"}`}>HTML</p>
                    <p className="text-[10px] text-muted-foreground">{t('bulk.html')}</p>
                  </div>
                </button>
              </div>

              {/* Filename */}
              <div className="space-y-2">
                <Label className="text-xs">{t('auto.filename_label')}</Label>
                <div className="flex items-center gap-1">
                  <Input value={form.report_filename} onChange={e => setForm(f => ({ ...f, report_filename: e.target.value }))} className="h-8 text-xs" placeholder={t('auto.default_filename')} />
                  <span className="text-xs text-muted-foreground shrink-0">.{form.report_format}</span>
                </div>
                <p className="text-[10px] text-muted-foreground">Variables: {'{sitio}'}, {'{periodo}'}, {'{empresa}'} {t('bulk.vars_per_domain')}</p>
              </div>
            </CardContent>
          </Card>

          {/* Email */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">{t('bulk.shared_email')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label className="text-xs">{t('auto.email_subject')}</Label>
                <Input value={form.email_subject} onChange={e => setForm(f => ({ ...f, email_subject: e.target.value }))} className="h-8 text-xs" />
                <p className="text-[10px] text-muted-foreground">Variables: {'{sitio}'}, {'{periodo}'}, {'{empresa}'}</p>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">{t('auto.email_body')}</Label>
                <Textarea value={form.email_body} onChange={e => setForm(f => ({ ...f, email_body: e.target.value }))} rows={5} className="text-xs" />
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button onClick={() => setStep(2)} disabled={!canProceedStep1} className="gap-2">
              {t('bulk.next_select_domains')} <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </>
      )}

      {/* STEP 2: Domain selection */}
      {step === 2 && (
        <>
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">{t('bulk.domain_selection')}</CardTitle>
                <Badge variant="secondary" className="text-xs">{t('bulk.selected_of').replace('{count}', String(selectedCount)).replace('{total}', String(siteRows.length))}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Search + actions */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder={t('bulk.search_placeholder')} className="h-8 text-xs pl-8" />
                </div>
                <Button variant="outline" size="sm" className="text-xs h-8" onClick={toggleAll}>
                  {filteredRows.every(r => r.selected)
                    ? t(searchQuery ? 'bulk.deselect_filtered' : 'bulk.deselect_all')
                    : t(searchQuery ? 'bulk.select_filtered' : 'bulk.select_all')}
                </Button>
              </div>

              {/* Table */}
              <div className="border border-border rounded-lg overflow-hidden">
                <div className="grid grid-cols-[40px_1fr_1fr_1fr] gap-2 px-3 py-2 bg-muted/50 text-[10px] font-medium text-muted-foreground uppercase tracking-wider border-b border-border">
                  <div></div>
                  <div>{t('bulk.domain_col')}</div>
                  <div>{t('bulk.client_col')}</div>
                  <div>{t('bulk.recipient_col')}</div>
                </div>
                <div className="max-h-[400px] overflow-y-auto divide-y divide-border">
                  {filteredRows.map(row => (
                    <div key={row.id} className={`grid grid-cols-[40px_1fr_1fr_1fr] gap-2 px-3 py-2 items-center hover:bg-muted/30 transition-colors ${row.selected ? "bg-primary/5" : ""}`}>
                      <Checkbox checked={row.selected} onCheckedChange={() => toggleSite(row.id)} />
                      <span className="text-xs truncate">{row.domain}</span>
                      <span className="text-xs text-muted-foreground truncate">{row.client || "—"}</span>
                      <Input
                        value={row.customEmail}
                        onChange={e => updateEmail(row.id, e.target.value)}
                        placeholder="name@company.example"
                        className="h-7 text-xs"
                      />
                    </div>
                  ))}
                  {filteredRows.length === 0 && (
                    <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                      {searchQuery ? t('bulk.no_results') : t('bulk.no_domains')}
                    </div>
                  )}
                </div>
              </div>

              {/* Summary */}
              {selectedCount > 0 && (
                <div className="flex items-center gap-4 text-xs text-muted-foreground pt-2">
                  <span className="flex items-center gap-1">
                    <Globe className="h-3 w-3" />
                    {t('bulk.domains_selected').replace('{count}', String(selectedCount))}
                  </span>
                  {siteRows.filter(r => r.selected && !r.customEmail.trim()).length > 0 && (
                    <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="h-3 w-3" />
                      {t('bulk.no_recipient').replace('{count}', String(siteRows.filter(r => r.selected && !r.customEmail.trim()).length))}
                    </span>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="flex justify-between">
            <Button variant="outline" onClick={() => setStep(1)} className="gap-2">
              <ArrowLeft className="h-4 w-4" /> {t('auto.back')}
            </Button>
            <Button onClick={handleCreate} disabled={creating || selectedCount === 0} className="gap-2">
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Layers className="h-4 w-4" />}
              {t('bulk.create_n').replace('{count}', String(selectedCount))}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
