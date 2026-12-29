import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { FloppyDisk as Save, X, Shield, ShieldCheck, Lightning as Zap, Globe, CircleNotch as Loader2, Sliders as SlidersHorizontal, Info, Package } from "@phosphor-icons/react";
import { supabase } from '@/integrations/supabase/client';
import { targetOverlapsCloudflare } from '@/utils/cloudflareRanges';
import { useToast } from '@/hooks/use-toast';
import {
  PREDEFINED_POLICIES,
  ALERT_TYPE_INFO,
  type MitigationConfig,
  type MitigationPolicy,
  type AlertTypeMitigation,
  type BlockDuration,
} from '@/types/mitigation';
import { useLanguage } from '@/contexts/LanguageContext';

const HARDENING_TEMPLATES = [
  { key: 'conservative' },
  { key: 'recommended' },
  { key: 'strict' },
  { key: 'custom' },
] as const;

const HARDENING_PRESETS: Record<string, Record<string, boolean | string | number>> = {
  conservative: {
    disable_xmlrpc: true, restrict_rest_api: false, rename_login_enabled: true,
    rename_login_slug: 'siem-wordpress-login', block_user_enumeration: false,
    protect_common_paths: false, limit_login_attempts: true,
    login_attempt_limit: 5, login_lockout_minutes: 5, hide_wp_version: false, hide_login_errors: false,
  },
  recommended: {
    disable_xmlrpc: true, restrict_rest_api: true, rename_login_enabled: true,
    rename_login_slug: 'siem-wordpress-login', block_user_enumeration: true,
    protect_common_paths: true, limit_login_attempts: true,
    login_attempt_limit: 5, login_lockout_minutes: 15, hide_wp_version: true, hide_login_errors: true,
  },
  strict: {
    disable_xmlrpc: true, restrict_rest_api: true, rename_login_enabled: true,
    rename_login_slug: 'siem-wordpress-login', block_user_enumeration: true,
    protect_common_paths: true, limit_login_attempts: true,
    login_attempt_limit: 3, login_lockout_minutes: 30, hide_wp_version: true, hide_login_errors: true,
  },
};

const HARDENING_BOOLEAN_KEYS = [
  { key: 'disable_xmlrpc' },
  { key: 'restrict_rest_api' },
  { key: 'rename_login_enabled' },
  { key: 'block_user_enumeration' },
  { key: 'protect_common_paths' },
  { key: 'limit_login_attempts' },
  { key: 'hide_wp_version' },
  { key: 'hide_login_errors' },
];

const BLOCK_DURATION_OPTIONS: { value: BlockDuration }[] = [
  { value: '15min' },
  { value: '30min' },
  { value: '1h' },
  { value: '6h' },
  { value: '24h' },
  { value: '7days' },
  { value: '30days' },
  { value: 'permanent' },
];

interface DomainTemplate {
  id?: string;
  name: string;
  description: string;
  is_default: boolean;
  mitigation_rules: MitigationConfig[];
  hardening_config: Record<string, any>;
  include_blocked_ips: boolean;
  include_whitelist: boolean;
  blocked_ips_snapshot: any[];
  whitelist_snapshot: any[];
  auto_update_plugins?: boolean;
  auto_update_themes?: boolean;
}

interface DomainTemplateFormProps {
  template?: DomainTemplate & { id: string };
  onSave: () => void;
  onCancel: () => void;
}

