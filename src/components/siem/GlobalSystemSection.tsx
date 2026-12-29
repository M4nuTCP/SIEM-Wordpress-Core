import { useState, useRef, useEffect, useCallback } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Package, Info, Warning as AlertTriangle, ArrowsClockwise as RefreshCw, MagnifyingGlass as Search, CircleNotch as Loader2, CheckSquare, FloppyDisk as Save, Download, ShieldWarning as ShieldAlert, Globe, SquaresFour as LayoutGrid } from "@phosphor-icons/react";
import { SystemInfoSection, SystemInfoSectionHandle } from './SystemInfoSection';
import { SystemAggregatedView } from './SystemAggregatedView';
import { GlobalInfoEventLog } from './GlobalInfoEventLog';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { compareVersions } from '@/utils/versionComparison';
import { useLanguage } from '@/contexts/LanguageContext';

const MIN_PLUGIN_VERSION = '1.2.2';
const VIEW_MODE_STORAGE_KEY = 'siemwp:gsys:plugins-themes-view';
type SystemViewMode = 'by-domain' | 'by-component';

const readInitialViewMode = (): SystemViewMode => {
  if (typeof window === 'undefined') return 'by-domain';
  try {
    const stored = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return stored === 'by-component' ? 'by-component' : 'by-domain';
  } catch {
    return 'by-domain';
  }
};

