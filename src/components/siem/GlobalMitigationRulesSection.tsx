import { countWindowMinutes, withCountingWindow } from '@/utils/blockDuration';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { useSites, Site } from '@/hooks/useSites';
import { supabase } from '@/integrations/supabase/client';
import { MitigationService } from '@/services/MitigationService';
import {
  MitigationConfig,
  AlertTypeMitigation,
  ALERT_TYPE_INFO,
  DURATION_OPTIONS,
  BlockDuration,
  PREDEFINED_POLICIES,
  MitigationPolicy,
  formatMinutesToReadable
} from '@/types/mitigation';
import { Shield, ArrowsClockwise as RefreshCw, CircleNotch as Loader2, FloppyDisk as Save, CaretDown as ChevronDown, CaretRight as ChevronRight, Lightning as Zap, Warning as AlertTriangle, CheckCircle } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';

const ALL_ALERT_TYPES = Object.keys(ALERT_TYPE_INFO) as AlertTypeMitigation[];

interface SiteMitigation {
  site: Site;
  configs: MitigationConfig[];
  savedConfigs: MitigationConfig[];
  loading: boolean;
  error: string | null;
}

export function GlobalMitigationRulesSection() {
  const { sites, loading: sitesLoading } = useSites();
  const [siteStates, setSiteStates] = useState<Map<string, SiteMitigation>>(new Map());
  const [loadingAll, setLoadingAll] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [selectedSites, setSelectedSites] = useState<Set<string>>(new Set());
  const [expandedSites, setExpandedSites] = useState<Set<string>>(new Set());
  const [selectedPreset, setSelectedPreset] = useState<string>('');
  const { toast } = useToast();
  const { t } = useLanguage();

  const activeSites = useMemo(
    () => sites.filter(s => s.status === 'active' || s.status === 'pending'),
    [sites]
  );

  // Translation helpers for constants defined outside component
  const mitTitleMap: Record<string, string> = {
    brute_force: t('gmr.mit_brute_force'),
    brute_force_breach: t('gmr.mit_brute_force_breach'),
    php_file_uploaded: t('gmr.mit_php_file_uploaded'),
    suspicious_query: t('gmr.mit_suspicious_query'),
    scanner_detected: t('gmr.mit_scanner_detected'),
    'manage-user': t('gmr.mit_manage_user'),
    file_editor_used: t('gmr.mit_file_editor_used'),
  };
  const mitDescMap: Record<string, string> = {
    brute_force: t('gmr.mit_brute_force_desc'),
    brute_force_breach: t('gmr.mit_brute_force_breach_desc'),
    php_file_uploaded: t('gmr.mit_php_file_uploaded_desc'),
    suspicious_query: t('gmr.mit_suspicious_query_desc'),
    scanner_detected: t('gmr.mit_scanner_detected_desc'),
    'manage-user': t('gmr.mit_manage_user_desc'),
    file_editor_used: t('gmr.mit_file_editor_used_desc'),
  };
  const mitWarnMap: Record<string, string> = {
    'manage-user': t('gmr.mit_manage_user_warn'),
    file_editor_used: t('gmr.mit_file_editor_warn'),
  };
  const durLabelMap: Record<string, string> = {
    '15min': t('gmr.dur_15min'), '30min': t('gmr.dur_30min'), '1h': t('gmr.dur_1h'),
    '6h': t('gmr.dur_6h'), '24h': t('gmr.dur_24h'), '7days': t('gmr.dur_7days'),
    '30days': t('gmr.dur_30days'), 'permanent': t('gmr.dur_permanent'), 'custom': t('gmr.dur_custom'),
  };
  const sevLabelMap: Record<string, string> = {
    low: t('gmr.sev_low'), medium: t('gmr.sev_medium'), high: t('gmr.sev_high'), critical: t('gmr.sev_critical'),
  };

  // Load mitigation configs for all sites
  const loadAllStates = useCallback(async () => {
    if (activeSites.length === 0) return;
    setLoadingAll(true);

    const newStates = new Map<string, SiteMitigation>();

    await Promise.allSettled(
      activeSites.map(async (site) => {
        try {
          const siteConfig = await MitigationService.getMitigationConfigForSite(site.id);
          let configs = siteConfig.mitigationRules.map(withCountingWindow);

          // Initialize if empty
          if (configs.length === 0) {
            configs = MitigationService.getDefaultConfigs();
          }

          // Ensure all alert types are present
          const existingTypes = new Set(configs.map(c => c.alertType));
          for (const alertType of ALL_ALERT_TYPES) {
            if (!existingTypes.has(alertType)) {
              const info = ALERT_TYPE_INFO[alertType];
              configs.push({
                alertType,
                enabled: false,
                threshold: info.defaultThreshold,
                duration: info.defaultDuration,
                minSeverity: info.defaultSeverity,
              });
            }
          }

          newStates.set(site.id, {
            site,
            configs,
            savedConfigs: JSON.parse(JSON.stringify(configs)),
            loading: false,
            error: null,
          });
        } catch (err: any) {
          newStates.set(site.id, {
            site,
            configs: MitigationService.getDefaultConfigs(),
            savedConfigs: MitigationService.getDefaultConfigs(),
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

  // Save configs for a single site
  const saveSite = async (siteId: string): Promise<boolean> => {
    const entry = siteStates.get(siteId);
    if (!entry) return false;

    if (JSON.stringify(entry.configs) === JSON.stringify(entry.savedConfigs)) return true;

    try {
      await MitigationService.saveMitigationConfigForSite(siteId, entry.configs);

      // Push to plugin
      const { data, error } = await supabase.functions.invoke('push-mitigation', {
        body: {
          site_id: siteId,
          action: 'push_mitigation_rules',
          payload: { rules: entry.configs }
        }
      });

      if (error) {
        console.warn(`Push to plugin failed for ${entry.site.domain}:`, error);
        // Don't fail - config is saved to DB even if plugin push fails
      }

      setSiteStates(prev => {
        const next = new Map(prev);
        next.set(siteId, { ...entry, savedConfigs: JSON.parse(JSON.stringify(entry.configs)) });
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

  // Bulk set a specific rule on selected sites
  const bulkSetRule = (alertType: AlertTypeMitigation, field: string, value: any) => {
    setSiteStates(prev => {
      const next = new Map(prev);
      for (const siteId of selectedSites) {
        const entry = next.get(siteId);
        if (entry) {
          const newConfigs = entry.configs.map(c => {
            if (c.alertType === alertType) {
              return { ...withCountingWindow(c), [field]: value, ...(field === 'duration' && value === 'custom' ? { customMinutes: c.customMinutes || 60 } : {}) };
            }
            return c;
          });
          next.set(siteId, { ...entry, configs: newConfigs });
        }
      }
      return next;
    });
  };

  // Apply a preset to selected sites
  const applyPresetToSelected = (policyKey: string) => {
    const policy = PREDEFINED_POLICIES[policyKey as MitigationPolicy];
    if (!policy) return;

    setSiteStates(prev => {
      const next = new Map(prev);
      for (const siteId of selectedSites) {
        const entry = next.get(siteId);
        if (entry) {
          const newConfigs = entry.configs.map(c => {
            const presetConfig = policy.configs[c.alertType];
            if (presetConfig) {
              return { ...withCountingWindow(c), ...presetConfig };
            }
            return c;
          });
          next.set(siteId, { ...entry, configs: newConfigs });
        }
      }
      return next;
    });

    toast({
      title: t('gmr.preset_applied_title', { name: policy.name }),
      description: t('gmr.preset_applied_desc', { count: selectedSites.size })
    });
  };

  // Save all selected sites with pending changes
  const saveSelectedSites = async () => {
    const sitesToSave = Array.from(selectedSites).filter(id => {
      const entry = siteStates.get(id);
      return entry && JSON.stringify(entry.configs) !== JSON.stringify(entry.savedConfigs);
    });

    if (sitesToSave.length === 0) {
      toast({ title: t('gmr.no_changes'), description: t('gmr.no_pending') });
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
      title: t('gmr.rules_applied'),
      description: failed > 0
        ? t('gmr.updated_failed_desc', { success, failed })
        : t('gmr.updated_desc', { success }),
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
          next.set(siteId, { ...entry, configs: JSON.parse(JSON.stringify(entry.savedConfigs)) });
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

  const selectAll = () => setSelectedSites(new Set(activeSites.map(s => s.id)));
  const selectNone = () => setSelectedSites(new Set());

  // Count sites with changes
  const sitesWithChanges = Array.from(siteStates.entries()).filter(
    ([, entry]) => JSON.stringify(entry.configs) !== JSON.stringify(entry.savedConfigs)
  ).length;

  // Get rule summary across all sites
  const getRuleSummary = (alertType: AlertTypeMitigation) => {
    let enabled = 0;
    let total = 0;
    for (const [, entry] of siteStates) {
      total++;
      const rule = entry.configs.find(c => c.alertType === alertType);
      if (rule?.enabled) enabled++;
    }
    return { enabled, total };
  };

  const getEnabledCount = (configs: MitigationConfig[]) => {
    return configs.filter(c => c.enabled).length;
  };

  if (sitesLoading || loadingAll) {
    return (
      <div className="flex items-center justify-center min-h-64">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span>{t('gmr.loading')}</span>
        </div>
      </div>
    );
  }

  if (activeSites.length === 0) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <Zap className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">{t('gmr.no_active_sites')}</h3>
          <p className="text-muted-foreground">{t('gmr.add_sites')}</p>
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
            <Zap className="h-5 w-5 text-primary" />
            {t('gmr.global_rules')}
          </h3>
        </div>
        <Button variant="outline" size="sm" onClick={loadAllStates} disabled={loadingAll}>
          <RefreshCw className={`h-4 w-4 mr-2 ${loadingAll ? 'animate-spin' : ''}`} />
          {t('gmr.reload_all')}
        </Button>
      </div>

      {/* Bulk Actions Bar */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Label className="text-sm font-medium">{t('gmr.bulk_selection')}</Label>
              <Button variant="outline" size="sm" onClick={selectAll}>{t('gmr.select_all')}</Button>
              <Button variant="ghost" size="sm" onClick={selectNone}>{t('gmr.deselect')}</Button>
              <Badge variant="secondary">{selectedSites.size} / {activeSites.length} {t('gmr.selected_of')}</Badge>
            </div>
          </div>

          {selectedSites.size > 0 && (
            <div className="space-y-4">
              {/* Preset Selector */}
              <div className="flex items-center gap-3">
                <Label className="text-xs text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                  {t('gmr.apply_template')}
                </Label>
                <Select value={selectedPreset} onValueChange={(val) => { setSelectedPreset(val); applyPresetToSelected(val); }}>
                  <SelectTrigger className="w-[200px]">
                    <SelectValue placeholder={t('gmr.select_template')} />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(PREDEFINED_POLICIES).filter(([key]) => key !== 'custom').map(([key, policy]) => {
                      const policyNameKey = `gmr.pol_${key}` as const;
                      return (
                        <SelectItem key={key} value={key}>
                          {t(policyNameKey)}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              {/* Per-rule bulk controls */}
              <div>
                <Label className="text-xs text-muted-foreground uppercase tracking-wider">
                  {t('gmr.bulk_config')}
                </Label>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-2">
                  {ALL_ALERT_TYPES.map((alertType, index) => {
                    const info = ALERT_TYPE_INFO[alertType];
                    const summary = getRuleSummary(alertType);
                    const allEnabled = Array.from(selectedSites).every(id => {
                      const entry = siteStates.get(id);
                      return entry?.configs.find(c => c.alertType === alertType)?.enabled;
                    });
                    const someEnabled = Array.from(selectedSites).some(id => {
                      const entry = siteStates.get(id);
                      return entry?.configs.find(c => c.alertType === alertType)?.enabled;
                    });

                    // Get representative values from first selected site
                    const firstSelectedId = Array.from(selectedSites)[0];
                    const firstEntry = firstSelectedId ? siteStates.get(firstSelectedId) : null;
                    const firstRule = firstEntry?.configs.find(c => c.alertType === alertType);

                    // Last item in odd-count list spans full width
                    const isLastOdd = index === ALL_ALERT_TYPES.length - 1 && ALL_ALERT_TYPES.length % 2 !== 0;

                    return (
                      <div key={alertType} className={`p-3 rounded-md border bg-card space-y-2 ${isLastOdd ? 'lg:col-span-2' : ''}`}>
                        <div className="flex items-center justify-between">
                          <div className="flex-1 min-w-0">
                           <p className="text-sm font-medium">{mitTitleMap[alertType] || info.title}</p>
                            <p className="text-[10px] text-muted-foreground">{summary.enabled}/{summary.total} {t('gmr.active')}</p>
                          </div>
                          <div className="flex gap-1">
                            <Button
                              variant={allEnabled ? "default" : "outline"}
                              size="sm"
                              className="h-6 px-2 text-xs"
                              onClick={() => bulkSetRule(alertType, 'enabled', true)}
                            >
                              ON
                            </Button>
                            <Button
                              variant={!someEnabled ? "default" : "outline"}
                              size="sm"
                              className="h-6 px-2 text-xs"
                              onClick={() => bulkSetRule(alertType, 'enabled', false)}
                            >
                              OFF
                            </Button>
                          </div>
                        </div>

                        {/* Detailed config controls - always visible */}
                        <div className={`grid grid-cols-3 gap-2 pt-2 border-t ${!someEnabled ? 'opacity-50' : ''}`}>
                          {/* Threshold */}
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">{t('gmr.threshold')}</Label>
                            <div className="flex items-center gap-1">
                              <Input
                                type="number"
                                min="1"
                                max="50"
                                placeholder={String(firstRule?.threshold ?? info.defaultThreshold)}
                                onChange={(e) => {
                                  const val = parseInt(e.target.value);
                                  if (val > 0) bulkSetRule(alertType, 'threshold', val);
                                }}
                                className="w-16 h-7 text-xs"
                              />
                              <span className="text-[10px] text-muted-foreground">{t('gmr.attempts')}</span>
                            </div>
                          </div>

                          {/* Duration */}
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">{t('gmr.duration')}</Label>
                            <Select
                              defaultValue={firstRule?.duration ?? info.defaultDuration}
                              onValueChange={(val) => bulkSetRule(alertType, 'duration', val)}
                            >
                              <SelectTrigger className="h-7 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {DURATION_OPTIONS.map(opt => (
                                  <SelectItem key={opt.value} value={opt.value}>{durLabelMap[opt.value] || opt.label}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-1"><Label className="text-[10px]">{t('mrl.count_window')}</Label><Input type="number" min="1" max="525600" placeholder={String(countWindowMinutes(firstRule || { duration: info.defaultDuration }))} onChange={e => { const value = Number(e.target.value); if (value >= 1 && value <= 525600) bulkSetRule(alertType, 'countWindowMinutes', value); }} /></div>
                          <div className="space-y-1"><Label className="text-[10px]">{t('mrl.custom_minutes')}</Label><Input type="number" min="1" max="525600" placeholder="60" onChange={e => { const value = Number(e.target.value); if (value >= 1 && value <= 525600) bulkSetRule(alertType, 'customMinutes', value); }} /></div>
                          {/* Min Severity */}
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">{t('gmr.min_severity')}</Label>
                            <Select
                              defaultValue={firstRule?.minSeverity ?? info.defaultSeverity}
                              onValueChange={(val) => bulkSetRule(alertType, 'minSeverity', val)}
                            >
                              <SelectTrigger className="h-7 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="low">{sevLabelMap.low}</SelectItem>
                                <SelectItem value="medium">{sevLabelMap.medium}</SelectItem>
                                <SelectItem value="high">{sevLabelMap.high}</SelectItem>
                                <SelectItem value="critical">{sevLabelMap.critical}</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Save / Discard bar */}
      {sitesWithChanges > 0 && (
        <div className="flex items-center justify-between gap-3 p-4 rounded-lg border bg-muted/50">
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{sitesWithChanges}</span> {t('gmr.sites_pending')}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={discardSelected} disabled={savingAll}>
              {t('gmr.discard')}
            </Button>
            <Button size="sm" onClick={saveSelectedSites} disabled={savingAll}>
              {savingAll ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
              {t('gmr.save_changes')} ({sitesWithChanges})
            </Button>
          </div>
        </div>
      )}

      {/* Per-site overview */}
      <div className="space-y-2">
        {activeSites.map(site => {
          const entry = siteStates.get(site.id);
          if (!entry) return null;

          const enabledCount = getEnabledCount(entry.configs);
          const hasChanges = JSON.stringify(entry.configs) !== JSON.stringify(entry.savedConfigs);
          const isExpanded = expandedSites.has(site.id);

          return (
            <Card key={site.id} className={hasChanges ? 'border-primary/50' : ''}>
              <CardContent className="p-0">
                {/* Site row */}
                <div className="flex items-center gap-3 p-4">
                  <Checkbox
                    checked={selectedSites.has(site.id)}
                    onCheckedChange={() => toggleSite(site.id)}
                  />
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
                        {t('gmr.changes')}
                      </Badge>
                    )}
                    <Badge variant={enabledCount > 0 ? 'default' : 'secondary'}>
                      {enabledCount}/{ALL_ALERT_TYPES.length} {t('gmr.enabled_rules')}
                    </Badge>
                    {entry.error && (
                      <Badge variant="destructive" className="text-xs">Error</Badge>
                    )}
                  </div>
                </div>

                {/* Expanded: show all rules for this site */}
                {isExpanded && (
                  <div className="px-4 pb-4 border-t pt-4 space-y-3">
                    {entry.configs.map((config, idx) => {
                      const info = ALERT_TYPE_INFO[config.alertType];
                      if (!info) return null;

                      return (
                        <div key={config.alertType} className="flex flex-col gap-2 p-3 rounded-md border bg-muted/30">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm font-medium">{mitTitleMap[config.alertType] || info.title}</p>
                              <p className="text-xs text-muted-foreground">{mitDescMap[config.alertType] || info.description}</p>
                            </div>
                            <Switch
                              checked={config.enabled}
                              onCheckedChange={(enabled) => {
                                setSiteStates(prev => {
                                  const next = new Map(prev);
                                  const e = next.get(site.id);
                                  if (e) {
                                    const newConfigs = [...e.configs];
                                    newConfigs[idx] = { ...newConfigs[idx], enabled };
                                    next.set(site.id, { ...e, configs: newConfigs });
                                  }
                                  return next;
                                });
                              }}
                            />
                          </div>

                          {config.enabled && (
                            <div className="grid grid-cols-3 gap-3 pt-2 border-t">
                              {/* Threshold */}
                              <div className="space-y-1">
                                <Label className="text-xs">{t('gmr.threshold_label')}</Label>
                                <div className="flex items-center gap-1">
                                  <Input
                                    type="number"
                                    min="1"
                                    max="50"
                                    value={config.threshold}
                                    onChange={(e) => {
                                      setSiteStates(prev => {
                                        const next = new Map(prev);
                                        const en = next.get(site.id);
                                        if (en) {
                                          const newConfigs = [...en.configs];
                                          newConfigs[idx] = { ...newConfigs[idx], threshold: parseInt(e.target.value) || 1 };
                                          next.set(site.id, { ...en, configs: newConfigs });
                                        }
                                        return next;
                                      });
                                    }}
                                    className="w-16 h-8 text-xs"
                                  />
                                  <span className="text-xs text-muted-foreground">{t('gmr.attempts_label')}</span>
                                </div>
                              </div>

                              {/* Duration */}
                              <div className="space-y-1">
                                <Label className="text-xs">{t('gmr.duration_label')}</Label>
                                <Select
                                  value={config.duration}
                                  onValueChange={(val) => {
                                    setSiteStates(prev => {
                                      const next = new Map(prev);
                                      const en = next.get(site.id);
                                      if (en) {
                                        const newConfigs = [...en.configs];
                                        newConfigs[idx] = { ...withCountingWindow(newConfigs[idx]), duration: val as BlockDuration, ...(val === 'custom' ? { customMinutes: newConfigs[idx].customMinutes || 60 } : {}) };
                                        next.set(site.id, { ...en, configs: newConfigs });
                                      }
                                      return next;
                                    });
                                  }}
                                >
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {DURATION_OPTIONS.map(opt => (
                                      <SelectItem key={opt.value} value={opt.value}>{durLabelMap[opt.value] || opt.label}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>

                              <div className="space-y-1"><Label className="text-xs">{t('mrl.count_window')}</Label><Input type="number" min="1" max="525600" value={countWindowMinutes(config)} onChange={e => setSiteStates(prev => { const next = new Map(prev); const entry = next.get(site.id); if (entry) next.set(site.id, { ...entry, configs: entry.configs.map((r, i) => i === idx ? { ...withCountingWindow(r), countWindowMinutes: Math.max(1, Math.min(525600, parseInt(e.target.value) || 1)) } : r) }); return next; })} /></div>
                              {config.duration === 'custom' && <div className="space-y-1"><Label className="text-xs">{t('mrl.custom_minutes')}</Label><Input type="number" min="1" max="525600" value={config.customMinutes || 60} onChange={e => setSiteStates(prev => { const next = new Map(prev); const entry = next.get(site.id); if (entry) next.set(site.id, { ...entry, configs: entry.configs.map((r, i) => i === idx ? { ...withCountingWindow(r), customMinutes: Math.max(1, Math.min(525600, parseInt(e.target.value) || 1)) } : r) }); return next; })} /></div>}
                              {/* Min Severity */}
                              <div className="space-y-1">
                                <Label className="text-xs">{t('gmr.min_sev_label')}</Label>
                                <Select
                                  value={config.minSeverity}
                                  onValueChange={(val) => {
                                    setSiteStates(prev => {
                                      const next = new Map(prev);
                                      const en = next.get(site.id);
                                      if (en) {
                                        const newConfigs = [...en.configs];
                                        newConfigs[idx] = { ...newConfigs[idx], minSeverity: val as any };
                                        next.set(site.id, { ...en, configs: newConfigs });
                                      }
                                      return next;
                                    });
                                  }}
                                >
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="low">{sevLabelMap.low}</SelectItem>
                                    <SelectItem value="medium">{sevLabelMap.medium}</SelectItem>
                                    <SelectItem value="high">{sevLabelMap.high}</SelectItem>
                                    <SelectItem value="critical">{sevLabelMap.critical}</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>
                          )}

                          {info.requiresWarning && config.enabled && (
                            <div className="p-2 bg-warning/10 border border-warning/20 rounded text-xs text-warning-foreground">
                              {mitWarnMap[config.alertType] || info.warningMessage}
                            </div>
                          )}
                        </div>
                      );
                    })}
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
