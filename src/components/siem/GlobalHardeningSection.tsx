import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { useSites, Site } from '@/hooks/useSites';
import { supabase } from '@/integrations/supabase/client';
import { Shield, ArrowsClockwise as RefreshCw, CircleNotch as Loader2, FloppyDisk as Save, XCircle, Globe, Key as KeyRound, Users, FolderLock, ShieldWarning as ShieldAlert, CheckCircle, Warning as AlertTriangle, CaretDown as ChevronDown, CaretRight as ChevronRight, CheckSquare } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';
import { HardeningIcon } from '@/components/icons/siemwp-icons';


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

const HARDENING_RULES_KEYS = [
  { key: 'disable_xmlrpc', labelKey: 'ghs.disable_xmlrpc', icon: XCircle, descKey: 'ghs.desc_xmlrpc' },
  { key: 'restrict_rest_api', labelKey: 'ghs.restrict_rest', icon: Globe, descKey: 'ghs.desc_rest' },
  { key: 'rename_login_enabled', labelKey: 'ghs.hide_login', icon: KeyRound, descKey: 'ghs.desc_hide_login' },
  { key: 'block_user_enumeration', labelKey: 'ghs.block_enum', icon: Users, descKey: 'ghs.desc_enum' },
  { key: 'protect_common_paths', labelKey: 'ghs.protect_dirs', icon: FolderLock, descKey: 'ghs.desc_dirs' },
  { key: 'limit_login_attempts', labelKey: 'ghs.limit_login', icon: ShieldAlert, descKey: 'ghs.desc_limit' },
  { key: 'hide_wp_version', labelKey: 'ghs.hide_wp_ver', icon: Shield, descKey: 'ghs.desc_hide_ver' },
  { key: 'hide_login_errors', labelKey: 'ghs.hide_login_enum', icon: ShieldAlert, descKey: 'ghs.desc_login_enum' },
] as const;

type HardeningBoolKey = typeof HARDENING_RULES_KEYS[number]['key'];

interface SiteHardening {
  site: Site;
  state: HardeningState;
  savedState: HardeningState;
  loading: boolean;
  error: string | null;
}

