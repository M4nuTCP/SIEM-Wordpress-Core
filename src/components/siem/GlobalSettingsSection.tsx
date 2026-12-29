import { useState, useEffect, useCallback } from 'react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useSites } from '@/hooks/useSites';
import { Shield, Globe, CircleNotch as Loader2, Info, Lightning as Zap, HardDrives as Server, CheckCircle as CheckCircle2, BookOpen, Bell, Envelope as Mail, Plus, X } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { useAuth } from '@/hooks/useAuth';
import { useQuery } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import { SIEM_ADVANCED_MODE_QUERY_KEY } from '@/hooks/useSIEMAdvancedMode';
import { fetchSmtpAccountOptions } from '@/utils/smtpAccounts';

interface SettingState {
  enabled: boolean;
  site_ids: string[];
  // all_sites: aplica a todos los sitios de la org de forma dinámica, también a
  // los que se añadan después. Con false, manda la lista site_ids.
  all_sites?: boolean;
}

interface AlertGroupingSetting {
  enabled: boolean;
  window_minutes: number;
  email_grouping_enabled: boolean;
  site_ids: string[];
}

interface HeartbeatDisconnectSetting {
  enabled: boolean;
  timeout_hours: number;
  cooldown_hours: number;
  recipients: string[];
  smtp_account_id: string | null;
}

const DEFAULT_HEARTBEAT_DISCONNECT: HeartbeatDisconnectSetting = {
  enabled: false,
  timeout_hours: 26,
  cooldown_hours: 24,
  recipients: [],
  smtp_account_id: null,
};

const DEFAULT_ALERT_GROUPING: AlertGroupingSetting = {
  enabled: true,
  window_minutes: 60,
  email_grouping_enabled: true,
  site_ids: [],
};

function parseEmails(value: string): string[] {
  const seen = new Set<string>();
  return value
    .split(/[\s,;]+/)
    .map(email => email.trim().toLowerCase())
    .filter(email => email.length > 0 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    .filter(email => {
      if (seen.has(email)) return false;
      seen.add(email);
      return true;
    });
}

function SiteSelector({
  sites,
  selectedIds,
  saving,
  onToggleSite,
  onSelectAll,
  label,
  idPrefix,
  minSites,
  allSites = false









}: {sites: any[] | undefined;selectedIds: string[];saving: boolean;onToggleSite: (siteId: string, checked: boolean) => void;onSelectAll: (checked: boolean) => void;label: string;idPrefix: string;minSites?: number;allSites?: boolean;}) {
  const { t } = useLanguage();
  const allSelected = allSites || (!!sites && sites.length > 0 && selectedIds.length === sites.length);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium">{label}</span>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${idPrefix}-select-all`}
            checked={allSelected}
            onCheckedChange={(checked) => onSelectAll(!!checked)}
            disabled={saving} />
          
          <Label htmlFor={`${idPrefix}-select-all`} className="text-xs text-muted-foreground cursor-pointer">
            {t('gss.select_all')}
          </Label>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {sites?.map((site) => {
          const isSelected = allSites || selectedIds.includes(site.id);
          return (
            <div
              key={site.id}
              className={`flex items-center gap-3 rounded-lg border p-3 transition-colors ${
              isSelected ? 'border-primary/40 bg-primary/5' : 'border-border'}`
              }>
              
              <Checkbox
                id={`${idPrefix}-site-${site.id}`}
                checked={isSelected}
                onCheckedChange={(checked) => onToggleSite(site.id, !!checked)}
                disabled={saving} />
              
              <Label htmlFor={`${idPrefix}-site-${site.id}`} className="flex-1 cursor-pointer">
                <div className="text-sm font-medium">{site.domain}</div>
                <div className="text-xs text-muted-foreground">{site.name}</div>
              </Label>
              {isSelected &&
              <Badge variant="outline" className="text-[10px]">{t('gss.included')}</Badge>
              }
            </div>);

        })}
      </div>

      {minSites && !allSites && selectedIds.length < minSites &&
      <Alert variant="destructive" className="border-destructive/20 bg-destructive/5">
          <Info className="h-4 w-4" />
          <AlertDescription className="text-sm">
            {t('gss.select_min')} {minSites} {t('gss.sites_effect')}
          </AlertDescription>
        </Alert>
      }
    </div>);

}