export function GlobalSystemSection() {
  const [activeTab, setActiveTab] = useState('plugins-themes');
  // Los recuadros de selección por dominio están ocultos por defecto; se
  // muestran solo al pulsar "Seleccionar".
  const [selectionMode, setSelectionMode] = useState(false);
  const systemInfoRef = useRef<SystemInfoSectionHandle | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<SystemViewMode>(readInitialViewMode);
  const { toast } = useToast();
  const { t } = useLanguage();

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
    } catch { /* ignore */ }
  }, [viewMode]);

  // Selection state
  const [selectedSiteIds, setSelectedSiteIds] = useState<Set<string>>(new Set());
  const [allSiteIds, setAllSiteIds] = useState<string[]>([]);

  // Bulk auto-update state
  const [bulkAutoPlugins, setBulkAutoPlugins] = useState(false);
  const [bulkAutoThemes, setBulkAutoThemes] = useState(false);
  const [savedAutoPlugins, setSavedAutoPlugins] = useState(false);
  const [savedAutoThemes, setSavedAutoThemes] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [bulkUpdatingAll, setBulkUpdatingAll] = useState(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [showIncompatibleDialog, setShowIncompatibleDialog] = useState(false);
  const [incompatibleSites, setIncompatibleSites] = useState<{domain: string; version: string | null}[]>([]);
  const [selectedIncompatible, setSelectedIncompatible] = useState<{domain: string; version: string | null}[]>([]);
  
  // Sync allSiteIds from SystemInfoSection
  useEffect(() => {
    const interval = setInterval(() => {
      if (systemInfoRef.current) {
        const ids = systemInfoRef.current.getSiteIds();
        if (ids.length > 0 && ids.length !== allSiteIds.length) {
          setAllSiteIds(ids);
        }
      }
    }, 500);
    return () => clearInterval(interval);
  }, [allSiteIds.length]);

  // Load auto-update config for selected sites
  const loadSelectedConfig = useCallback(async (ids: string[]) => {
    if (ids.length === 0) {
      setBulkAutoPlugins(false);
      setBulkAutoThemes(false);
      setSavedAutoPlugins(false);
      setSavedAutoThemes(false);
      setConfigLoaded(true);
      setHasUnsavedChanges(false);
      return;
    }

    try {
      const { data: configs } = await supabase
        .from('site_auto_update_config')
        .select('site_id, auto_update_plugins, auto_update_themes')
        .in('site_id', ids);

      if (configs && configs.length === ids.length) {
        const plugins = configs.every(c => c.auto_update_plugins);
        const themes = configs.every(c => c.auto_update_themes);
        setBulkAutoPlugins(plugins);
        setBulkAutoThemes(themes);
        setSavedAutoPlugins(plugins);
        setSavedAutoThemes(themes);
      } else {
        setBulkAutoPlugins(false);
        setBulkAutoThemes(false);
        setSavedAutoPlugins(false);
        setSavedAutoThemes(false);
      }
    } catch { /* ignore */ }
    setConfigLoaded(true);
    setHasUnsavedChanges(false);
  }, []);

  // Reload config and check compatibility when selection changes
  useEffect(() => {
    const ids = Array.from(selectedSiteIds);
    loadSelectedConfig(ids);
    if (ids.length > 0) {
      checkIncompatibleSites(ids).then(setSelectedIncompatible);
    } else {
      setSelectedIncompatible([]);
    }
  }, [selectedSiteIds, loadSelectedConfig]);

  const handleSelectionChange = (siteId: string, checked: boolean) => {
    setSelectedSiteIds(prev => {
      const next = new Set(prev);
      if (checked) next.add(siteId);
      else next.delete(siteId);
      return next;
    });
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedSiteIds(new Set(allSiteIds));
    } else {
      setSelectedSiteIds(new Set());
    }
  };

  const handleToggleChange = (field: 'plugins' | 'themes', value: boolean) => {
    if (field === 'plugins') setBulkAutoPlugins(value);
    else setBulkAutoThemes(value);
    
    const newPlugins = field === 'plugins' ? value : bulkAutoPlugins;
    const newThemes = field === 'themes' ? value : bulkAutoThemes;
    setHasUnsavedChanges(newPlugins !== savedAutoPlugins || newThemes !== savedAutoThemes);
  };

  // Check selected sites for plugin version compatibility
  const checkIncompatibleSites = async (targetIds: string[]): Promise<{domain: string; version: string | null}[]> => {
    try {
      const { data: sites } = await supabase
        .from('sites')
        .select('id, domain, plugin_version')
        .in('id', targetIds);
      
      if (!sites) return [];
      
      return sites
        .filter(s => {
          if (!s.plugin_version) return true;
          return compareVersions(s.plugin_version, MIN_PLUGIN_VERSION) < 0;
        })
        .map(s => ({ domain: s.domain, version: s.plugin_version }));
    } catch {
      return [];
    }
  };

  const handleSaveBulkAutoUpdate = async () => {
    const targetIds = Array.from(selectedSiteIds);
    if (targetIds.length === 0) return;

    // Check version compatibility before proceeding
    const incompatible = await checkIncompatibleSites(targetIds);
    if (incompatible.length > 0) {
      setIncompatibleSites(incompatible);
      setShowIncompatibleDialog(true);
      return;
    }

    setBulkLoading(true);

    try {
      const upsertData = targetIds.map(id => ({
        site_id: id,
        auto_update_plugins: bulkAutoPlugins,
        auto_update_themes: bulkAutoThemes,
      }));

      const { error: dbError } = await supabase
        .from('site_auto_update_config')
        .upsert(upsertData, { onConflict: 'site_id' });

      if (dbError) throw dbError;

      const pushResults = await Promise.allSettled(
        targetIds.map(id =>
          supabase.functions.invoke('push-mitigation', {
            body: {
              site_id: id,
              action: 'push_auto_update',
              payload: {
                auto_update_plugins: bulkAutoPlugins,
                auto_update_themes: bulkAutoThemes,
              },
            },
          })
        )
      );

      const failures = pushResults.filter(r => r.status === 'rejected').length;

      // If enabling auto-updates, trigger immediate check+update cycle on all selected sites
      if (bulkAutoPlugins || bulkAutoThemes) {
        await Promise.allSettled(
          targetIds.map(id =>
            supabase.functions.invoke('push-mitigation', {
              body: {
                site_id: id,
                action: 'push_trigger_update',
                payload: { update_all: true, auto_trigger: true },
              },
            })
          )
        );
      }

      setSavedAutoPlugins(bulkAutoPlugins);
      setSavedAutoThemes(bulkAutoThemes);
      setHasUnsavedChanges(false);

      toast({
        title: t('gsys.config_saved'),
        description: `${t('gsys.auto_updates_applied')} ${targetIds.length} ${t('gsys.sites_count')}${bulkAutoPlugins || bulkAutoThemes ? ` ${t('gsys.checking_updating')}` : ''}${failures > 0 ? ` (${failures} ${t('gsys.sync_failures')})` : ''}`,
      });
    } catch (err: any) {
      setBulkAutoPlugins(savedAutoPlugins);
      setBulkAutoThemes(savedAutoThemes);
      setHasUnsavedChanges(false);
      toast({
        title: t('common.error'),
        description: `${err.message || t('common.error')}`,
        variant: 'destructive',
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkUpdateAll = async () => {
    const targetIds = Array.from(selectedSiteIds);
    if (targetIds.length === 0) return;

    // Check version compatibility before proceeding
    const incompatible = await checkIncompatibleSites(targetIds);
    if (incompatible.length > 0) {
      setIncompatibleSites(incompatible);
      
      setShowIncompatibleDialog(true);
      return;
    }

    setBulkUpdatingAll(true);
    try {
      const results = await Promise.allSettled(
        targetIds.map(id =>
          supabase.functions.invoke('push-mitigation', {
            body: { site_id: id, action: 'push_trigger_update', payload: { update_all: true } },
          })
        )
      );
      const failures = results.filter(r => r.status === 'rejected').length;
      toast({
        title: t('gsys.bulk_update_sent'),
        description: `${t('gsys.sent_to')} ${targetIds.length} ${t('gsys.sites_count')}${failures > 0 ? ` (${failures} ${t('gsys.failures')})` : ''}`,
      });
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message, variant: 'destructive' });
    } finally {
      setBulkUpdatingAll(false);
    }
  };

  const handleCheckAll = async () => {
    if (systemInfoRef.current) {
      setCheckingAll(true);
      await systemInfoRef.current.checkAllSitesUpdates();
      setCheckingAll(false);
    }
  };

  const isAllSelected = allSiteIds.length > 0 && selectedSiteIds.size === allSiteIds.length;
  const isSomeSelected = selectedSiteIds.size > 0;

  return (
    <div className="space-y-4">
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="plugins-themes" className="transition-all duration-300">
            <Package className="h-4 w-4 mr-2" />
            {t('gsys.plugins_themes')}
          </TabsTrigger>
          <TabsTrigger value="event-log" className="transition-all duration-300">
            <Info className="h-4 w-4 mr-2" />
            {t('gsys.event_history')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="plugins-themes" className="space-y-4">
          {/* View mode toggle */}
          <div className="inline-flex items-center rounded-md border border-border/60 bg-muted/30 p-0.5 self-start">
            <Button
              type="button"
              variant={viewMode === 'by-domain' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('by-domain')}
              className="h-8 gap-1.5"
            >
              <Globe className="h-3.5 w-3.5" />
              {t('gsys.view_by_domain')}
            </Button>
            <Button
              type="button"
              variant={viewMode === 'by-component' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('by-component')}
              className="h-8 gap-1.5"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {t('gsys.view_by_component')}
            </Button>
          </div>

          {/* Search + (only in by-domain) botón Seleccionar / controles de selección + Check All */}
          <div className="flex items-center gap-3">
            {viewMode === 'by-domain' && (
              selectionMode ? (
                <div className="flex items-center gap-2 pl-1">
                  <Checkbox
                    checked={isAllSelected}
                    onCheckedChange={(checked) => handleSelectAll(!!checked)}
                    aria-label={t('gsys.select_all')}
                  />
                  {isSomeSelected && (
                    <span className="text-xs text-muted-foreground whitespace-nowrap">
                      {selectedSiteIds.size} {t('gsys.sel')}
                    </span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => { setSelectionMode(false); handleSelectAll(false); }}
                    className="h-7 px-2 text-xs"
                  >
                    {t('gsys.deselect')}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectionMode(true)}
                  className="shrink-0 gap-1.5"
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  {t('gsys.select')}
                </Button>
              )
            )}
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={viewMode === 'by-domain' ? t('gsys.search_sites') : t('gsys.search_components')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            {viewMode === 'by-domain' && (
              <Button
                variant="default"
                size="sm"
                onClick={handleCheckAll}
                disabled={checkingAll}
                className="shrink-0"
              >
                {checkingAll ? (
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <AlertTriangle className="h-4 w-4 mr-2" />
                )}
                {checkingAll ? t('gsys.checking') : t('gsys.check_outdated')}
              </Button>
            )}
          </div>

          {viewMode === 'by-domain' ? (
            <SystemInfoSection
              hideHeader
              ref={systemInfoRef}
              searchQuery={searchQuery}
              selectable={selectionMode}
              selectedSiteIds={selectedSiteIds}
              onSelectionChange={handleSelectionChange}
            />
          ) : (
            <SystemAggregatedView searchQuery={searchQuery} />
          )}
        </TabsContent>

        <TabsContent value="event-log">
          <GlobalInfoEventLog />
        </TabsContent>
      </Tabs>
    </div>
  );
}
