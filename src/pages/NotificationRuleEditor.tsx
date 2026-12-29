import { useState, useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useNotificationRules } from "@/hooks/useNotificationRules";
import { fetchSmtpAccountOptions } from "@/utils/smtpAccounts";
import { useSites } from "@/hooks/useSites";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowLeft, CircleNotch as Loader2, Envelope as Mail, Gear as Settings, Globe, CaretDown as ChevronDown, Eye, PaperPlaneTilt as Send, Warning as AlertTriangle, Info } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { useLanguage } from "@/contexts/LanguageContext";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const SEVERITIES = [
{ value: 'critical', label: 'Critical', color: 'bg-black', textColor: 'text-white' },
{ value: 'high', label: 'High', color: 'bg-red-500', textColor: 'text-white' },
{ value: 'medium', label: 'Medium', color: 'bg-orange-500', textColor: 'text-white' },
{ value: 'low', label: 'Low', color: 'bg-yellow-500', textColor: 'text-black' },
{ value: 'info', label: 'Info', color: 'bg-blue-500', textColor: 'text-white' }
];

const DEFAULT_REALTIME_SUBJECT_ES = '⚠️ Alerta {severidad} en {dominio} — {tipo}';
const DEFAULT_REALTIME_SUBJECT_EN = '⚠️ {severidad} alert on {dominio} — {tipo}';
const DEFAULT_REALTIME_BODY_ES = `Se ha detectado una alerta de seguridad en tu sitio WordPress.

🌐 Dominio: {dominio}
🔴 Severidad: {severidad}
📋 Tipo: {tipo}
📝 Descripción: {descripcion}
📅 Fecha: {fecha}

Accede al panel SIEM para revisar los detalles completos.

— SIEM WordPress`;
const DEFAULT_REALTIME_BODY_EN = `A security alert has been detected on your WordPress site.

🌐 Domain: {dominio}
🔴 Severity: {severidad}
📋 Type: {tipo}
📝 Description: {descripcion}
📅 Date: {fecha}

Open the SIEM panel to review the full details.

— SIEM WordPress`;


interface FormState {
  name: string;
  smtp_account_id: string;
  recipients: string[];
  severities: string[];
  site_ids: string[];
  email_subject: string;
  email_body: string;
  enabled: boolean;
}