export function GlobalHardeningSection() {
  const { sites, loading: sitesLoading } = useSites();
  const [siteStates, setSiteStates] = useState<Map<string, SiteHardening>>(new Map());
  const [loadingAll, setLoadingAll] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [selectedSites, setSelectedSites] = useState<Set<string>>(new Set());
  const [expandedSites, setExpandedSites] = useState<Set<string>>(new Set());
  // Los recuadros de selección por dominio están ocultos por defecto; se
  // muestran solo al pulsar "Seleccionar".
  const [selectionMode, setSelectionMode] = useState(false);
  const { toast } = useToast();
  const { t } = useLanguage();

  const activeSites = useMemo(
    () => sites.filter(s => s.status === 'active' || s.status === 'pending'),
    [sites]
  );

  // Load hardening states for all sites
  const loadAllStates = useCallback(async () => {
    if (activeSites.length === 0) return;
    setLoadingAll(true);

    const newStates = new Map<string, SiteHardening>();

    await Promise.allSettled(
      activeSites.map(async (site) => {
        try {
          // Try cached state first
          const { data: cached } = await supabase
            .from('site_configurations')
            .select('config_value, updated_at')
            .eq('site_id', site.id)
            .eq('config_key', 'hardening_state')
            .maybeSingle();

          const state = cached?.config_value
            ? { ...DEFAULT_HARDENING, ...(cached.config_value as any) }
            : { ...DEFAULT_HARDENING };

          newStates.set(site.id, {
            site,
            state,
            savedState: { ...state },
            loading: false,
            error: null,
          });
        } catch (err: any) {
          newStates.set(site.id, {
            site,
            state: { ...DEFAULT_HARDENING },
            savedState: { ...DEFAULT_HARDENING },
            loading: false,
            error: err.message,
          });
        }
      })
    );

    setSiteStates(newStates);
    setLoadingAll(false);
  }, [activeSites]);

  useEffect(() => {
    if (!sitesLoading && activeSites.length > 0) {
      loadAllStates();
    }
  }, [sitesLoading, activeSites.length, loadAllStates]);

  // Sync a single site from plugin
  const syncSite = async (siteId: string) => {
    setSiteStates(prev => {
      const next = new Map(prev);
      const entry = next.get(siteId);
      if (entry) next.set(siteId, { ...entry, loading: true, error: null });
      return next;
    });

    try {
      const { data, error } = await supabase.functions.invoke('sync-hardening', {
        body: { site_id: siteId }
      });

      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || t('ghs.sync_error'));

      const state = { ...DEFAULT_HARDENING, ...data.hardening };
      setSiteStates(prev => {
        const next = new Map(prev);
        const entry = next.get(siteId);
        if (entry) next.set(siteId, { ...entry, state, savedState: { ...state }, loading: false });
        return next;
      });
    } catch (err: any) {
      setSiteStates(prev => {
        const next = new Map(prev);
        const entry = next.get(siteId);
        if (entry) next.set(siteId, { ...entry, loading: false, error: err.message });
        return next;
      });
    }
  };

  // Save changes for a single site
  const saveSite = async (siteId: string): Promise<boolean> => {
    const entry = siteStates.get(siteId);
    if (!entry) return false;

    const diff: Partial<HardeningState> = {};
    for (const key of Object.keys(entry.state) as (keyof HardeningState)[]) {
      if (entry.state[key] !== entry.savedState[key]) {
        (diff as any)[key] = entry.state[key];
      }
    }

    if (Object.keys(diff).length === 0) return true;

    try {
      const { data, error } = await supabase.functions.invoke('push-mitigation', {
        body: {
          site_id: siteId,
          action: 'push_hardening',
          payload: { settings: diff }
        }
      });

      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || t('ghs.error_applying'));

      // Update cache
      await supabase
        .from('site_configurations')
        .upsert({
          site_id: siteId,
          config_key: 'hardening_state',
          config_value: entry.state as any,
          updated_at: new Date().toISOString()
        }, { onConflict: 'site_id,config_key' });

      setSiteStates(prev => {
        const next = new Map(prev);
        next.set(siteId, { ...entry, savedState: { ...entry.state } });
        return next;
      });

      return true;
    } catch (err: any) {
      toast({
        title: `${t('common.error')} - ${entry.site.name || entry.site.domain}`,
        description: err.message,
        variant: 'destructive'
      });
      return false;
    }
  };

  // Bulk apply: set a rule on selected sites
  const bulkSetRule = (ruleKey: HardeningBoolKey, value: boolean) => {
    setSiteStates(prev => {
      const next = new Map(prev);
      for (const siteId of selectedSites) {
        const entry = next.get(siteId);
        if (entry) {
          next.set(siteId, {
            ...entry,
            state: { ...entry.state, [ruleKey]: value }
          });
        }
      }
      return next;
    });
  };

  // Save all selected sites with pending changes
  const saveSelectedSites = async () => {
    const sitesToSave = Array.from(selectedSites).filter(id => {
      const entry = siteStates.get(id);
      return entry && JSON.stringify(entry.state) !== JSON.stringify(entry.savedState);
    });

    if (sitesToSave.length === 0) {
      toast({ title: t('ghs.no_changes'), description: t('ghs.no_pending_changes') });
      return;
    }

    setSavingAll(true);
    let success = 0;
    let failed = 0;

    for (const siteId of sitesToSave) {
      const ok = await saveSite(siteId);
      if (ok) success++;
      else failed++;
    }

    setSavingAll(false);
    toast({
      title: t('ghs.changes_applied'),
      description: failed > 0 
        ? t('ghs.updated_failed_desc', { success, failed })
        : t('ghs.updated_desc', { success }),
      variant: failed > 0 ? 'destructive' : 'default'
    });
  };

  // Discard changes on selected
  const discardSelected = () => {
    setSiteStates(prev => {
      const next = new Map(prev);
      for (const siteId of selectedSites) {
        const entry = next.get(siteId);
        if (entry) {
          next.set(siteId, { ...entry, state: { ...entry.savedState } });
        }
      }
      return next;
    });
  };

  // Toggle site selection
  const toggleSite = (siteId: string) => {
    setSelectedSites(prev => {
      const next = new Set(prev);
      if (next.has(siteId)) next.delete(siteId);
      else next.add(siteId);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedSites(new Set(activeSites.map(s => s.id)));
  };

  const selectNone = () => {
    setSelectedSites(new Set());
    setSelectionMode(false);
  };

  // Count sites with changes
  const sitesWithChanges = Array.from(siteStates.entries()).filter(
    ([, entry]) => JSON.stringify(entry.state) !== JSON.stringify(entry.savedState)
  ).length;

  // Get rule status across all sites
  const getRuleSummary = (ruleKey: HardeningBoolKey) => {
    let enabled = 0;
    let total = 0;
    for (const [, entry] of siteStates) {
      total++;
      if (entry.state[ruleKey]) enabled++;
    }
    return { enabled, total };
  };

  const getActiveCount = (state: HardeningState) => {
    return [
      state.disable_xmlrpc,
      state.restrict_rest_api,
      state.rename_login_enabled,
      state.block_user_enumeration,
      state.protect_common_paths,
      state.limit_login_attempts,
      state.hide_wp_version,
      state.hide_login_errors,
    ].filter(Boolean).length;
  };

  if (sitesLoading || loadingAll) {
    return (
      <div className="flex items-center justify-center min-h-64">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span>{t('ghs.loading')}</span>
        </div>
      </div>
    );
  }

  if (activeSites.length === 0) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <HardeningIcon className="h-14 w-14 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">{t('ghs.no_active_sites')}</h3>
          <p className="text-muted-foreground">{t('ghs.add_sites')}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <HardeningIcon className="h-6 w-6 text-primary" />
            {t('ghs.global_hardening')}
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {!selectionMode && (
            <Button variant="outline" size="sm" onClick={() => setSelectionMode(true)} className="gap-1.5">
              <CheckSquare className="h-4 w-4" />
              {t('ghs.select')}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={loadAllStates} disabled={loadingAll}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loadingAll ? 'animate-spin' : ''}`} />
            {t('ghs.reload_all')}
          </Button>
        </div>
      </div>

      {/* Bulk Actions Bar — solo en modo selección */}
      {selectionMode && (
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Label className="text-sm font-medium">{t('ghs.bulk_selection')}</Label>
              <Button variant="outline" size="sm" onClick={selectAll}>{t('ghs.select_all')}</Button>
              <Button variant="ghost" size="sm" onClick={selectNone}>{t('ghs.deselect')}</Button>
              <Badge variant="secondary">{selectedSites.size} / {activeSites.length} {t('ghs.selected_of')}</Badge>
            </div>
          </div>

          {selectedSites.size > 0 && (
            <div className="space-y-3">
              <Label className="text-xs text-muted-foreground uppercase tracking-wider">{t('ghs.bulk_apply')}</Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                {HARDENING_RULES_KEYS.map(rule => {
                  const summary = getRuleSummary(rule.key);
                  const allEnabled = Array.from(selectedSites).every(id => siteStates.get(id)?.state[rule.key]);
                  const someEnabled = Array.from(selectedSites).some(id => siteStates.get(id)?.state[rule.key]);

                  return (
                    <div key={rule.key} className="flex items-center gap-2 p-2 rounded-md border bg-card">
                      <rule.icon className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium truncate">{t(rule.labelKey)}</p>
                        <p className="text-[10px] text-muted-foreground">{summary.enabled}/{summary.total} {t('ghs.active')}</p>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          variant={allEnabled ? "default" : "outline"}
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => bulkSetRule(rule.key, true)}
                        >
                          ON
                        </Button>
                        <Button
                          variant={!someEnabled ? "default" : "outline"}
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => bulkSetRule(rule.key, false)}
                        >
                          OFF
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      )}

      {/* Save / Discard bar */}
      {sitesWithChanges > 0 && (
        <div className="flex items-center justify-between gap-3 p-4 rounded-lg border bg-muted/50">
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{sitesWithChanges}</span> {t('ghs.sites_pending')}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={discardSelected} disabled={savingAll}>
               {t('ghs.discard')}
            </Button>
            <Button size="sm" onClick={saveSelectedSites} disabled={savingAll}>
              {savingAll ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
              {t('ghs.save_changes')} ({sitesWithChanges})
            </Button>
          </div>
        </div>
      )}

      {/* Per-site overview */}
      <div className="space-y-2">
        {activeSites.map(site => {
          const entry = siteStates.get(site.id);
          if (!entry) return null;

          const activeCount = getActiveCount(entry.state);
          const hasChanges = JSON.stringify(entry.state) !== JSON.stringify(entry.savedState);
          const isExpanded = expandedSites.has(site.id);

          return (
            <Card key={site.id} className={hasChanges ? 'border-primary/50' : ''}>
              <CardContent className="p-0">
                {/* Site row */}
                <div className="flex items-center gap-3 p-4">
                  {selectionMode && (
                    <Checkbox
                      checked={selectedSites.has(site.id)}
                      onCheckedChange={() => toggleSite(site.id)}
                    />
                  )}
                  <button
                    className="flex items-center gap-2 flex-1 text-left"
                    onClick={() => {
                      setExpandedSites(prev => {
                        const next = new Set(prev);
                        if (next.has(site.id)) next.delete(site.id);
                        else next.add(site.id);
                        return next;
                      });
                    }}
                  >
                    {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{site.name || site.domain}</p>
                      <p className="text-xs text-muted-foreground truncate">{site.domain}</p>
                    </div>
                  </button>

                  <div className="flex items-center gap-2">
                    {hasChanges && (
                      <Badge variant="outline" className="text-xs border-primary/50 text-primary">
                        {t('ghs.changes')}
                      </Badge>
                    )}
                    <Badge variant={activeCount > 0 ? 'default' : 'secondary'}>
                      {activeCount}/8
                    </Badge>
                    {entry.loading ? (
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    ) : (
                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => syncSite(site.id)}>
                        <RefreshCw className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Quick toggles row */}
                <div className="flex flex-wrap items-center gap-1 px-4 pb-3">
                  {HARDENING_RULES_KEYS.map(rule => (
                    <Badge
                      key={rule.key}
                      variant={entry.state[rule.key] ? 'default' : 'outline'}
                      className="cursor-pointer text-[10px] h-5 select-none"
                      onClick={() => {
                        setSiteStates(prev => {
                          const next = new Map(prev);
                          const current = next.get(site.id);
                          if (current) {
                            next.set(site.id, {
                              ...current,
                              state: { ...current.state, [rule.key]: !current.state[rule.key] }
                            });
                          }
                          return next;
                        });
                      }}
                    >
                      {entry.state[rule.key] ? <CheckCircle className="h-3 w-3 mr-1" /> : null}
                      {t(rule.labelKey)}
                    </Badge>
                  ))}
                </div>

                {/* Expanded: detailed controls */}
                {isExpanded && (
                  <div className="border-t px-4 py-4 space-y-3 bg-muted/30">
                    {entry.error && (
                      <Alert variant="destructive">
                        <XCircle className="h-4 w-4" />
                        <AlertDescription>{entry.error}</AlertDescription>
                      </Alert>
                    )}

                    {HARDENING_RULES_KEYS.map(rule => (
                      <div key={rule.key} className="flex items-center justify-between py-1">
                        <div className="flex items-center gap-2">
                          <rule.icon className="h-4 w-4 text-muted-foreground" />
                          <div>
                            <p className="text-sm font-medium">{t(rule.labelKey)}</p>
                            <p className="text-xs text-muted-foreground">{t(rule.descKey)}</p>
                          </div>
                        </div>
                        <Switch
                          checked={entry.state[rule.key] as boolean}
                          onCheckedChange={(v) => {
                            setSiteStates(prev => {
                              const next = new Map(prev);
                              const current = next.get(site.id);
                              if (current) {
                                next.set(site.id, {
                                  ...current,
                                  state: { ...current.state, [rule.key]: v }
                                });
                              }
                              return next;
                            });
                          }}
                        />
                      </div>
                    ))}

                    {/* Login slug input if enabled */}
                    {entry.state.rename_login_enabled && (
                      <div className="flex items-center gap-2 pl-6">
                        <Label className="text-xs">{t('ghs.slug_label')}</Label>
                        <Input
                          value={entry.state.rename_login_slug}
                          onChange={(e) => {
                            setSiteStates(prev => {
                              const next = new Map(prev);
                              const current = next.get(site.id);
                              if (current) {
                                next.set(site.id, {
                                  ...current,
                                  state: { ...current.state, rename_login_slug: e.target.value }
                                });
                              }
                              return next;
                            });
                          }}
                          placeholder="siem-wordpress-login"
                          className="h-7 text-sm max-w-48"
                        />
                      </div>
                    )}

                    {/* Login attempts config if enabled */}
                    {entry.state.limit_login_attempts && (
                      <div className="flex items-center gap-4 pl-6 flex-wrap">
                        <div className="flex items-center gap-2">
                          <Label className="text-xs">{t('ghs.attempts_label')}</Label>
                          <Input
                            type="number" min={1} max={20}
                            value={entry.state.login_attempt_limit}
                            onChange={(e) => {
                              setSiteStates(prev => {
                                const next = new Map(prev);
                                const current = next.get(site.id);
                                if (current) {
                                  next.set(site.id, {
                                    ...current,
                                    state: { ...current.state, login_attempt_limit: parseInt(e.target.value) || 5 }
                                  });
                                }
                                return next;
                              });
                            }}
                            className="h-7 text-sm w-16"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Label className="text-xs">{t('ghs.lockout_label')}</Label>
                          <Input
                            type="number" min={1} max={1440}
                            value={entry.state.login_lockout_minutes}
                            onChange={(e) => {
                              setSiteStates(prev => {
                                const next = new Map(prev);
                                const current = next.get(site.id);
                                if (current) {
                                  next.set(site.id, {
                                    ...current,
                                    state: { ...current.state, login_lockout_minutes: parseInt(e.target.value) || 5 }
                                  });
                                }
                                return next;
                              });
                            }}
                            className="h-7 text-sm w-16"
                          />
                        </div>
                      </div>
                    )}

                    {/* Per-site save button */}
                    {hasChanges && (
                      <div className="flex justify-end gap-2 pt-2 border-t">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSiteStates(prev => {
                              const next = new Map(prev);
                              next.set(site.id, { ...entry, state: { ...entry.savedState } });
                              return next;
                            });
                          }}
                        >
                          {t('ghs.discard')}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => saveSite(site.id).then(ok => {
                            if (ok) toast({ title: t('ghs.saved'), description: t('ghs.hardening_updated', { domain: site.name || site.domain }) });
                          })}
                        >
                          <Save className="h-4 w-4 mr-2" />
                          {t('ghs.save_site')}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