export function DomainTemplateForm({ template, onSave, onCancel }: DomainTemplateFormProps) {
  const { toast } = useToast();
  const { t } = useLanguage();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<DomainTemplate>({
    name: template?.name || '',
    description: template?.description || '',
    is_default: template?.is_default || false,
    mitigation_rules: template?.mitigation_rules || [],
    hardening_config: template?.hardening_config || {},
    include_blocked_ips: template?.include_blocked_ips || false,
    include_whitelist: template?.include_whitelist || false,
    blocked_ips_snapshot: template?.blocked_ips_snapshot || [],
    whitelist_snapshot: template?.whitelist_snapshot || [],
    auto_update_plugins: template?.hardening_config?.auto_update_plugins || template?.auto_update_plugins || false,
    auto_update_themes: template?.hardening_config?.auto_update_themes || template?.auto_update_themes || false,
  });

  const [selectedMitigationPreset, setSelectedMitigationPreset] = useState<string | null>(null);
  const [selectedHardeningPreset, setSelectedHardeningPreset] = useState<string | null>(null);
  const [loadingIPs, setLoadingIPs] = useState(false);

  const mitigationPolicyKeys = Object.keys(PREDEFINED_POLICIES).filter(k => k !== 'custom') as Exclude<MitigationPolicy, 'custom'>[];

  const applyMitigationPreset = (key: string) => {
    setSelectedMitigationPreset(key);
    const policy = PREDEFINED_POLICIES[key as MitigationPolicy];
    if (!policy) return;
    const configs: MitigationConfig[] = (Object.entries(policy.configs) as [AlertTypeMitigation, Omit<MitigationConfig, 'alertType'>][])
      .map(([alertType, config]) => ({ alertType, ...config }));
    setForm(prev => ({ ...prev, mitigation_rules: configs }));
  };

  const applyHardeningPreset = (key: string) => {
    setSelectedHardeningPreset(key);
    const preset = HARDENING_PRESETS[key];
    if (preset) setForm(prev => ({ ...prev, hardening_config: preset }));
  };

  const loadCurrentIPs = async (type: 'blocked' | 'whitelist') => {
    setLoadingIPs(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      if (type === 'blocked') {
        const { data: profile } = await supabase.from('profiles').select('organization_id').eq('user_id', user.id).single();
        if (!profile?.organization_id) return;

        // Get blocked IPs from all sites in the org
        const { data: sites } = await supabase.from('sites').select('id').eq('user_id', user.id);
        if (!sites?.length) return;

        const { data: blockedIps } = await supabase.from('blocked_ips')
          .select('ip_address, reason, block_duration')
          .in('site_id', sites.map(s => s.id))
          .eq('is_active', true);

        // Cloudflare edges never go into a template: on a new site behind
        // Cloudflare they would block every visitor.
        const templateBlocks = (blockedIps || []).filter(ip => !targetOverlapsCloudflare(String(ip.ip_address)));
        setForm(prev => ({
          ...prev,
          include_blocked_ips: true,
          blocked_ips_snapshot: templateBlocks,
        }));
        toast({ title: t('dtf.blocked_captured').replace('{count}', String(templateBlocks.length)) });
      } else {
        // Get whitelist from site_configurations
        const { data: sites } = await supabase.from('sites').select('id').eq('user_id', user.id);
        if (!sites?.length) return;

        const { data: configs } = await supabase.from('site_configurations')
          .select('config_value')
          .in('site_id', sites.map(s => s.id))
          .eq('config_key', 'ip_whitelist');

        const allWhitelist = configs?.flatMap(c => {
          const val = c.config_value;
          return Array.isArray(val) ? val : [];
        }) || [];

        // Deduplicate by ip_address
        const uniqueMap = new Map<string, any>();
        allWhitelist.forEach((ip: any) => {
          if (ip?.ip_address) uniqueMap.set(ip.ip_address, ip);
        });

        setForm(prev => ({
          ...prev,
          include_whitelist: true,
          whitelist_snapshot: Array.from(uniqueMap.values()),
        }));
        toast({ title: t('dtf.whitelist_captured').replace('{count}', String(uniqueMap.size)) });
      }
    } catch (err) {
      toast({ title: t('dtf.ips_load_error'), variant: 'destructive' });
    } finally {
      setLoadingIPs(false);
    }
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast({ title: t('dom.tpl.name_required'), variant: 'destructive' });
      return;
    }

    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error(t('dom.err_not_authenticated'));

      const { data: profile } = await supabase.from('profiles').select('organization_id').eq('user_id', user.id).single();

      const hardeningWithAutoUpdate = {
        ...form.hardening_config,
        auto_update_plugins: form.auto_update_plugins || false,
        auto_update_themes: form.auto_update_themes || false,
      };

      const payload = {
        user_id: user.id,
        organization_id: profile?.organization_id,
        name: form.name.trim(),
        description: form.description.trim(),
        mitigation_rules: form.mitigation_rules as any,
        hardening_config: hardeningWithAutoUpdate as any,
        include_blocked_ips: form.include_blocked_ips,
        include_whitelist: form.include_whitelist,
        blocked_ips_snapshot: form.blocked_ips_snapshot.filter(ip => !targetOverlapsCloudflare(String(ip?.ip_address))) as any,
        whitelist_snapshot: form.whitelist_snapshot as any,
      };

      if (template?.id) {
        const { error } = await supabase
          .from('domain_templates')
          .update(payload as any)
          .eq('id', template.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('domain_templates')
          .insert(payload as any);
        if (error) throw error;
      }

      toast({ title: template?.id ? t('dom.tpl.updated') : t('dom.tpl.created') });
      onSave();
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-primary/20">
      <CardContent className="pt-5 space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-lg">
            {template?.id ? t('dtf.edit_title') : t('dtf.new_title')}
          </h3>
          <Button variant="ghost" size="icon" onClick={onCancel}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Basic info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>{t('dtf.name_label')}</Label>
            <Input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder={t('dtf.name_placeholder')} />
          </div>
          <div className="space-y-2">
            <Label>{t('dtf.desc_label')}</Label>
            <Input value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder={t('dtf.desc_placeholder')} />
          </div>
        </div>


        <Separator />

        {/* Mitigation Rules Preset */}
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-primary" />
            <Label className="font-semibold">{t('dtf.mitigation_label')}</Label>
          </div>
          <div className="flex flex-wrap gap-2">
            {mitigationPolicyKeys.map(key => {
              const policy = PREDEFINED_POLICIES[key];
              return (
                <Button
                  key={key}
                  variant={selectedMitigationPreset === key ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => applyMitigationPreset(key)}
                >
                  {policy.name}
                </Button>
              );
            })}
            <Button
              variant={selectedMitigationPreset === 'custom' ? 'default' : 'outline'}
              size="sm"
              onClick={() => {
                setSelectedMitigationPreset('custom');
                if (form.mitigation_rules.length === 0) {
                  // Initialize with all alert types disabled
                  const allTypes: AlertTypeMitigation[] = ['brute_force', 'brute_force_breach', 'php_file_uploaded', 'suspicious_query', 'scanner_detected', 'manage-user', 'file_editor_used'];
                  setForm(prev => ({
                    ...prev,
                    mitigation_rules: allTypes.map(t => ({
                      alertType: t, enabled: false, threshold: 3, duration: '1h' as BlockDuration, minSeverity: 'medium' as const,
                    })),
                  }));
                }
              }}
            >
              <SlidersHorizontal className="h-3 w-3 mr-1" />
              {t('dtf.custom_btn')}
            </Button>
          </div>

          {/* Custom mitigation editor */}
          {selectedMitigationPreset === 'custom' && (
            <div className="space-y-2 bg-muted/50 rounded-lg p-3">
              {form.mitigation_rules.map((rule, idx) => (
                <div key={rule.alertType} className="flex items-center gap-3 text-xs">
                  <Switch
                    checked={rule.enabled}
                    onCheckedChange={v => {
                      const updated = [...form.mitigation_rules];
                      updated[idx] = { ...updated[idx], enabled: v };
                      setForm(p => ({ ...p, mitigation_rules: updated }));
                    }}
                  />
                  <span className="min-w-[140px] font-medium">{ALERT_TYPE_INFO[rule.alertType]?.title || rule.alertType}</span>
                  {rule.enabled && (
                    <>
                      <div className="flex items-center gap-1">
                        <Label className="text-[10px] text-muted-foreground">{t('dtf.threshold')}</Label>
                        <Input
                          type="number" min={1} max={100}
                          value={rule.threshold}
                          onChange={e => {
                            const updated = [...form.mitigation_rules];
                            updated[idx] = { ...updated[idx], threshold: parseInt(e.target.value) || 1 };
                            setForm(p => ({ ...p, mitigation_rules: updated }));
                          }}
                          className="h-6 w-14 text-xs"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <Label className="text-[10px] text-muted-foreground">{t('dtf.duration')}</Label>
                        <Select
                          value={rule.duration}
                          onValueChange={v => {
                            const updated = [...form.mitigation_rules];
                            updated[idx] = { ...updated[idx], duration: v as BlockDuration };
                            setForm(p => ({ ...p, mitigation_rules: updated }));
                          }}
                        >
                          <SelectTrigger className="h-6 w-24 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {BLOCK_DURATION_OPTIONS.map(o => (
                              <SelectItem key={o.value} value={o.value} className="text-xs">{t(`dtf.dur.${o.value}`)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center gap-1">
                        <Label className="text-[10px] text-muted-foreground">{t('dtf.min_severity')}</Label>
                        <Select
                          value={rule.minSeverity}
                          onValueChange={v => {
                            const updated = [...form.mitigation_rules];
                            updated[idx] = { ...updated[idx], minSeverity: v as any };
                            setForm(p => ({ ...p, mitigation_rules: updated }));
                          }}
                        >
                          <SelectTrigger className="h-6 w-20 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="low" className="text-xs">{t('afb.low')}</SelectItem>
                            <SelectItem value="medium" className="text-xs">{t('afb.medium')}</SelectItem>
                            <SelectItem value="high" className="text-xs">{t('afb.high')}</SelectItem>
                            <SelectItem value="critical" className="text-xs">{t('afb.critical')}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Preset preview (non-custom) */}
          {selectedMitigationPreset !== 'custom' && form.mitigation_rules.length > 0 && (
            <div className="text-xs text-muted-foreground bg-muted/50 rounded-lg p-3 space-y-1">
              {form.mitigation_rules.filter(r => r.enabled).map(r => (
                <div key={r.alertType} className="flex justify-between">
                  <span>{ALERT_TYPE_INFO[r.alertType]?.title || r.alertType}</span>
                  <span>{r.threshold}x → {r.duration}</span>
                </div>
              ))}
              {form.mitigation_rules.filter(r => r.enabled).length === 0 && (
                <span>{t('dtf.no_active_rules')}</span>
              )}
            </div>
          )}
        </div>

        <Separator />

        {/* Hardening Preset */}
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <Label className="font-semibold">{t('dtf.hardening_label')}</Label>
          </div>
          <div className="flex flex-wrap gap-2">
            {HARDENING_TEMPLATES.map(tpl => (
              <Button
                key={tpl.key}
                variant={selectedHardeningPreset === tpl.key ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  if (tpl.key === 'custom') {
                    setSelectedHardeningPreset('custom');
                    // Initialize with all off if empty
                    if (Object.keys(form.hardening_config).length === 0) {
                      const defaultConfig: Record<string, boolean | string | number> = {};
                      HARDENING_BOOLEAN_KEYS.forEach(k => { defaultConfig[k.key] = false; });
                      defaultConfig.rename_login_slug = 'siem-wordpress-login';
                      defaultConfig.login_attempt_limit = 5;
                      defaultConfig.login_lockout_minutes = 15;
                      setForm(prev => ({ ...prev, hardening_config: defaultConfig }));
                    }
                  } else {
                    applyHardeningPreset(tpl.key);
                  }
                }}
              >
                {tpl.key === 'custom' && <SlidersHorizontal className="h-3 w-3 mr-1" />}
                {t(`dtf.preset.${tpl.key}`)}
              </Button>
            ))}
          </div>

          {/* Custom hardening editor */}
          {selectedHardeningPreset === 'custom' && (
            <div className="space-y-3 bg-muted/50 rounded-lg p-3">
              {HARDENING_BOOLEAN_KEYS.map(item => (
                <div key={item.key} className="flex items-center justify-between text-xs">
                  <span className="font-medium">{t(`dtf.boolean.${item.key}`)}</span>
                  <Switch
                    checked={!!form.hardening_config[item.key]}
                    onCheckedChange={v => {
                      setForm(prev => ({
                        ...prev,
                        hardening_config: { ...prev.hardening_config, [item.key]: v },
                      }));
                    }}
                  />
                </div>
              ))}
              {form.hardening_config.rename_login_enabled && (
                <div className="flex items-center gap-2 text-xs">
                  <Label className="text-muted-foreground">{t('dtf.slug_label')}</Label>
                  <Input
                    value={(form.hardening_config.rename_login_slug as string) || ''}
                    onChange={e => setForm(prev => ({
                      ...prev,
                      hardening_config: { ...prev.hardening_config, rename_login_slug: e.target.value },
                    }))}
                    className="h-6 w-40 text-xs"
                    placeholder="siem-wordpress-login"
                  />
                </div>
              )}
              {form.hardening_config.limit_login_attempts && (
                <div className="flex items-center gap-4 text-xs">
                  <div className="flex items-center gap-2">
                    <Label className="text-muted-foreground">{t('dtf.max_attempts')}</Label>
                    <Input
                      type="number" min={1} max={20}
                      value={(form.hardening_config.login_attempt_limit as number) || 5}
                      onChange={e => setForm(prev => ({
                        ...prev,
                        hardening_config: { ...prev.hardening_config, login_attempt_limit: parseInt(e.target.value) || 5 },
                      }))}
                      className="h-6 w-14 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Label className="text-muted-foreground">{t('dtf.lockout')}</Label>
                    <Input
                      type="number" min={1} max={1440}
                      value={(form.hardening_config.login_lockout_minutes as number) || 15}
                      onChange={e => setForm(prev => ({
                        ...prev,
                        hardening_config: { ...prev.hardening_config, login_lockout_minutes: parseInt(e.target.value) || 15 },
                      }))}
                      className="h-6 w-14 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Preset preview (non-custom) */}
          {selectedHardeningPreset !== 'custom' && Object.keys(form.hardening_config).length > 0 && (
            <div className="text-xs text-muted-foreground bg-muted/50 rounded-lg p-3 space-y-1">
              {Object.entries(form.hardening_config)
                .filter(([_, v]) => typeof v === 'boolean')
                .map(([key, val]) => (
                  <div key={key} className="flex justify-between">
                    <span>{HARDENING_BOOLEAN_KEYS.find(h => h.key === key) ? t(`dtf.boolean.${key}`) : key.replace(/_/g, ' ')}</span>
                    <Badge variant={val ? 'default' : 'secondary'} className="text-[10px]">
                      {val ? t('dtf.on') : t('dtf.off')}
                    </Badge>
                  </div>
                ))}
            </div>
          )}
        </div>

        <Separator />

        {/* IP Snapshots */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-primary" />
            <Label className="font-semibold">{t('dtf.ips_label')}</Label>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-xs text-xs">
                  <p>{t('dtf.ips_tooltip_p1')} <strong>{t('dtf.ips_tooltip_em1')}</strong> {t('dtf.ips_tooltip_mid')} <strong>{t('dtf.ips_tooltip_em2')}</strong> {t('dtf.ips_tooltip_after')}</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card className="border-border">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-sm">{t('dtf.blocked_ips')}</Label>
                  <Switch
                    checked={form.include_blocked_ips}
                    onCheckedChange={v => setForm(p => ({ ...p, include_blocked_ips: v }))}
                  />
                </div>
                {form.include_blocked_ips && (
                  <p className="text-xs text-muted-foreground">
                    {t('dtf.blocked_ips_hint')}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card className="border-border">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-sm">{t('dtf.whitelist')}</Label>
                  <Switch
                    checked={form.include_whitelist}
                    onCheckedChange={v => setForm(p => ({ ...p, include_whitelist: v }))}
                  />
                </div>
                {form.include_whitelist && (
                  <p className="text-xs text-muted-foreground">
                    {t('dtf.whitelist_hint')}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        <Separator />

        {/* Auto-Update Configuration - En mantenimiento */}
        <div className="space-y-3 opacity-50 pointer-events-none select-none">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-muted-foreground" />
            <Label className="font-semibold text-muted-foreground">{t('dtf.auto_updates_label')}</Label>
            <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full">{t('dtf.maintenance_badge')}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card className="border-border">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <Label className="text-sm text-muted-foreground">{t('dtf.auto_plugins')}</Label>
                  <Switch checked={false} disabled />
                </div>
              </CardContent>
            </Card>
            <Card className="border-border">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <Label className="text-sm text-muted-foreground">{t('dtf.auto_themes')}</Label>
                  <Switch checked={false} disabled />
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>{t('common.cancel')}</Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
            {template?.id ? t('dtf.save_btn_edit') : t('dtf.save_btn_new')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