export function GlobalSettingsSection() {
  const [autoblock, setAutoblock] = useState<SettingState>({ enabled: false, site_ids: [] });
  const [autoResolve, setAutoResolve] = useState<SettingState>({ enabled: false, site_ids: [] });
  const [alertGrouping, setAlertGrouping] = useState<AlertGroupingSetting>(DEFAULT_ALERT_GROUPING);
  const [heartbeatDisconnect, setHeartbeatDisconnect] = useState<HeartbeatDisconnectSetting>(DEFAULT_HEARTBEAT_DISCONNECT);
  const [heartbeatRecipientDraft, setHeartbeatRecipientDraft] = useState('');
  
  const [advancedSiem, setAdvancedSiem] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const { toast } = useToast();
  const { t } = useLanguage();
  const { sites } = useSites();
  const { profile, loading: authLoading, isAdmin } = useAuth();
  const orgId = profile?.organization_id ?? null;
  const queryClient = useQueryClient();

  const { data: smtpAccounts = [] } = useQuery({
    queryKey: ['smtp-accounts', orgId],
    queryFn: async () => {
      if (!orgId) return [];
      return await fetchSmtpAccountOptions();
    },
    enabled: !!orgId,
  });

  const loadSettings = useCallback(async (organizationId: string) => {
    try {
      setLoading(true);
      const { data: settings } = await supabase
        .from('organization_settings')
        .select('setting_key, setting_value')
        .eq('organization_id', organizationId)
        .in('setting_key', ['cross_site_autoblock', 'auto_resolve_on_block', 'alert_grouping', 'siem_advanced_mode', 'heartbeat_disconnect_alerts']);

      // Conjunto de sitios vivos de la org para descartar site_ids huérfanos
      // (sitios borrados que siguen en la lista).
      // Solo se sanea si ya hay sitios cargados, para no vaciar la lista en un
      // estado transitorio (sites aún sin resolver).
      const hasSites = (sites?.length ?? 0) > 0;
      const liveSiteIds = new Set((sites ?? []).map((s) => s.id));

      settings?.forEach((s) => {
        const val = s.setting_value as {enabled?: boolean;site_ids?: string[];all_sites?: boolean;};
        const rawSiteIds = val.site_ids ?? [];
        const cleanedSiteIds = hasSites ? rawSiteIds.filter((id) => liveSiteIds.has(id)) : rawSiteIds;
        const state: SettingState = {
          enabled: val.enabled ?? false,
          site_ids: cleanedSiteIds,
          all_sites: val.all_sites === true,
        };
        if (s.setting_key === 'cross_site_autoblock') setAutoblock(state);
        if (s.setting_key === 'auto_resolve_on_block') setAutoResolve(state);
        if (s.setting_key === 'alert_grouping') {
          const raw = s.setting_value as Partial<AlertGroupingSetting>;
          const windowMinutes = Number(raw.window_minutes) || DEFAULT_ALERT_GROUPING.window_minutes;
          setAlertGrouping({
            ...DEFAULT_ALERT_GROUPING,
            ...raw,
            enabled: raw.enabled ?? DEFAULT_ALERT_GROUPING.enabled,
            email_grouping_enabled: raw.email_grouping_enabled ?? DEFAULT_ALERT_GROUPING.email_grouping_enabled,
            window_minutes: [15, 60, 1440].includes(windowMinutes) ? windowMinutes : DEFAULT_ALERT_GROUPING.window_minutes,
            site_ids: Array.isArray(raw.site_ids) ? raw.site_ids : [],
          });
        }

        if (s.setting_key === 'siem_advanced_mode') setAdvancedSiem(val.enabled ?? false);
        if (s.setting_key === 'heartbeat_disconnect_alerts') {
          const setting = {
            ...DEFAULT_HEARTBEAT_DISCONNECT,
            ...(s.setting_value as Partial<HeartbeatDisconnectSetting>),
          };
          setting.timeout_hours = Number(setting.timeout_hours) || DEFAULT_HEARTBEAT_DISCONNECT.timeout_hours;
          setting.cooldown_hours = Number(setting.cooldown_hours) || DEFAULT_HEARTBEAT_DISCONNECT.cooldown_hours;
          setting.recipients = Array.isArray(setting.recipients) ? setting.recipients : [];
          setting.smtp_account_id = setting.smtp_account_id || null;
          setHeartbeatDisconnect(setting);
        }
      });
    } catch (error) {
      console.error('Error loading org settings:', error);
    } finally {
      setLoading(false);
    }
  }, [sites]);

  useEffect(() => {
    if (authLoading) return;
    if (!orgId) {
      setLoading(false);
      return;
    }
    loadSettings(orgId);
  }, [authLoading, orgId, loadSettings]);

  // Guard de escritura: la RLS de organization_settings exige rol admin.
  // Sin este check, un siem_manager recibiría un error RLS silencioso al togglear.
  const ensureCanWrite = (): boolean => {
    if (!isAdmin) {
      toast({
        title: t('gss.admin_only_title'),
        description: t('gss.admin_only_desc'),
        variant: 'destructive',
      });
      return false;
    }
    return true;
  };

  const saveSetting = async (key: string, value: SettingState) => {
    if (!orgId || !ensureCanWrite()) return;
    setSavingKey(key);
    try {
      const { error } = await supabase.
      from('organization_settings').
      upsert({
        organization_id: orgId,
        setting_key: key,
        setting_value: value as any,
        updated_at: new Date().toISOString()
      }, { onConflict: 'organization_id,setting_key' });

      if (error) throw error;

      if (key === 'cross_site_autoblock') setAutoblock(value);
      if (key === 'auto_resolve_on_block') setAutoResolve(value);
    } catch (error: any) {
      console.error('Error saving setting:', error);
      toast({ title: t('gss.error'), description: t('gss.save_error'), variant: 'destructive' });
    } finally {
      setSavingKey(null);
    }
  };

  const [openAccordion, setOpenAccordion] = useState<string | undefined>(undefined);

  const handleToggle = async (key: string, current: SettingState, enabled: boolean) => {
    // Al activar sin selección previa, se marca all_sites (dinámico) en vez de
    // congelar una foto de site_ids que quedaría desactualizada al borrar sitios.
    const shouldDefaultAllSites = enabled && !current.all_sites && current.site_ids.length === 0;
    await saveSetting(key, {
      enabled,
      site_ids: shouldDefaultAllSites ? [] : current.site_ids,
      all_sites: shouldDefaultAllSites ? true : (current.all_sites ?? false),
    });
    if (enabled) {
      const accordionValue = key === 'cross_site_autoblock' ? 'autoblock' : 'autoresolve';
      setOpenAccordion(accordionValue);
    }
  };

  const handleSiteToggle = async (key: string, current: SettingState, siteId: string, checked: boolean) => {
    // Tocar un sitio individual "materializa" la selección: sale del modo
    // all_sites y pasa a una lista explícita.
    if (current.all_sites) {
      const allIds = (sites ?? []).map((s) => s.id);
      const newIds = checked ? allIds : allIds.filter((id) => id !== siteId);
      await saveSetting(key, { ...current, all_sites: false, site_ids: newIds });
      return;
    }
    const newIds = checked ?
    [...current.site_ids, siteId] :
    current.site_ids.filter((id) => id !== siteId);
    await saveSetting(key, { ...current, all_sites: false, site_ids: newIds });
  };

  const handleSelectAll = async (key: string, current: SettingState, checked: boolean) => {
    // "Seleccionar todo" usa all_sites dinámico; deseleccionar todo lo vacía.
    await saveSetting(key, { ...current, all_sites: checked, site_ids: [] });
  };

  const saveAlertGrouping = async (next: AlertGroupingSetting) => {
    if (!orgId || !ensureCanWrite()) return;
    const normalized: AlertGroupingSetting = {
      enabled: !!next.enabled,
      window_minutes: [15, 60, 1440].includes(Number(next.window_minutes)) ? Number(next.window_minutes) : 60,
      email_grouping_enabled: !!next.email_grouping_enabled,
      site_ids: Array.isArray(next.site_ids) ? next.site_ids : [],
    };

    setSavingKey('alert_grouping');
    try {
      const { error } = await supabase
        .from('organization_settings')
        .upsert({
          organization_id: orgId,
          setting_key: 'alert_grouping',
          setting_value: normalized as any,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,setting_key' });

      if (error) throw error;
      setAlertGrouping(normalized);
      toast({
        title: normalized.enabled ? t('gss.grouping_enabled') : t('gss.grouping_disabled'),
        description: t('gss.grouping_saved'),
      });
    } catch (error: any) {
      console.error('Error saving alert grouping:', error);
      toast({ title: t('gss.error'), description: t('gss.save_error'), variant: 'destructive' });
    } finally {
      setSavingKey(null);
    }
  };

  const saveHeartbeatDisconnect = async (next: HeartbeatDisconnectSetting) => {
    if (!orgId || !ensureCanWrite()) return;
    const normalized: HeartbeatDisconnectSetting = {
      enabled: !!next.enabled,
      timeout_hours: Math.min(168, Math.max(8, Number(next.timeout_hours) || 26)),
      cooldown_hours: Math.min(168, Math.max(1, Number(next.cooldown_hours) || 24)),
      recipients: next.recipients,
      smtp_account_id: next.smtp_account_id || null,
    };

    if (normalized.enabled && (normalized.recipients.length === 0 || !normalized.smtp_account_id)) {
      toast({
        title: t('gss.heartbeat_missing_delivery'),
        description: t('gss.heartbeat_missing_delivery_desc'),
        variant: 'destructive',
      });
      return;
    }

    setSavingKey('heartbeat_disconnect_alerts');
    try {
      const { error } = await supabase
        .from('organization_settings')
        .upsert({
          organization_id: orgId,
          setting_key: 'heartbeat_disconnect_alerts',
          setting_value: normalized as any,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,setting_key' });

      if (error) throw error;
      setHeartbeatDisconnect(normalized);
      setHeartbeatRecipientDraft('');
      toast({
        title: normalized.enabled ? t('gss.heartbeat_enabled') : t('gss.heartbeat_disabled'),
        description: t('gss.heartbeat_saved'),
      });
    } catch (error: any) {
      console.error('Error saving heartbeat disconnect alerts:', error);
      toast({ title: t('gss.error'), description: t('gss.save_error'), variant: 'destructive' });
    } finally {
      setSavingKey(null);
    }
  };

  const addHeartbeatRecipient = async () => {
    const [email] = parseEmails(heartbeatRecipientDraft);
    if (!email) {
      toast({ title: t('gss.invalid_email'), description: t('gss.invalid_email_desc'), variant: 'destructive' });
      return;
    }
    if (heartbeatDisconnect.recipients.includes(email)) {
      setHeartbeatRecipientDraft('');
      return;
    }
    await saveHeartbeatDisconnect({
      ...heartbeatDisconnect,
      recipients: [...heartbeatDisconnect.recipients, email],
      smtp_account_id: heartbeatDisconnect.smtp_account_id || smtpAccounts[0]?.id || null,
    });
  };

  const removeHeartbeatRecipient = async (email: string) => {
    await saveHeartbeatDisconnect({
      ...heartbeatDisconnect,
      recipients: heartbeatDisconnect.recipients.filter(recipient => recipient !== email),
      smtp_account_id: heartbeatDisconnect.smtp_account_id || smtpAccounts[0]?.id || null,
    });
  };

  if (loading) {
    return <LoadingSpinner message={t('common.loading')} />;
  }

  if (!orgId) {
    return (
      <Alert>
        <Info className="h-4 w-4" />
        <AlertDescription>
          {t('gss.needs_org')}
        </AlertDescription>
      </Alert>);

  }

  return (
    <div className="space-y-6">
      {!isAdmin && (
        <Alert className="border-border bg-muted/50">
          <Info className="h-4 w-4" />
          <AlertDescription className="text-sm">
            <strong>{t('gss.admin_only_title')}</strong> {t('gss.admin_only_desc')}
          </AlertDescription>
        </Alert>
      )}
      <Accordion type="single" collapsible className="w-full space-y-4" value={openAccordion} onValueChange={setOpenAccordion}>
        {/* Heartbeat Disconnect Alerts */}
        <AccordionItem value="heartbeat" className="border rounded-lg bg-card shadow-medium">
          <div className="flex items-center justify-between px-6 py-4">
            <AccordionTrigger className="flex-1 hover:no-underline p-0 [&>svg]:ml-2">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center shrink-0">
                  <Bell className="h-5 w-5 text-warning" />
                </div>
                <div className="text-left">
                  <div className="text-base font-semibold">{t('gss.heartbeat_alerts')}</div>
                </div>
              </div>
            </AccordionTrigger>
            <div className="flex items-center gap-3 ml-4 shrink-0">
              {savingKey === 'heartbeat_disconnect_alerts' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              <Badge variant={heartbeatDisconnect.enabled ? 'default' : 'secondary'}>
                {heartbeatDisconnect.enabled ? t('gss.activated') : t('gss.deactivated')}
              </Badge>
              <Switch
                checked={heartbeatDisconnect.enabled}
                onCheckedChange={(enabled) => {
                  const next = {
                    ...heartbeatDisconnect,
                    enabled,
                    smtp_account_id: heartbeatDisconnect.smtp_account_id || smtpAccounts[0]?.id || null,
                    recipients: heartbeatDisconnect.recipients,
                  };
                  saveHeartbeatDisconnect(next);
                  if (enabled) setOpenAccordion('heartbeat');
                }}
                disabled={savingKey !== null || !isAdmin}
              />
            </div>
          </div>
          <AccordionContent className="px-6 pb-6 pt-0">
            <div className="space-y-4">
              <Alert className="border-border bg-muted/50">
                <Info className="h-4 w-4" />
                <AlertDescription className="text-sm">
                  <strong>{t('gss.heartbeat_how')}</strong> {t('gss.heartbeat_how_desc')}
                </AlertDescription>
              </Alert>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="heartbeat-timeout" className="text-xs">{t('gss.heartbeat_timeout')}</Label>
                  <Select
                    value={String(heartbeatDisconnect.timeout_hours)}
                    onValueChange={(value) => saveHeartbeatDisconnect({ ...heartbeatDisconnect, timeout_hours: Number(value) })}
                    disabled={savingKey !== null || !isAdmin}
                  >
                    <SelectTrigger id="heartbeat-timeout">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="12">12h</SelectItem>
                      <SelectItem value="24">24h</SelectItem>
                      <SelectItem value="26">26h</SelectItem>
                      <SelectItem value="48">48h</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="heartbeat-smtp" className="text-xs">{t('gss.heartbeat_smtp')}</Label>
                  <Select
                    value={heartbeatDisconnect.smtp_account_id || smtpAccounts[0]?.id || ''}
                    onValueChange={(value) => saveHeartbeatDisconnect({ ...heartbeatDisconnect, smtp_account_id: value })}
                    disabled={savingKey !== null || !isAdmin || smtpAccounts.length === 0}
                  >
                    <SelectTrigger id="heartbeat-smtp">
                      <SelectValue placeholder={t('gss.heartbeat_smtp_placeholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      {smtpAccounts.map(account => (
                        <SelectItem key={account.id} value={account.id}>
                          {account.label || account.from_email}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="heartbeat-recipients" className="text-xs">{t('gss.heartbeat_recipients')}</Label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    id="heartbeat-recipients"
                    type="email"
                    value={heartbeatRecipientDraft}
                    onChange={(event) => setHeartbeatRecipientDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addHeartbeatRecipient();
                      }
                    }}
                    placeholder="security@company.example"
                    disabled={savingKey !== null || !isAdmin}
                  />
                  <Button
                    type="button"
                    onClick={addHeartbeatRecipient}
                    disabled={savingKey !== null || !isAdmin}
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    {t('gss.add_recipient')}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t('gss.heartbeat_recipients_hint')}</p>
                {heartbeatDisconnect.recipients.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {heartbeatDisconnect.recipients.map(email => (
                      <Badge key={email} variant="secondary" className="gap-1.5 rounded-md px-2.5 py-1 font-normal">
                        {email}
                        <button
                          type="button"
                          className="rounded-sm text-muted-foreground hover:text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                          onClick={() => removeHeartbeatRecipient(email)}
                          disabled={savingKey !== null || !isAdmin}
                          aria-label={t('gss.remove_recipient')}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              {smtpAccounts.length === 0 && (
                <Alert variant="destructive" className="border-destructive/20 bg-destructive/5">
                  <Mail className="h-4 w-4" />
                  <AlertDescription className="text-sm">
                    {t('gss.heartbeat_needs_smtp')}
                  </AlertDescription>
                </Alert>
              )}
            </div>
          </AccordionContent>
        </AccordionItem>

        {/* Advanced SIEM Mode */}
        <AccordionItem value="advancedsiem" className="border rounded-lg bg-card shadow-medium">
          <div className="flex items-center justify-between px-6 py-4">
            <AccordionTrigger className="flex-1 hover:no-underline p-0 [&>svg]:ml-2">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center shrink-0">
                  <BookOpen className="h-5 w-5 text-primary" />
                </div>
                <div className="text-left">
                  <div className="text-base font-semibold">{t('gss.advanced_siem')}</div>
                  <div className="text-sm text-muted-foreground">{'\n'}</div>
                </div>
              </div>
            </AccordionTrigger>
            <div className="flex items-center gap-3 ml-4 shrink-0">
              {savingKey === 'siem_advanced_mode' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              <Badge variant={advancedSiem ? 'default' : 'secondary'}>
                {advancedSiem ? t('gss.activated') : t('gss.deactivated')}
              </Badge>
              <Switch
                checked={advancedSiem}
                onCheckedChange={async (v) => {
                  if (!ensureCanWrite()) return;
                  setSavingKey('siem_advanced_mode');
                  try {
                    const { error } = await supabase
                      .from('organization_settings')
                      .upsert({
                        organization_id: orgId!,
                        setting_key: 'siem_advanced_mode',
                        setting_value: { enabled: v } as any,
                        updated_at: new Date().toISOString()
                      }, { onConflict: 'organization_id,setting_key' });
                    if (error) throw error;
                    
                    setAdvancedSiem(v);
                    queryClient.invalidateQueries({ queryKey: SIEM_ADVANCED_MODE_QUERY_KEY(orgId) });
                    if (v) setOpenAccordion('advancedsiem');
                    toast({ 
                      title: v ? t('gss.advanced_activated') : t('gss.advanced_deactivated'),
                      description: v 
                        ? t('gss.advanced_desc_on') 
                        : t('gss.advanced_desc_off'),
                    });
                  } catch (err: any) {
                    console.error('Error saving advanced SIEM mode:', err);
                    toast({ title: t('common.error'), description: t('gss.save_config_error'), variant: 'destructive' });
                  } finally {
                    setSavingKey(null);
                  }
                }}
                disabled={savingKey !== null || !isAdmin}
              />
            </div>
          </div>
          <AccordionContent className="px-6 pb-6 pt-0">
            <Alert className="border-border bg-muted/50">
              <BookOpen className="h-4 w-4" />
              <AlertDescription className="text-sm space-y-2">
                <p>
                  <strong>{t('gss.advanced_siem_what')}</strong> {t('gss.advanced_siem_desc')}
                </p>
                <ul className="list-disc list-inside space-y-1 ml-2">
                  <li><strong>{t('gss.advanced_tabs')}</strong> {t('gss.advanced_tabs_desc')}</li>
                  <li><strong>{t('gss.advanced_status')}</strong> {t('gss.advanced_status_desc')}</li>
                  <li><strong>{t('gss.advanced_bulk')}</strong> {t('gss.advanced_bulk_desc')}</li>
                  <li><strong>{t('gss.advanced_notes')}</strong> {t('gss.advanced_notes_desc')}</li>
                  <li><strong>{t('gss.advanced_kpis')}</strong> {t('gss.advanced_kpis_desc')}</li>
                </ul>
                <p className="text-muted-foreground">
                  {t('gss.advanced_default')}
                </p>
              </AlertDescription>
            </Alert>
          </AccordionContent>
        </AccordionItem>

        {/* Cross-Site Auto-Block */}
        <AccordionItem value="autoblock" className="border rounded-lg bg-card shadow-medium">
          <div className="flex items-center justify-between px-6 py-4">
            <AccordionTrigger className="flex-1 hover:no-underline p-0 [&>svg]:ml-2">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center shrink-0">
                  <Zap className="h-5 w-5 text-destructive" />
                </div>
                <div className="text-left">
                  <div className="text-base font-semibold">{t('gss.autoblock')}</div>
                  <div className="text-sm text-muted-foreground">{'\n'}</div>
                </div>
              </div>
            </AccordionTrigger>
            <div className="flex items-center gap-3 ml-4 shrink-0">
              {savingKey === 'cross_site_autoblock' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              <Badge variant={autoblock.enabled ? 'default' : 'secondary'}>
                {autoblock.enabled ? t('gss.activated') : t('gss.deactivated')}
              </Badge>
              <Switch
                checked={autoblock.enabled}
                onCheckedChange={(v) => handleToggle('cross_site_autoblock', autoblock, v)}
                disabled={savingKey !== null || !isAdmin} />
              
            </div>
          </div>
          <AccordionContent className="px-6 pb-6 pt-0">
            <div className="space-y-4">
              <Alert className="border-border bg-muted/50">
                <Globe className="h-4 w-4" />
                <AlertDescription className="text-sm">
                  <strong>{t('gss.autoblock_how')}</strong> {t('gss.autoblock_desc')}
                </AlertDescription>
              </Alert>

              {autoblock.enabled &&
              <SiteSelector
                sites={sites}
                selectedIds={autoblock.site_ids}
                allSites={autoblock.all_sites}
                saving={savingKey === 'cross_site_autoblock'}
                onToggleSite={(id, c) => handleSiteToggle('cross_site_autoblock', autoblock, id, c)}
                onSelectAll={(c) => handleSelectAll('cross_site_autoblock', autoblock, c)}
                label={t('gss.included_sites')}
                idPrefix="ab"
                minSites={2} />

              }

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-lg border border-border p-3 text-center">
                  <Shield className="h-5 w-5 mx-auto mb-1 text-primary" />
                  <p className="text-xs font-medium">{t('gss.selective_protection')}</p>
                  <p className="text-xs text-muted-foreground">{t('gss.selective_desc')}</p>
                </div>
                <div className="rounded-lg border border-border p-3 text-center">
                  <Zap className="h-5 w-5 mx-auto mb-1 text-warning" />
                  <p className="text-xs font-medium">{t('gss.instant_response')}</p>
                  <p className="text-xs text-muted-foreground">{t('gss.instant_desc')}</p>
                </div>
                <div className="rounded-lg border border-border p-3 text-center">
                  <Globe className="h-5 w-5 mx-auto mb-1 text-success" />
                  <p className="text-xs font-medium">{t('gss.multi_site')}</p>
                  <p className="text-xs text-muted-foreground">{t('gss.multi_desc')}</p>
                </div>
              </div>
            </div>
          </AccordionContent>
        </AccordionItem>

        {/* Auto Resoluciones */}
        <AccordionItem value="autoresolve" className="border rounded-lg bg-card shadow-medium">
          <div className="flex items-center justify-between px-6 py-4">
            <AccordionTrigger className="flex-1 hover:no-underline p-0 [&>svg]:ml-2">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center shrink-0">
                  <CheckCircle2 className="h-5 w-5 text-success" />
                </div>
                <div className="text-left">
                  <div className="text-base font-semibold">{t('gss.auto_resolve')}</div>
                  <div className="text-sm text-muted-foreground">{'\n'}</div>
                </div>
              </div>
            </AccordionTrigger>
            <div className="flex items-center gap-3 ml-4 shrink-0">
              {savingKey === 'auto_resolve_on_block' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              <Badge variant={autoResolve.enabled ? 'default' : 'secondary'}>
                {autoResolve.enabled ? t('gss.activated') : t('gss.deactivated')}
              </Badge>
              <Switch
                checked={autoResolve.enabled}
                onCheckedChange={(v) => handleToggle('auto_resolve_on_block', autoResolve, v)}
                disabled={savingKey !== null || !isAdmin} />
              
            </div>
          </div>
          <AccordionContent className="px-6 pb-6 pt-0">
            <div className="space-y-4">
              <Alert className="border-border bg-muted/50">
                <CheckCircle2 className="h-4 w-4" />
                <AlertDescription className="text-sm">
                  <strong>{t('gss.autoresolve_how')}</strong> {t('gss.autoresolve_desc')}
                </AlertDescription>
              </Alert>

              {autoResolve.enabled &&
              <SiteSelector
                sites={sites}
                selectedIds={autoResolve.site_ids}
                allSites={autoResolve.all_sites}
                saving={savingKey === 'auto_resolve_on_block'}
                onToggleSite={(id, c) => handleSiteToggle('auto_resolve_on_block', autoResolve, id, c)}
                onSelectAll={(c) => handleSelectAll('auto_resolve_on_block', autoResolve, c)}
                label={t('gss.autoresolve_sites')}
                idPrefix="ar" />

              }

              <div className="rounded-lg border border-border p-4 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-primary" />
                      <p className="text-sm font-medium">{t('gss.grouping_title')}</p>
                    </div>
                    <p className="text-xs text-muted-foreground">{t('gss.grouping_desc')}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    {savingKey === 'alert_grouping' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                    <Badge variant={alertGrouping.enabled ? 'default' : 'secondary'}>
                      {alertGrouping.enabled ? t('gss.activated') : t('gss.deactivated')}
                    </Badge>
                    <Switch
                      checked={alertGrouping.enabled}
                      onCheckedChange={(enabled) => saveAlertGrouping({ ...alertGrouping, enabled })}
                      disabled={savingKey !== null || !isAdmin}
                    />
                  </div>
                </div>

                {alertGrouping.enabled && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="alert-grouping-window" className="text-xs font-medium">
                        {t('gss.grouping_window')}
                      </Label>
                      <Select
                        value={String(alertGrouping.window_minutes)}
                        onValueChange={(value) => saveAlertGrouping({ ...alertGrouping, window_minutes: Number(value) })}
                        disabled={savingKey !== null || !isAdmin}
                      >
                        <SelectTrigger id="alert-grouping-window">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="15">{t('gss.grouping_15m')}</SelectItem>
                          <SelectItem value="60">{t('gss.grouping_1h')}</SelectItem>
                          <SelectItem value="1440">{t('gss.grouping_24h')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-border p-3">
                      <div className="space-y-1">
                        <Label htmlFor="alert-email-grouping" className="text-xs font-medium">
                          {t('gss.grouping_email')}
                        </Label>
                        <p className="text-xs text-muted-foreground">{t('gss.grouping_email_desc')}</p>
                      </div>
                      <Switch
                        id="alert-email-grouping"
                        checked={alertGrouping.email_grouping_enabled}
                        onCheckedChange={(email_grouping_enabled) => saveAlertGrouping({ ...alertGrouping, email_grouping_enabled })}
                        disabled={savingKey !== null || !isAdmin}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-lg border border-border p-3 text-center">
                  <CheckCircle2 className="h-5 w-5 mx-auto mb-1 text-success" />
                  <p className="text-xs font-medium">{t('gss.auto_resolution')}</p>
                  <p className="text-xs text-muted-foreground">{t('gss.auto_resolution_desc')}</p>
                </div>
                <div className="rounded-lg border border-border p-3 text-center">
                  <Shield className="h-5 w-5 mx-auto mb-1 text-primary" />
                  <p className="text-xs font-medium">{t('gss.smart_grouping')}</p>
                  <p className="text-xs text-muted-foreground">{t('gss.smart_grouping_desc')}</p>
                </div>
                <div className="rounded-lg border border-border p-3 text-center">
                  <Info className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                  <p className="text-xs font-medium">{t('gss.clean_panel')}</p>
                  <p className="text-xs text-muted-foreground">{t('gss.clean_panel_desc')}</p>
                </div>
              </div>
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>);

}