export default function NotificationRuleEditor() {
  const navigate = useNavigate();
  const { t, language } = useLanguage();
  const { id } = useParams<{id: string;}>();
  const isEditing = !!id;

  const DEFAULT_REALTIME_SUBJECT = language === 'en' ? DEFAULT_REALTIME_SUBJECT_EN : DEFAULT_REALTIME_SUBJECT_ES;
  const DEFAULT_REALTIME_BODY = language === 'en' ? DEFAULT_REALTIME_BODY_EN : DEFAULT_REALTIME_BODY_ES;

  const { rules, isLoading, createRule, updateRule, orgId } = useNotificationRules();
  const { profile } = useAuth();
  const { sites = [] } = useSites();

  const [saving, setSaving] = useState(false);
  const [sitesOpen, setSitesOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [testRecipient, setTestRecipient] = useState('');
  const [form, setForm] = useState<FormState>(() => ({
    name: '',
    smtp_account_id: '',
    recipients: [''],
    severities: [],
    site_ids: [],
    email_subject: language === 'en' ? DEFAULT_REALTIME_SUBJECT_EN : DEFAULT_REALTIME_SUBJECT_ES,
    email_body: language === 'en' ? DEFAULT_REALTIME_BODY_EN : DEFAULT_REALTIME_BODY_ES,
    enabled: true
  }));

  // Fetch SMTP accounts (vía RPC segura: nunca expone la password al cliente)
  const { data: smtpAccounts = [], isLoading: smtpLoading } = useQuery({
    queryKey: ['smtp-accounts', orgId],
    queryFn: async () => {
      if (!orgId) return [];
      return await fetchSmtpAccountOptions();
    },
    enabled: !!orgId
  });

  // Get user email for test send
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user?.email) setTestRecipient(user.email);
    });
  }, []);

  // Load existing rule for edit
  useEffect(() => {
    if (!isEditing || isLoading) return;
    const rule = rules.find((r) => r.id === id);
    if (!rule) return;
    setForm({
      name: rule.name,
      smtp_account_id: rule.smtp_account_id,
      recipients: (rule.recipients || []).length > 0 ? rule.recipients : [''],
      severities: rule.conditions?.severities || [],
      site_ids: rule.conditions?.site_ids || [],
      email_subject: rule.email_subject || DEFAULT_REALTIME_SUBJECT,
      email_body: rule.email_body || DEFAULT_REALTIME_BODY,
      enabled: rule.enabled
    });
  }, [isEditing, id, rules, isLoading]);

  // Auto-select SMTP if only one
  useEffect(() => {
    if (!form.smtp_account_id && smtpAccounts.length === 1 && !isEditing) {
      setForm((f) => ({ ...f, smtp_account_id: smtpAccounts[0].id }));
    }
  }, [smtpAccounts, form.smtp_account_id, isEditing]);



  const toggleSite = (siteId: string) => {
    setForm((f) => ({
      ...f,
      site_ids: f.site_ids.includes(siteId) ?
      f.site_ids.filter((s) => s !== siteId) :
      [...f.site_ids, siteId]
    }));
  };

  const toggleAllSites = () => {
    const allIds = sites.map((s) => s.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => form.site_ids.includes(id));
    setForm((f) => ({ ...f, site_ids: allSelected ? [] : allIds }));
  };

  const sitesTriggerLabel = () => {
    if (form.site_ids.length === 0) return t('notif_rule.all_domains');
    if (form.site_ids.length === 1) {
      const s = sites.find((s) => s.id === form.site_ids[0]);
      return s?.domain || t('notif_rule.one_domain');
    }
    return t('notif_rule.n_domains').replace('{count}', String(form.site_ids.length));
  };

  const handleSave = async () => {
    if (!orgId) return;
    if (!form.name.trim()) {toast.error(t('notif_rule.name_required'));return;}
    if (!form.smtp_account_id) {toast.error(t('notif_rule.smtp_required'));return;}
    const validRecipients = form.recipients.filter((r) => r.trim());
    if (validRecipients.length === 0) {toast.error(t('notif_rule.recipient_required'));return;}
    if (!form.email_subject.trim()) {toast.error(t('notif_rule.subject_required'));return;}

    setSaving(true);
    try {
      const conditions = {
        severities: form.severities,
        alert_types: [] as string[],
        site_ids: form.site_ids
      };

      const ruleData = {
        organization_id: orgId,
        name: form.name,
        enabled: form.enabled,
        rule_type: 'realtime' as const,
        smtp_account_id: form.smtp_account_id,
        recipients: validRecipients,
        conditions,
        digest_frequency: null,
        digest_hour: null,
        digest_day: null,
        next_digest_run: null,
        email_subject: form.email_subject,
        email_body: form.email_body
      };

      if (isEditing && id) {
        await updateRule.mutateAsync({ id, ...ruleData } as any);
        toast.success(t('notif_rule.rule_updated'));
      } else {
        await createRule.mutateAsync(ruleData as any);
        toast.success(t('notif_rule.rule_created'));
      }
      navigate("/app/security-settings?tab=connections");
    } catch (err: any) {
      toast.error(t('common.error') + ': ' + (err.message || t('notif_rule.unknown_error')));
    } finally {
      setSaving(false);
    }
  };

  const handleTestSend = async () => {
    if (!testRecipient.trim()) {toast.error(t('notif_rule.test_enter_email'));return;}
    if (!form.smtp_account_id) {toast.error(t('notif_rule.smtp_required'));return;}

    const selectedSmtp = smtpAccounts.find((a) => a.id === form.smtp_account_id);
    if (!selectedSmtp) {toast.error(t('notif_rule.smtp_not_found'));return;}

    setSendingTest(true);
    try {
      const previewSubject = renderPreview(form.email_subject);
      const previewBody = renderPreview(form.email_body);

      // Las credenciales se resuelven en servidor a partir de la cuenta.
      const { error } = await supabase.functions.invoke("test-smtp", {
        body: {
          smtp_account_id: selectedSmtp.id,
          test_recipient: testRecipient,
          organization_id: orgId,
          test_subject: previewSubject,
          test_body: previewBody
        }
      });

      if (error) throw error;
      toast.success(t('notif_rule.test_sent').replace('{email}', testRecipient));
    } catch (err: any) {
      toast.error(t('notif_rule.test_error') + ': ' + (err.message || t('notif_rule.unknown_error')));
    } finally {
      setSendingTest(false);
    }
  };

  const renderPreview = (text: string) => {
    const previewDomains = sites.
    filter((s) => form.site_ids.includes(s.id)).
    map((s) => s.domain).
    join(", ") || t('notif_rule.preview_domain_sample');
    return text.
    replace(/\{dominio\}/g, previewDomains).
    replace(/\{severidad\}/g, t('notif_rule.preview_severity_sample')).
    replace(/\{tipo\}/g, "auth.bruteforce").
    replace(/\{descripcion\}/g, t('notif_rule.preview_description_sample')).
    replace(/\{ip\}/g, "203.0.113.42").
    replace(/\{usuario\}/g, "admin").
    replace(/\{pais\}/g, "CN").
    replace(/\{ruta\}/g, "/wp-login.php").
    replace(/\{remediacion\}/g, t('notif_rule.preview_remediation_sample')).
    replace(/\{intentos\}/g, t('notif_rule.preview_attempts_sample')).
    replace(/\{wordpress\}/g, "6.5.2").
    replace(/\{fecha\}/g, new Date().toLocaleString(language));
  };

  if (isLoading) {
    return (
      <div className="space-y-4 p-4 max-w-3xl mx-auto">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>);

  }

  if (isEditing && !rules.find((r) => r.id === id) && !isLoading) {
    return (
      <div className="p-4 max-w-3xl mx-auto text-center py-20">
        <p className="text-muted-foreground">{t('notif_rule.not_found')}</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate("/app/security-settings?tab=connections")}>
          <ArrowLeft className="h-4 w-4 mr-2" /> {t('notif_rule.back')}
        </Button>
      </div>);

  }

  return (
    <div className="space-y-6 p-4 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/app/security-settings?tab=connections")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-lg font-semibold text-foreground">
              {isEditing ? t('notif_rule.edit_title') : t('notif_rule.new_title')}
            </h1>
            <p className="text-xs text-muted-foreground">{t('notif_rule.breadcrumb')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Label className="text-xs text-muted-foreground">{t('notif_rule.active')}</Label>
          <Switch checked={form.enabled} onCheckedChange={(enabled) => setForm((f) => ({ ...f, enabled }))} />
        </div>
      </div>

      {/* SMTP Warning */}
      {smtpAccounts.length === 0 && !smtpLoading &&
      <Card className="border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
          <CardContent className="flex items-start gap-3 py-3 px-4">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{t('notif_rule.no_smtp_title')}</p>
              <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                {t('notif_rule.no_smtp_desc')}
              </p>
            </div>
            <Button
            variant="outline" size="sm"
            className="shrink-0 text-xs border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-300"
            onClick={() => navigate("/app/settings/email")}>
              <Settings className="h-3 w-3 mr-1" /> {t('notif_rule.configure')}
            </Button>
          </CardContent>
        </Card>
      }



      {/* ── General ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">{t('notif_rule.general')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs">{t('notif_rule.rule_name')}</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder={t('notif_rule.rule_name_placeholder')} />
            
          </div>

          <div className="space-y-2">
            <Label className="text-xs">{t('notif_rule.domains_to_monitor')}</Label>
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
              <PopoverContent className="w-72 p-2" align="start">
                <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border mb-1">
                  <Checkbox
                    checked={sites.length > 0 && sites.every((s) => form.site_ids.includes(s.id))}
                    onCheckedChange={toggleAllSites}
                    id="all-sites-notif" />
                  
                  <label htmlFor="all-sites-notif" className="text-xs font-medium cursor-pointer">{t('notif_rule.select_all')}</label>
                </div>
                <div className="max-h-48 overflow-y-auto space-y-0.5">
                  {sites.map((s) =>
                  <div
                    key={s.id}
                    className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted/50 cursor-pointer"
                    onClick={() => toggleSite(s.id)}>
                      <Checkbox checked={form.site_ids.includes(s.id)} />
                      <span className="text-xs truncate">{s.domain}</span>
                    </div>
                  )}
                  {sites.length === 0 &&
                  <p className="text-xs text-muted-foreground px-2 py-2">{t('notif_rule.no_domains')}</p>
                  }
                </div>
              </PopoverContent>
            </Popover>
            <p className="text-[10px] text-muted-foreground">{t('notif_rule.empty_all_domains')}</p>
          </div>
        </CardContent>
      </Card>

      {/* ── Condiciones ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" /> {t('notif_rule.conditions')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs">{t('notif_rule.severities')}</Label>
            <div className="flex flex-wrap gap-2">
              {SEVERITIES.map((sev) => {
                const isSelected = form.severities.includes(sev.value);
                return (
                  <button
                    key={sev.value}
                    type="button"
                    onClick={() => {
                      setForm((f) => ({
                        ...f,
                        severities: isSelected ?
                        f.severities.filter((s) => s !== sev.value) :
                        [...f.severities, sev.value]
                      }));
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border-2 transition-all ${
                    isSelected ?
                    'border-primary bg-primary/10 text-foreground' :
                    'border-border text-muted-foreground hover:border-muted-foreground/50'}`
                    }>
                    <span className={`w-2 h-2 rounded-full ${sev.color}`} />
                    {t(`notif_rule.sev_${sev.value}`)}
                  </button>);

              })}
            </div>
            <p className="text-[10px] text-muted-foreground">{t('notif_rule.empty_all_severities')}</p>
          </div>
        </CardContent>
      </Card>



      {/* ── Email ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <Mail className="h-4 w-4" /> {t('notif_rule.email_config')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* SMTP Account */}
          <div className="space-y-2">
            <Label className="text-xs">{t('notif_rule.smtp_account')}</Label>
            {smtpAccounts.length > 0 ?
            <Select value={form.smtp_account_id} onValueChange={(v) => setForm((f) => ({ ...f, smtp_account_id: v }))}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder={t('notif_rule.select_smtp')} />
                </SelectTrigger>
                <SelectContent>
                  {smtpAccounts.map((a: any) =>
                <SelectItem key={a.id} value={a.id}>
                      <span className="font-medium">{a.label}</span>
                      <span className="text-muted-foreground ml-1.5">— {a.from_email}</span>
                    </SelectItem>
                )}
                </SelectContent>
              </Select> :

            <p className="text-xs text-muted-foreground">{t('notif_rule.no_smtp_accounts')}</p>
            }
          </div>

          {/* Recipients */}
          <div className="space-y-2">
            <Label className="text-xs">{t('notif_rule.recipients')}</Label>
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
                placeholder="admin@company.example"
                className="h-8 text-xs" />
              
                {form.recipients.length > 1 &&
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0"
              onClick={() => setForm((f) => ({ ...f, recipients: f.recipients.filter((_, idx) => idx !== i) }))}>
                    ×
                  </Button>
              }
              </div>
            )}
            <Button variant="outline" size="sm" className="text-xs h-7"
            onClick={() => setForm((f) => ({ ...f, recipients: [...f.recipients, ''] }))}>
              {t('notif_rule.add_recipient')}
            </Button>
          </div>

          {/* Subject */}
          <div className="space-y-2">
            <Label className="text-xs">{t('notif_rule.email_subject')}</Label>
            <Input
              value={form.email_subject}
              onChange={(e) => setForm((f) => ({ ...f, email_subject: e.target.value }))}
              className="h-8 text-xs" />
            
            <p className="text-[10px] text-muted-foreground">
              {t('notif_rule.variables_help')}
            </p>
          </div>

          {/* Body */}
          <div className="space-y-2">
            <Label className="text-xs">{t('notif_rule.email_body')}</Label>
            <Textarea
              value={form.email_body}
              onChange={(e) => setForm((f) => ({ ...f, email_body: e.target.value }))}
              rows={6}
              className="text-xs" />
            
          </div>

          {/* Preview & Test Send */}
          <div className="flex items-center gap-2 pt-3 border-t border-border flex-wrap">
            <Button variant="outline" size="sm" className="text-xs h-8 gap-1.5"
            onClick={() => setPreviewOpen(true)}>
              <Eye className="h-3 w-3" /> {t('notif_rule.preview')}
            </Button>
            <Button
              variant="outline" size="sm"
              className="text-xs h-8 gap-1.5 whitespace-nowrap"
              onClick={handleTestSend}
              disabled={sendingTest || !form.smtp_account_id || !testRecipient.trim()}>
              {sendingTest ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
              {t('notif_rule.test_send')}
            </Button>
            <div className="flex items-center gap-1.5 ml-auto">
              <span className="text-[11px] text-muted-foreground whitespace-nowrap">{t('notif_rule.send_test_to')}</span>
              <Input
                type="email"
                placeholder={t('notif_rule.test_dest_placeholder')}
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                className="h-8 text-xs w-[220px]" />
              
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Actions */}
      <div className="flex justify-end gap-3 pb-6">
        <Button variant="outline" onClick={() => navigate("/app/security-settings?tab=connections")}>
          {t('common.cancel')}
        </Button>
        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
          {isEditing ? t('notif_rule.update_rule') : t('notif_rule.create_rule')}
        </Button>
      </div>

      {/* Email Preview Dialog */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm">{t('notif_rule.preview_title')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">{t('notif_rule.subject_label')}</p>
              <p className="text-sm font-medium text-foreground bg-muted/50 rounded px-3 py-2">
                {renderPreview(form.email_subject)}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">{t('notif_rule.body_label')}</p>
              <div className="border border-border rounded-lg overflow-hidden">
                <div className="bg-muted/30 px-4 py-2 border-b border-border">
                  <p className="text-[10px] text-muted-foreground">
                    {t('notif_rule.from_label')} {smtpAccounts.find((a: any) => a.id === form.smtp_account_id)?.from_email || t('notif_rule.preview_from_fallback')}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {t('notif_rule.to_label')} {form.recipients.filter((r) => r.trim()).join(", ") || t('notif_rule.preview_to_fallback')}
                  </p>
                </div>
                <div className="px-4 py-3 bg-background">
                  <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                    {renderPreview(form.email_body)}
                  </p>
                </div>
              </div>
            </div>
            <p className="text-[10px] text-muted-foreground text-center">
              {t('notif_rule.variables_note')}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
