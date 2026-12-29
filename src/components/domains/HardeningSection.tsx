import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { Shield, ArrowsClockwise as RefreshCw, CircleNotch as Loader2, XCircle, FloppyDisk as Save, Globe, Key as KeyRound, Users, FolderLock, ShieldWarning as ShieldAlert, Info } from "@phosphor-icons/react";
import { HardeningTemplatesSelector } from './HardeningTemplatesSelector';
import { HardeningConflictDialog, ConflictGroup } from './HardeningConflictDialog';
import { HARDENING_CONFLICTS } from '@/data/hardeningConflicts';
import { useLanguage } from '@/contexts/LanguageContext';
import { LoadingSpinner } from '@/components/ui/loading-spinner';

interface HardeningState {
  disable_xmlrpc: boolean;
  restrict_rest_api: boolean;
  rename_login_enabled: boolean;
  rename_login_slug: string;
  block_user_enumeration: boolean;
  protect_common_paths: boolean;
  limit_login_attempts: boolean;
  login_attempt_limit: number;
  login_lockout_minutes: number;
  hide_wp_version: boolean;
  hide_login_errors: boolean;
}

const DEFAULT_HARDENING: HardeningState = {
  disable_xmlrpc: false,
  restrict_rest_api: false,
  rename_login_enabled: false,
  rename_login_slug: 'siem-wordpress-login',
  block_user_enumeration: false,
  protect_common_paths: false,
  limit_login_attempts: false,
  login_attempt_limit: 5,
  login_lockout_minutes: 5,
  hide_wp_version: false,
  hide_login_errors: false
};

interface SitePlugin {
  slug: string;
  status: string;
  name?: string;
}

interface PendingAction {
  type: 'toggle' | 'template';
  key?: keyof HardeningState;
  value?: boolean;
  state?: HardeningState;
  templateName?: string;
}

interface HardeningSectionProps {
  siteId: string;
  siteDomain: string;
}

