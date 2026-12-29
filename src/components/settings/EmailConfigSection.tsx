import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Envelope as Mail, PaperPlaneTilt as Send, FloppyDisk as Save, CircleNotch as Loader2, CheckCircle as CheckCircle2, XCircle, Trash as Trash2, Warning as AlertTriangle, Plus, Pencil as Edit2, X } from "@phosphor-icons/react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useLanguage } from "@/contexts/LanguageContext";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { fetchSmtpAccountOptions, type SmtpAccountOption } from "@/utils/smtpAccounts";

type SmtpAccount = SmtpAccountOption;

interface SmtpFormData {
  label: string;
  host: string;
  port: number;
  encryption: "none" | "tls" | "ssl" | "starttls";
  username: string;
  password: string;
  from_email: string;
  from_name: string;
}

const DEFAULT_FORM: SmtpFormData = {
  label: "",
  host: "",
  port: 587,
  encryption: "starttls",
  username: "",
  password: "",
  from_email: "",
  from_name: ""
};

export function EmailConfigSection() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();
  const [accounts, setAccounts] = useState<SmtpAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<SmtpFormData>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [connectionVerified, setConnectionVerified] = useState(false);
  const [hasExistingPassword, setHasExistingPassword] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [lastTestError, setLastTestError] = useState<{ error: string; suggestion: string; error_code?: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    if (!profile?.organization_id) return;
    try {
      const options = await fetchSmtpAccountOptions();
      const sorted = [...options].sort((a, b) => a.created_at.localeCompare(b.created_at));
      setAccounts(sorted);
    } catch (err) {
      console.error("Error loading SMTP accounts:", err);
    } finally {
      setLoading(false);
    }
  }, [profile?.organization_id]);

  useEffect(() => {
    if (profile?.organization_id) {
      loadAccounts();
    } else {
      setLoading(false);
    }
  }, [profile?.organization_id, loadAccounts]);

  const openAddForm = () => {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setConnectionVerified(false);
    setHasExistingPassword(false);
    setPasswordTouched(false);
    setLastTestError(null);
    setFormOpen(true);
  };

  const openEditForm = (account: SmtpAccount) => {
    setEditingId(account.id);
    setForm({
      label: account.label,
      host: account.host,
      port: account.port,
      encryption: account.encryption as SmtpFormData["encryption"],
      username: account.username || "",
      password: "",
      from_email: account.from_email,
      from_name: account.from_name || ""
    });
    setConnectionVerified(false);
    // has_password null = fallback sin RPC: asumimos que existe para no forzar reteclearla.
    setHasExistingPassword(account.has_password !== false);
    setPasswordTouched(false);
    setLastTestError(null);
    setFormOpen(true);
  };

  const updateForm = (updates: Partial<SmtpFormData>) => {
    setConnectionVerified(false);
    setForm((prev) => ({ ...prev, ...updates }));
  };

  const handleTest = async () => {
    if (!profile?.organization_id || !profile?.email) return;
    if (!form.host || !form.from_email) {
      toast({ title: t('smtp.incomplete_config'), description: t('smtp.complete_fields'), variant: "destructive" });
      return;
    }

    setTesting(true);
    try {
      // Si se edita sin tocar la contraseña, no viaja al cliente: test-smtp la
      // resuelve en servidor a partir de smtp_account_id.
      const { data, error } = await supabase.functions.invoke("test-smtp", {
        body: {
          smtp_account_id: editingId || undefined,
          host: form.host,
          port: form.port,
          encryption: form.encryption,
          username: form.username,
          password: passwordTouched ? form.password : "",
          from_email: form.from_email,
          from_name: form.from_name,
          test_recipient: profile.email,
          organization_id: profile.organization_id
        }
      });

      if (error) throw error;

      if (data?.success) {
        setConnectionVerified(true);
        setLastTestError(null);
        toast({ title: t('smtp.test_success'), description: t('smtp.test_sent_to').replace('{email}', profile.email) });
      } else {
        setConnectionVerified(false);
        setLastTestError({ error: data?.error || "Unknown error", suggestion: data?.suggestion || "", error_code: data?.error_code });
        toast({ title: t('smtp.test_failed'), description: data?.error || t('smtp.connect_error'), variant: "destructive" });
      }
    } catch (err: any) {
      setConnectionVerified(false);
      setLastTestError({ error: err.message, suggestion: t('smtp.retry_suggestion') });
      toast({ title: t('common.error'), description: err.message, variant: "destructive" });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!profile?.organization_id) return;
    if (!connectionVerified) {
      toast({ title: t('smtp.test_required'), description: t('smtp.test_required_desc'), variant: "destructive" });
      return;
    }
    if (!form.label.trim()) {
      toast({ title: t('smtp.name_required'), description: t('smtp.name_required_desc'), variant: "destructive" });
      return;
    }
    if (!form.host || !form.from_email) {
      toast({ title: t('smtp.fields_required'), description: t('smtp.fields_required_desc'), variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const record: Record<string, unknown> = {
        organization_id: profile.organization_id,
        label: form.label.trim(),
        host: form.host,
        port: form.port,
        encryption: form.encryption,
        username: form.username || null,
        from_email: form.from_email,
        from_name: form.from_name || null,
        last_test_at: new Date().toISOString(),
        last_test_success: true,
        updated_at: new Date().toISOString()
      };
      // Al editar sin tocar la contraseña se omite la columna para conservar la
      // guardada (el cliente no puede leerla para re-enviarla).
      if (!editingId || passwordTouched) {
        record.password = form.password || null;
      }

      if (editingId) {
        const { error } = await supabase
          .from("smtp_accounts")
          .update(record)
          .eq("id", editingId);
        if (error) throw error;
        toast({ title: t('smtp.account_updated') });
      } else {
        const { error } = await supabase
          .from("smtp_accounts")
          .insert(record as any);
        if (error) throw error;
        toast({ title: t('smtp.account_added') });
      }

      setFormOpen(false);
      await loadAccounts();
    } catch (err: any) {
      toast({ title: t('smtp.save_error'), description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      const { error } = await supabase.from("smtp_accounts").delete().eq("id", id);
      if (error) throw error;
      toast({ title: t('smtp.account_deleted'), description: t('smtp.deleted_warning') });
      await loadAccounts();
    } catch (err: any) {
      toast({ title: t('smtp.delete_error'), description: err.message, variant: "destructive" });
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  };

  if (!profile?.organization_id) {
    return (
      <Card>
        <CardContent className="p-6">
          <p className="text-sm text-muted-foreground">{t('smtp.need_org')}</p>
        </CardContent>
      </Card>
    );
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <LoadingSpinner message={t('common.loading')} />
        </CardContent>
      </Card>
    );
  }

  const isGmailHost = (host: string, username: string, fromEmail: string) => {
    const h = (host || "").toLowerCase();
    const u = (username || "").toLowerCase();
    const f = (fromEmail || "").toLowerCase();
    return h.includes("gmail.com") || u.endsWith("@gmail.com") || f.endsWith("@gmail.com");
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium text-foreground">{t('smtp.accounts_title')}</h3>
        </div>
        <Button size="sm" className="text-xs h-8 gap-1.5" onClick={openAddForm}>
          <Plus className="h-3 w-3" /> {t('smtp.add_account')}
        </Button>
      </div>

      {accounts.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="p-6 text-center">
            <Mail className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">{t('smtp.no_accounts')}</p>
            <p className="text-xs text-muted-foreground mt-1">{t('smtp.add_to_send')}</p>
          </CardContent>
        </Card>
      )}

      {accounts.map((account) => (
        <Card key={account.id}>
          <CardContent className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="p-2 rounded-lg bg-primary/10 shrink-0">
                  <Mail className="h-4 w-4 text-primary" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-foreground">{account.label}</p>
                    {account.last_test_success === true && (
                      <Badge variant="outline" className="text-green-600 border-green-200 bg-green-50 dark:bg-green-950/30 dark:border-green-800 text-[10px] h-5">
                        <CheckCircle2 className="h-2.5 w-2.5 mr-0.5" /> {t('smtp.verified')}
                      </Badge>
                    )}
                    {account.last_test_success === false && (
                      <Badge variant="outline" className="text-destructive border-destructive/20 bg-destructive/5 text-[10px] h-5">
                        <XCircle className="h-2.5 w-2.5 mr-0.5" /> {t('smtp.failed')}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-4 mt-1">
                    <p className="text-xs text-muted-foreground">{account.host}:{account.port}</p>
                    <p className="text-xs text-muted-foreground">{account.from_email}</p>
                    {account.from_name && <p className="text-xs text-muted-foreground">({account.from_name})</p>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEditForm(account)}>
                  <Edit2 className="h-3 w-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                  onClick={() => setConfirmDeleteId(account.id)}
                  disabled={deletingId === account.id}
                >
                  {deletingId === account.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}

      {/* Add/Edit Form Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {editingId ? t('smtp.edit_title') : t('smtp.new_title')}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="space-y-2">
              <Label className="text-xs">{t('smtp.label')}</Label>
              <Input
                value={form.label}
                onChange={(e) => updateForm({ label: e.target.value })}
                placeholder={t('smtp.label_placeholder')}
                className="h-8 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs">{t('smtp.server')}</Label>
                <Input
                  value={form.host}
                  onChange={(e) => updateForm({ host: e.target.value })}
                  placeholder="smtp.company.example"
                  className="h-8 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-2">
                  <Label className="text-xs">{t('smtp.port')}</Label>
                  <Input
                    type="number"
                    value={form.port}
                    onChange={(e) => updateForm({ port: parseInt(e.target.value) || 587 })}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">{t('smtp.encryption')}</Label>
                  <Select value={form.encryption} onValueChange={(v: SmtpFormData["encryption"]) => updateForm({ encryption: v })}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="starttls">STARTTLS</SelectItem>
                      <SelectItem value="tls">TLS</SelectItem>
                      <SelectItem value="ssl">SSL</SelectItem>
                      <SelectItem value="none">{t('smtp.none')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs">{t('smtp.username')}</Label>
                <Input
                  value={form.username}
                  onChange={(e) => updateForm({ username: e.target.value })}
                  placeholder="user@company.example"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">{t('smtp.password')}</Label>
                <Input
                  type="password"
                  placeholder={hasExistingPassword ? "••••••••" : t('smtp.password_placeholder')}
                  value={form.password}
                  onChange={(e) => {
                    setPasswordTouched(true);
                    updateForm({ password: e.target.value });
                  }}
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs">{t('smtp.from_email')}</Label>
                <Input
                  value={form.from_email}
                  onChange={(e) => updateForm({ from_email: e.target.value })}
                  placeholder="security@company.example"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">{t('smtp.from_name')}</Label>
                <Input
                  value={form.from_name}
                  onChange={(e) => updateForm({ from_name: e.target.value })}
                  placeholder="My Company Security"
                  className="h-8 text-xs"
                />
              </div>
            </div>

            {lastTestError && !connectionVerified && (
              <div className="flex items-start gap-2 p-3 rounded-lg border border-destructive/30 bg-destructive/5">
                <AlertTriangle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                <div className="space-y-1.5 min-w-0">
                  <p className="text-xs font-medium text-destructive">{lastTestError.error}</p>
                  {lastTestError.suggestion && <p className="text-xs text-muted-foreground">{lastTestError.suggestion}</p>}
                  {lastTestError.error_code === "AUTH_ERROR" && isGmailHost(form.host, form.username, form.from_email) && (
                    <div className="mt-2 pt-2 border-t border-destructive/20">
                      <p className="text-xs font-medium text-foreground mb-1">{t('smtp.gmail_steps_title')}</p>
                      <ol className="text-xs text-muted-foreground space-y-1 list-decimal pl-4">
                        <li>
                          {t('smtp.gmail_step_1_pre')}{" "}
                          <a
                            href="https://myaccount.google.com/apppasswords"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary underline break-all"
                          >
                            myaccount.google.com/apppasswords
                          </a>
                        </li>
                        <li>{t('smtp.gmail_step_2')}</li>
                        <li>{t('smtp.gmail_step_3')}</li>
                      </ol>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          <DialogFooter className="flex items-center justify-between sm:justify-between">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="text-xs h-8 gap-1.5" onClick={handleTest} disabled={testing || !form.host}>
                {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                {t('smtp.test_connection')}
              </Button>
              {connectionVerified && (
                <Badge variant="outline" className="text-green-600 border-green-200 bg-green-50 dark:bg-green-950/30 dark:border-green-800 text-[10px]">
                  <CheckCircle2 className="h-2.5 w-2.5 mr-0.5" /> {t('smtp.verified')}
                </Badge>
              )}
            </div>
            <Button size="sm" className="text-xs h-8 gap-1.5" onClick={handleSave} disabled={saving || !connectionVerified}>
              {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
              {editingId ? t('common.update') : t('smtp.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!confirmDeleteId} onOpenChange={() => setConfirmDeleteId(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-sm">{t('smtp.delete_confirm')}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            {t('smtp.delete_confirm_desc')}
          </p>
          <DialogFooter>
            <Button variant="outline" size="sm" className="text-xs" onClick={() => setConfirmDeleteId(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" size="sm" className="text-xs" onClick={() => confirmDeleteId && handleDelete(confirmDeleteId)} disabled={!!deletingId}>
              {deletingId ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
