import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Plus, Pencil, Trash as Trash2, Star, FileText, Check, X, ArrowsClockwise as RefreshCw } from "@phosphor-icons/react";
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { supabase } from '@/integrations/supabase/client';
import { PREDEFINED_POLICIES, type MitigationPolicy } from '@/types/mitigation';
import { useToast } from '@/hooks/use-toast';
import { DomainTemplateForm } from './DomainTemplateForm';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useLanguage } from '@/contexts/LanguageContext';

interface DomainTemplate {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  mitigation_rules: any[];
  hardening_config: Record<string, any>;
  include_blocked_ips: boolean;
  include_whitelist: boolean;
  blocked_ips_snapshot: any[];
  whitelist_snapshot: any[];
  created_at: string;
  updated_at: string;
}
const HARDENING_PRESETS: Record<string, Record<string, boolean | string | number>> = {
  conservative: {
    disable_xmlrpc: true, restrict_rest_api: false, rename_login_enabled: true,
    rename_login_slug: 'siem-wordpress-login', block_user_enumeration: false,
    protect_common_paths: false, limit_login_attempts: true,
    login_attempt_limit: 5, login_lockout_minutes: 5, hide_wp_version: false,
  },
  recommended: {
    disable_xmlrpc: true, restrict_rest_api: true, rename_login_enabled: true,
    rename_login_slug: 'siem-wordpress-login', block_user_enumeration: true,
    protect_common_paths: true, limit_login_attempts: true,
    login_attempt_limit: 5, login_lockout_minutes: 15, hide_wp_version: true,
  },
  strict: {
    disable_xmlrpc: true, restrict_rest_api: true, rename_login_enabled: true,
    rename_login_slug: 'siem-wordpress-login', block_user_enumeration: true,
    protect_common_paths: true, limit_login_attempts: true,
    login_attempt_limit: 3, login_lockout_minutes: 30, hide_wp_version: true,
  },
};

function detectMitigationPreset(rules: any[]): string {
  if (!Array.isArray(rules) || rules.length === 0) return 'unconfigured';
  const policyKeys = Object.keys(PREDEFINED_POLICIES).filter(k => k !== 'custom') as Exclude<MitigationPolicy, 'custom'>[];
  for (const key of policyKeys) {
    const policy = PREDEFINED_POLICIES[key];
    const policyConfigs = Object.entries(policy.configs);
    const match = policyConfigs.every(([alertType, config]) => {
      const rule = rules.find((r: any) => r.alertType === alertType);
      if (!rule) return !config.enabled;
      return rule.enabled === config.enabled && rule.threshold === config.threshold && rule.duration === config.duration;
    });
    if (match) return key;
  }
  return 'custom';
}

function detectHardeningPreset(config: Record<string, any>): string {
  if (!config || Object.keys(config).length === 0) return 'unconfigured';
  for (const [key, preset] of Object.entries(HARDENING_PRESETS)) {
    const match = Object.entries(preset).every(([k, v]) => config[k] === v);
    if (match) return key;
  }
  return 'custom';
}