export function HardeningSection({ siteId, siteDomain }: HardeningSectionProps) {
  const [hardening, setHardening] = useState<HardeningState>(DEFAULT_HARDENING);
  const [savedHardening, setSavedHardening] = useState<HardeningState>(DEFAULT_HARDENING);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();
  const { t, language } = useLanguage();

  // Plugin inventory for conflict detection
  const [sitePlugins, setSitePlugins] = useState<SitePlugin[] | null>(null);

  // Conflict dialog state
  const [showConflictDialog, setShowConflictDialog] = useState(false);
  const [conflictGroups, setConflictGroups] = useState<ConflictGroup[]>([]);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const hasChanges = JSON.stringify(hardening) !== JSON.stringify(savedHardening);

  // Fetch site plugins from inventory
  useEffect(() => {
    const fetchPlugins = async () => {
      try {
        const { data } = await supabase
          .from('site_info')
          .select('plugins')
          .eq('site_id', siteId)
          .maybeSingle();

        if (data?.plugins && Array.isArray(data.plugins)) {
          setSitePlugins(data.plugins as unknown as SitePlugin[]);
        }
      } catch {
        // If inventory not available, leave null — no conflict checking
      }
    };
    fetchPlugins();
  }, [siteId]);

  // Check conflicts for a list of toggle keys being activated
  const checkConflicts = (toggleKeys: string[]): ConflictGroup[] => {
    if (!sitePlugins) return [];

    const activePlugins = sitePlugins.filter(p => p.status === 'active');
    if (activePlugins.length === 0) return [];

    const groups: ConflictGroup[] = [];

    for (const key of toggleKeys) {
      const conflictMap = HARDENING_CONFLICTS[key];
      if (!conflictMap) continue;

      const matched = conflictMap.filter(c =>
        activePlugins.some(p => p.slug === c.slug)
      );

      if (matched.length > 0) {
        groups.push({ toggleKey: key, conflicts: matched });
      }
    }

    return groups;
  };

  // Intercept toggle changes for conflict detection
  const handleToggle = (key: keyof HardeningState, value: boolean) => {
    // Only check conflicts when activating (OFF → ON)
    if (value && HARDENING_CONFLICTS[key]) {
      const detected = checkConflicts([key]);
      if (detected.length > 0) {
        setPendingAction({ type: 'toggle', key, value });
        setConflictGroups(detected);
        setShowConflictDialog(true);
        return;
      }
    }
    setHardening(prev => ({ ...prev, [key]: value }));
  };

  // Intercept template application for conflict detection
  const handleApplyTemplate = (templateState: HardeningState, templateName: string) => {
    // Find toggles that will be newly activated (currently OFF, template sets ON)
    const booleanKeys = Object.keys(HARDENING_CONFLICTS) as (keyof HardeningState)[];
    const newlyActivated = booleanKeys.filter(
      key => !hardening[key] && templateState[key]
    );

    if (newlyActivated.length > 0) {
      const detected = checkConflicts(newlyActivated);
      if (detected.length > 0) {
        setPendingAction({ type: 'template', state: templateState, templateName });
        setConflictGroups(detected);
        setShowConflictDialog(true);
        return;
      }
    }

    setHardening(templateState);
  };

  // Confirm pending action after conflict warning
  const handleConflictConfirm = () => {
    if (!pendingAction) return;

    if (pendingAction.type === 'toggle' && pendingAction.key !== undefined) {
      setHardening(prev => ({ ...prev, [pendingAction.key!]: pendingAction.value }));
    } else if (pendingAction.type === 'template' && pendingAction.state) {
      setHardening(pendingAction.state);
    }

    setShowConflictDialog(false);
    setPendingAction(null);
    setConflictGroups([]);
  };

  const handleConflictCancel = () => {
    setShowConflictDialog(false);
    setPendingAction(null);
    setConflictGroups([]);
  };

  const fetchHardeningState = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      const { data, error: fnError } = await supabase.functions.invoke('sync-hardening', {
        body: { site_id: siteId }
      });

      if (fnError) throw fnError;
      if (!data?.success) throw new Error(data?.error || t('hd.err_sync'));

      if (data.hardening) {
        const state = { ...DEFAULT_HARDENING, ...data.hardening };
        setHardening(state);
        setSavedHardening(state);
      }
      setLastSync(data.synced_at || new Date().toISOString());
    } catch (err: any) {
      console.error('[hardening] Sync error:', err);
      setError(err.message || t('hd.err_fetch_state'));

      try {
        const { data: cached } = await supabase
          .from('site_configurations')
          .select('config_value, updated_at')
          .eq('site_id', siteId)
          .eq('config_key', 'hardening_state')
          .maybeSingle();

        if (cached?.config_value) {
          const state = { ...DEFAULT_HARDENING, ...(cached.config_value as any) };
          setHardening(state);
          setSavedHardening(state);
          setLastSync(cached.updated_at);
        }
      } catch {
        // ignore cache errors
      }
    } finally {
      setSyncing(false);
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    fetchHardeningState();
  }, [fetchHardeningState]);

  const saveChanges = async () => {
    setSaving(true);
    try {
      const diff: Partial<HardeningState> = {};
      for (const key of Object.keys(hardening) as (keyof HardeningState)[]) {
        if (hardening[key] !== savedHardening[key]) {
          (diff as any)[key] = hardening[key];
        }
      }

      const { data, error: fnError } = await supabase.functions.invoke('push-mitigation', {
        body: {
          site_id: siteId,
          action: 'push_hardening',
          payload: { settings: diff }
        }
      });

      if (fnError) throw fnError;
      if (!data?.success) throw new Error(data?.error || t('hd.err_apply_changes'));

      setSavedHardening({ ...hardening });

      await supabase
        .from('site_configurations')
        .upsert({
          site_id: siteId,
          config_key: 'hardening_state',
          config_value: hardening as any,
          updated_at: new Date().toISOString()
        }, { onConflict: 'site_id,config_key' });

      toast({
        title: t('hd.applied_title'),
        description: t('hd.applied_desc')
      });
    } catch (err: any) {
      console.error('[hardening] Save error:', err);
      toast({
        title: t('hd.err_apply_title'),
        description: err.message || t('hd.err_push_plugin'),
        variant: 'destructive'
      });
    } finally {
      setSaving(false);
    }
  };

  const discardChanges = () => {
    setHardening({ ...savedHardening });
  };

  const activeCount = [
    hardening.disable_xmlrpc,
    hardening.restrict_rest_api,
    hardening.rename_login_enabled,
    hardening.block_user_enumeration,
    hardening.protect_common_paths,
    hardening.limit_login_attempts,
    hardening.hide_wp_version,
    hardening.hide_login_errors,
  ].filter(Boolean).length;

  if (loading) {
    return <LoadingSpinner message={t('hd.loading')} />;
  }

  return (
    <div className="space-y-6">
      {/* Conflict Dialog */}
      <HardeningConflictDialog
        open={showConflictDialog}
        onOpenChange={setShowConflictDialog}
        conflictGroups={conflictGroups}
        templateName={pendingAction?.templateName}
        onCancel={handleConflictCancel}
        onConfirm={handleConflictConfirm}
      />

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" />
            {t('hd.title')}
          </h3>
          <p className="text-sm text-muted-foreground mt-1">{"\n"}</p>
        </div>
        <div className="flex items-center gap-3">
          <Badge variant={activeCount > 0 ? 'default' : 'secondary'}>
            {t('hd.active_count').replace('{count}', String(activeCount))}
          </Badge>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchHardeningState}
            disabled={syncing}
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${syncing ? 'animate-spin' : ''}`} />
            {t('hd.sync_btn')}
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <XCircle className="h-4 w-4" />
          <AlertDescription>
            {error}. {lastSync ? t('hd.last_cached') : ''}
          </AlertDescription>
        </Alert>
      )}

      {lastSync && (
        <p className="text-xs text-muted-foreground">
          {t('hd.last_sync_label')} {new Date(lastSync).toLocaleString(language)}
        </p>
      )}

      {/* Save / Discard bar */}
      {hasChanges && (
        <div className="flex items-center justify-end gap-3 p-4 rounded-lg border bg-muted/50">
          <p className="text-sm text-muted-foreground mr-auto">{t('hd.unsaved')}</p>
          <Button variant="outline" size="sm" onClick={discardChanges} disabled={saving}>
            {t('hd.discard')}
          </Button>
          <Button size="sm" onClick={saveChanges} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            {t('hd.save_btn')}
          </Button>
        </div>
      )}

      {/* Hardening Templates */}
      <HardeningTemplatesSelector onApplyTemplate={handleApplyTemplate} />
      <Separator />

      {/* Hardening Rules */}
      <div className="grid gap-4">
        {/* 1. Desactivar XML-RPC */}
        <HardeningCard
          icon={<XCircle className="h-5 w-5" />}
          title={t('hd.r1_title')}
          enabled={hardening.disable_xmlrpc}
          onToggle={(v) => handleToggle('disable_xmlrpc', v)}
        />

        {/* 2. Renombrar URL de Login */}
        <Card className="border">
          <CardContent className="p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 flex-1">
                <div className="p-2 rounded-lg bg-muted">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div className="flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <Label className="text-sm font-medium">{t('hd.r2_title')}</Label>
                    {hardening.rename_login_enabled && (
                      <Badge variant="outline" className="text-xs">
                        /{hardening.rename_login_slug}
                      </Badge>
                    )}
                  </div>
                  {hardening.rename_login_enabled && (
                    <div className="flex items-center gap-2 mt-3">
                      <Label className="text-xs whitespace-nowrap">{t('hd.r2_slug')}</Label>
                      <Input
                        value={hardening.rename_login_slug}
                        onChange={(e) =>
                          setHardening((prev) => ({ ...prev, rename_login_slug: e.target.value }))
                        }
                        placeholder="siem-wordpress-login"
                        className="h-8 text-sm max-w-48"
                      />
                    </div>
                  )}
                </div>
              </div>
              <Switch
                checked={hardening.rename_login_enabled}
                onCheckedChange={(v) => handleToggle('rename_login_enabled', v)}
              />
            </div>
          </CardContent>
        </Card>

        {/* 3. Restringir REST API */}
        <HardeningCard
          icon={<Globe className="h-5 w-5" />}
          title={t('hd.r3_title')}
          enabled={hardening.restrict_rest_api}
          onToggle={(v) => handleToggle('restrict_rest_api', v)}
        />

        {/* 4. Bloquear Enumeración de Usuarios */}
        <HardeningCard
          icon={<Users className="h-5 w-5" />}
          title={t('hd.r4_title')}
          enabled={hardening.block_user_enumeration}
          onToggle={(v) => handleToggle('block_user_enumeration', v)}
        />

        {/* 5. Proteger Rutas Comunes */}
        <HardeningCard
          icon={<FolderLock className="h-5 w-5" />}
          title={t('hd.r5_title')}
          enabled={hardening.protect_common_paths}
          onToggle={(v) => handleToggle('protect_common_paths', v)}
        />

        {/* 6. Ocultar Versión de WordPress */}
        <HardeningCard
          icon={<Shield className="h-5 w-5" />}
          title={t('hd.r6_title')}
          enabled={hardening.hide_wp_version}
          onToggle={(v) => handleToggle('hide_wp_version', v)}
        />

        {/* 7. Ocultar Enumeración en Login */}
        <HardeningCard
          icon={<ShieldAlert className="h-5 w-5" />}
          title={t('hd.r7_title')}
          enabled={hardening.hide_login_errors}
          onToggle={(v) => handleToggle('hide_login_errors', v)}
        />

        {/* 8. Límite de Intentos de Login */}
        <Card className="border">
          <CardContent className="p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 flex-1">
                <div className="p-2 rounded-lg bg-muted">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div className="flex-1 space-y-1">
                  <Label className="text-sm font-medium">{t('hd.r8_title')}</Label>
                  {hardening.limit_login_attempts && (
                    <div className="flex items-center gap-4 mt-3 flex-wrap">
                      <div className="flex items-center gap-2">
                        <Label className="text-xs whitespace-nowrap">{t('hd.r8_attempts')}</Label>
                        <Input
                          type="number"
                          min={1}
                          max={20}
                          value={hardening.login_attempt_limit}
                          onChange={(e) =>
                            setHardening((prev) => ({
                              ...prev,
                              login_attempt_limit: parseInt(e.target.value) || 5
                            }))
                          }
                          className="h-8 text-sm w-20"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <Label className="text-xs whitespace-nowrap">{t('hd.r8_lockout')}</Label>
                        <Input
                          type="number"
                          min={1}
                          max={1440}
                          value={hardening.login_lockout_minutes}
                          onChange={(e) =>
                            setHardening((prev) => ({
                              ...prev,
                              login_lockout_minutes: parseInt(e.target.value) || 5
                            }))
                          }
                          className="h-8 text-sm w-20"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <Switch
                checked={hardening.limit_login_attempts}
                onCheckedChange={(v) => handleToggle('limit_login_attempts', v)}
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function HardeningCard({
  icon,
  title,
  enabled,
  onToggle,
}: {
  icon: React.ReactNode;
  title: string;
  enabled: boolean;
  onToggle: (value: boolean) => void;
}) {
  return (
    <Card className="border">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-muted">{icon}</div>
            <div className="space-y-1">
              <Label className="text-sm font-medium">{title}</Label>
            </div>
          </div>
          <Switch checked={enabled} onCheckedChange={onToggle} />
        </div>
      </CardContent>
    </Card>
  );
}