export function DomainTemplatesManager() {
  const [templates, setTemplates] = useState<DomainTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<DomainTemplate | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [liveBlockedCount, setLiveBlockedCount] = useState(0);
  const [liveWhitelistCount, setLiveWhitelistCount] = useState(0);
  const { toast } = useToast();
  const { t } = useLanguage();

  const fetchTemplates = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('domain_templates')
        .select('*')
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: false });

      if (error) throw error;
      setTemplates((data as any[]) || []);
    } catch (err: any) {
      toast({ title: t('dtm.load_error'), description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const fetchLiveIPCounts = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: sites } = await supabase.from('sites').select('id').eq('user_id', user.id);
      if (!sites?.length) return;
      const siteIds = sites.map(s => s.id);

      // Get unique blocked IPs across all sites
      const { data: blockedIps } = await supabase
        .from('blocked_ips')
        .select('ip_address')
        .in('site_id', siteIds)
        .eq('is_active', true);

      const uniqueBlocked = new Set(blockedIps?.map(b => String(b.ip_address)) || []);

      // Get unique whitelist IPs across all sites
      const { data: configs } = await supabase
        .from('site_configurations')
        .select('config_value')
        .in('site_id', siteIds)
        .eq('config_key', 'ip_whitelist');

      const uniqueWhitelist = new Set<string>();
      configs?.forEach(c => {
        const val = c.config_value;
        if (Array.isArray(val)) {
          val.forEach((ip: any) => {
            if (ip?.ip_address) uniqueWhitelist.add(ip.ip_address);
          });
        }
      });

      setLiveBlockedCount(uniqueBlocked.size);
      setLiveWhitelistCount(uniqueWhitelist.size);
    } catch {
      // Live counts are best-effort and should not block template management.
    }
  };

  useEffect(() => { fetchTemplates(); fetchLiveIPCounts(); }, []);

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      const { error } = await supabase.from('domain_templates').delete().eq('id', deleteId);
      if (error) throw error;
      toast({ title: t('dtm.template_deleted') });
      fetchTemplates();
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message, variant: 'destructive' });
    } finally {
      setDeleteId(null);
    }
  };

  const handleSetDefault = async (id: string) => {
    try {
      // Get org id from current template
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: profile } = await supabase.from('profiles').select('organization_id').eq('user_id', user.id).single();

      if (profile?.organization_id) {
        await supabase
          .from('domain_templates')
          .update({ is_default: false } as any)
          .eq('organization_id', profile.organization_id);
      }

      await supabase
        .from('domain_templates')
        .update({ is_default: true } as any)
        .eq('id', id);

      toast({ title: t('dtm.set_default_ok') });
      fetchTemplates();
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message, variant: 'destructive' });
    }
  };

  if (showForm || editingTemplate) {
    return (
      <DomainTemplateForm
        template={editingTemplate || undefined}
        onSave={() => {
          setShowForm(false);
          setEditingTemplate(null);
          fetchTemplates();
        }}
        onCancel={() => {
          setShowForm(false);
          setEditingTemplate(null);
        }}
      />
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <CardTitle className="flex items-center gap-2 text-lg">
            <FileText className="h-5 w-5 text-primary" />
            {t('dtm.title')}
          </CardTitle>
          <Button onClick={() => setShowForm(true)} size="sm">
            <Plus className="h-4 w-4 mr-2" />
            {t('dtm.new_template')}
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner size="sm" />
          ) : templates.length === 0 ? (
            <div className="text-center py-8 space-y-2">
              <p className="text-sm text-muted-foreground">{t('dtm.empty_title')}</p>
              <p className="text-xs text-muted-foreground">
                {t('dtm.empty_desc')}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('dtm.col_name')}</TableHead>
                  <TableHead>{t('dtm.col_mitigation')}</TableHead>
                  <TableHead>{t('dtm.col_hardening')}</TableHead>
                  <TableHead>{t('dtm.col_sync_ips')}</TableHead>
                  <TableHead>{t('dtm.col_auto_update')}</TableHead>
                  <TableHead className="text-right">{t('dtm.col_actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templates.map((tpl) => {
                  // Detect mitigation preset key
                  const mitigationPresetKey = detectMitigationPreset(tpl.mitigation_rules);
                  // Detect hardening preset key
                  const hardeningPresetKey = detectHardeningPreset(tpl.hardening_config);
                  const hasIPs = tpl.include_blocked_ips || tpl.include_whitelist;
                  const autoPlugins = tpl.hardening_config?.auto_update_plugins;
                  const autoThemes = tpl.hardening_config?.auto_update_themes;
                  const hasAutoUpdate = autoPlugins || autoThemes;
                  return (
                    <TableRow key={tpl.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm">{tpl.name}</span>
                        </div>
                        {tpl.description && (
                          <p className="text-xs text-muted-foreground mt-0.5">{tpl.description}</p>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={mitigationPresetKey !== 'unconfigured' ? 'default' : 'secondary'} className="text-xs">
                          {t(`dtm.preset.${mitigationPresetKey}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={hardeningPresetKey !== 'unconfigured' ? 'default' : 'secondary'} className="text-xs">
                          {t(`dtm.preset.${hardeningPresetKey}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          {hasIPs ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-primary" />
                              <span className="text-xs text-muted-foreground">
                                {[tpl.include_blocked_ips && t('dtm.ips_blocked'), tpl.include_whitelist && t('dtm.ips_whitelist')].filter(Boolean).join(' + ')}
                              </span>
                            </>
                          ) : (
                            <>
                              <X className="h-3.5 w-3.5 text-muted-foreground" />
                              <span className="text-xs text-muted-foreground">{t('common.no')}</span>
                            </>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          {hasAutoUpdate ? (
                            <>
                              <RefreshCw className="h-3.5 w-3.5 text-primary" />
                              <span className="text-xs text-muted-foreground">
                                {[autoPlugins && t('dtm.auto_plugins'), autoThemes && t('dtm.auto_themes')].filter(Boolean).join(' + ')}
                              </span>
                            </>
                          ) : (
                            <>
                              <X className="h-3.5 w-3.5 text-muted-foreground" />
                              <span className="text-xs text-muted-foreground">{t('common.no')}</span>
                            </>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          {tpl.is_default ? (
                            <Button variant="ghost" size="icon" className="h-8 w-8" title={t('dtm.default_tooltip')} disabled>
                              <Star className="h-3.5 w-3.5 text-primary fill-primary" />
                            </Button>
                          ) : (
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleSetDefault(tpl.id)} title={t('dtm.set_default_tooltip')}>
                              <Star className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setEditingTemplate(tpl)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => setDeleteId(tpl.id)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('dtm.delete_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('dtm.delete_desc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
