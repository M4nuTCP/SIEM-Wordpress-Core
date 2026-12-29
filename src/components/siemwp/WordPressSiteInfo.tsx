import { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import { Package, Palette, HardDrives as Server, ArrowsClockwise as RefreshCw, CheckCircle, WarningCircle as AlertCircle, CircleNotch as Loader2, X, Warning as AlertTriangle, Scroll as ScrollText, Prohibit as Ban, ShieldWarning as ShieldAlert, CheckSquare } from "@phosphor-icons/react";
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { Site } from '@/hooks/useSites';
import { useToast } from '@/hooks/use-toast';
import { InfoEventLog } from '@/components/siem/InfoEventLog';
import { compareVersions } from '@/utils/versionComparison';
import { useLanguage } from '@/contexts/LanguageContext';

const MIN_PLUGIN_VERSION = '1.2.2';

const getSiemWpPluginVersion = (plugins: PluginInfo[]): string | null => {
  const siemwp = plugins?.find(p => p.slug === 'siem-wordpress');
  return siemwp?.version || null;
};

const isPluginVersionCompatible = (plugins: PluginInfo[]): boolean => {
  const version = getSiemWpPluginVersion(plugins);
  if (!version) return false;
  return compareVersions(version, MIN_PLUGIN_VERSION) >= 0;
};

interface SiteInfo {
  id: string;
  site_id: string;
  wordpress_version: string;
  php_version?: string;
  mysql_version?: string;
  plugins: PluginInfo[];
  themes: ThemeInfo[];
  last_scan: string;
  created_at: string;
  updated_at: string;
}

interface PluginInfo {
  slug: string;
  name: string;
  version: string;
  status: 'active' | 'inactive';
}

interface ThemeInfo {
  slug: string;
  name: string;
  version: string;
  status: 'active' | 'inactive';
}

interface Exclusion {
  id: string;
  component_slug: string;
  component_type: string;
}

interface OutdatedInfo {
  latest_version: string;
}

interface WordPressSiteInfoProps {
  site: Site;
}

export function WordPressSiteInfo({ site }: WordPressSiteInfoProps) {
  const [siteInfo, setSiteInfo] = useState<SiteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingComponents, setCheckingComponents] = useState<Record<string, boolean>>({});
  const [outdatedComponents, setOutdatedComponents] = useState<Map<string, OutdatedInfo>>(new Map());
  const [justUpdated, setJustUpdated] = useState<Set<string>>(new Set());
  const [outdatedDismissed, setOutdatedDismissed] = useState(false);
  const [checkingAllUpdates, setCheckingAllUpdates] = useState(false);
  const [activeSection, setActiveSection] = useState<'plugins-themes' | 'event-log'>('plugins-themes');
  const [autoUpdatePlugins, setAutoUpdatePlugins] = useState(false);
  const [autoUpdateThemes, setAutoUpdateThemes] = useState(false);
  const [autoUpdateLoading, setAutoUpdateLoading] = useState<'plugins' | 'themes' | null>(null);
  const [autoUpdateConfigLoaded, setAutoUpdateConfigLoaded] = useState(false);
  const [updatingComponents, setUpdatingComponents] = useState<Record<string, boolean>>({});
  const [updatingAll, setUpdatingAll] = useState(false);
  const [exclusions, setExclusions] = useState<Exclusion[]>([]);
  const [showAutoUpdateConfirm, setShowAutoUpdateConfirm] = useState(false);
  const [pendingAutoUpdateField, setPendingAutoUpdateField] = useState<'plugins' | 'themes' | null>(null);
  const [updateStats, setUpdateStats] = useState<{ pluginsUpdated: number; themesUpdated: number }>({ pluginsUpdated: 0, themesUpdated: 0 });
  const [statsPeriodDays, setStatsPeriodDays] = useState(30);
  // Los recuadros de selección de plugins/temas están ocultos por defecto;
  // se muestran solo al pulsar "Seleccionar".
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedComponents, setSelectedComponents] = useState<Set<string>>(new Set());
  const initialCheckDone = useRef(false);
  const failedAutoUpdates = useRef<Set<string>>(new Set());
  const { toast } = useToast();
  const { t, language } = useLanguage();

  // Prevent re-checking on tab switches within same session
  const silentCheckCache = useRef<number>(0);

  // Load exclusions + update stats
  useEffect(() => {
    if (!site?.id) return;
    const loadExclusions = async () => {
      const { data } = await supabase
        .from('site_update_exclusions')
        .select('id, component_slug, component_type')
        .eq('site_id', site.id);
      setExclusions(data || []);
    };
    const loadUpdateStats = async () => {
      const since = new Date(Date.now() - statsPeriodDays * 24 * 60 * 60 * 1000).toISOString();
      const [pluginsRes, themesRes] = await Promise.all([
        supabase
          .from('alerts')
          .select('*', { count: 'exact', head: true })
          .eq('site_id', site.id)
          .in('event_type', ['plugin_updated', 'plugin_update', 'system.manual_update_plugin', 'system.auto_update_plugin'])
          .gte('created_at', since),
        supabase
          .from('alerts')
          .select('*', { count: 'exact', head: true })
          .eq('site_id', site.id)
          .in('event_type', ['theme_update', 'theme_updated', 'system.manual_update_theme', 'system.auto_update_theme'])
          .gte('created_at', since),
      ]);
      setUpdateStats({
        pluginsUpdated: pluginsRes.count ?? 0,
        themesUpdated: themesRes.count ?? 0,
      });
    };
    loadExclusions();
    loadUpdateStats();
  }, [site.id, statsPeriodDays]);

  // Load auto-update config + realtime sync from WP admin
  useEffect(() => {
    if (!site?.id) return;
    const loadAutoUpdateConfig = async () => {
      try {
        const { data } = await supabase
          .from('site_auto_update_config')
          .select('auto_update_plugins, auto_update_themes')
          .eq('site_id', site.id)
          .maybeSingle();
        if (data) {
          setAutoUpdatePlugins(data.auto_update_plugins);
          setAutoUpdateThemes(data.auto_update_themes);
        }
      } catch { /* ignore */ }
      setAutoUpdateConfigLoaded(true);
    };
    loadAutoUpdateConfig();

    // Subscribe to realtime alerts for auto_update_state_changed from WP admin
    const channel = supabase
      .channel(`auto-update-sync-${site.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'alerts',
          filter: `site_id=eq.${site.id}`,
        },
        (payload: any) => {
          const row = payload.new;
          if (row?.event_type !== 'system.auto_update_state_changed') return;

          const details = row.details || {};
          if (details.changed_by !== 'wordpress_admin') return;

          const newPlugins = !!details.auto_update_plugins;
          const newThemes = !!details.auto_update_themes;

          setAutoUpdatePlugins(newPlugins);
          setAutoUpdateThemes(newThemes);

          // Persist to site_auto_update_config
          supabase
            .from('site_auto_update_config')
            .upsert({
              site_id: site.id,
              auto_update_plugins: newPlugins,
              auto_update_themes: newThemes,
            }, { onConflict: 'site_id' })
            .then(({ error }) => {
              if (error) console.warn('[WordPressSiteInfo] auto-update config upsert failed:', error.message);
            });

          const scopes: string[] = details.active_scopes || [];
          toast({
            title: t('wsi.sync_title'),
            description: scopes.length > 0
              ? t('wsi.sync_activated').replace('{scopes}', `(${scopes.join(', ')})`)
              : t('wsi.sync_deactivated'),
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [site.id]);

  const isExcluded = (slug: string, type: string) =>
    exclusions.some(e => e.component_slug === slug && e.component_type === type);

  const toggleExclusion = async (slug: string, type: string, name: string) => {
    const existing = exclusions.find(e => e.component_slug === slug && e.component_type === type);
    if (existing) {
      const { error } = await supabase
        .from('site_update_exclusions')
        .delete()
        .eq('id', existing.id);
      if (!error) {
        setExclusions(prev => prev.filter(e => e.id !== existing.id));
        toast({ title: t('wsi.toast.exclusion_removed'), description: t('wsi.toast.exclusion_removed_desc').replace('{name}', name) });
      }
    } else {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data, error } = await supabase
        .from('site_update_exclusions')
        .insert({ site_id: site.id, component_slug: slug, component_type: type, created_by: user.id })
        .select('id, component_slug, component_type')
        .single();
      if (!error && data) {
        setExclusions(prev => [...prev, data]);
        toast({ title: t('wsi.toast.component_excluded'), description: t('wsi.toast.component_excluded_desc').replace('{name}', name) });
      }
    }
  };

  const refreshAfterUpdate = async (delayMs = 3000) => {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    try {
      await supabase.functions.invoke('on-demand-sync', { body: { site_id: site.id } });
    } catch { /* ignore sync errors */ }
    await loadSiteInfo();
  };

  const showPluginIncompatibleWarning = () => {
    const version = siteInfo ? getSiemWpPluginVersion(siteInfo.plugins) : null;
    toast({
      title: t('wsi.toast.plugin_incompatible'),
      description: t('wsi.toast.plugin_incompatible_desc').replace('{min}', MIN_PLUGIN_VERSION).replace('{current}', version || t('wsi.toast.unknown_error')),
      variant: "destructive",
    });
  };

  const triggerComponentUpdate = async (slug: string, type: 'plugin' | 'theme', name: string) => {
    if (siteInfo && !isPluginVersionCompatible(siteInfo.plugins)) {
      showPluginIncompatibleWarning();
      return;
    }
    const key = `${type}-${slug}`;
    setUpdatingComponents(prev => ({ ...prev, [key]: true }));
    try {
      const { data, error } = await supabase.functions.invoke('push-mitigation', {
        body: {
          site_id: site.id,
          action: 'push_trigger_update',
          payload: { components: [{ slug, type }] },
        },
      });
      if (error) throw error;

      // Check if WordPress reported failure
      const wpRes = data?.wordpress_response;
      if (wpRes && wpRes.failed_count > 0 && wpRes.updated_count === 0) {
        failedAutoUpdates.current.add(key);
        throw new Error(t('wsi.toast.wp_could_not_update').replace('{name}', name));
      }

      // Mark as just updated and remove from outdated
      setJustUpdated(prev => new Set(prev).add(key));
      setOutdatedComponents(prev => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });

      toast({
        title: t('wsi.toast.update_sent'),
        description: t('wsi.toast.update_sent_desc').replace('{name}', name),
      });

      refreshAfterUpdate();
    } catch (err: any) {
      failedAutoUpdates.current.add(key);
      toast({
        title: t('wsi.toast.update_failed'),
        description: t('wsi.toast.update_failed_desc').replace('{name}', name),
        variant: 'destructive',
      });
    } finally {
      setUpdatingComponents(prev => ({ ...prev, [key]: false }));
    }
  };

  const triggerUpdateAll = async () => {
    if (siteInfo && !isPluginVersionCompatible(siteInfo.plugins)) {
      showPluginIncompatibleWarning();
      return;
    }
    setUpdatingAll(true);
    try {
      const { data, error } = await supabase.functions.invoke('push-mitigation', {
        body: {
          site_id: site.id,
          action: 'push_trigger_update',
          payload: { update_all: true },
        },
      });
      if (error) throw error;
      if (data && !data.success) throw new Error(data.error || t('wsi.toast.plugin_error_unknown'));

      const wpRes = data?.wordpress_response;
      if (wpRes && wpRes.failed_count > 0 && wpRes.updated_count === 0) {
        throw new Error(t('wsi.toast.plugin_bulk_failure'));
      }

      // Mark all non-excluded outdated components as just updated
      setOutdatedComponents(prev => {
        const next = new Map(prev);
        const newJustUpdated = new Set(justUpdated);
        for (const [key] of prev) {
          const [type, ...slugParts] = key.split('-');
          const slug = slugParts.join('-');
          if (!isExcluded(slug, type)) {
            next.delete(key);
            newJustUpdated.add(key);
          }
        }
        setJustUpdated(newJustUpdated);
        return next;
      });

      toast({
        title: t('wsi.toast.bulk_update_sent'),
        description: t('wsi.toast.bulk_update_sent_desc'),
      });

      refreshAfterUpdate(5000);
    } catch (err: any) {
      toast({
        title: t('wsi.toast.bulk_failed'),
        description: t('wsi.toast.bulk_failed_desc'),
        variant: 'destructive',
      });
    } finally {
      setUpdatingAll(false);
    }
  };

  const handleAutoUpdateToggle = (field: 'plugins' | 'themes', value: boolean) => {
    if (siteInfo && !isPluginVersionCompatible(siteInfo.plugins)) {
      showPluginIncompatibleWarning();
      return;
    }
    if (value) {
      setPendingAutoUpdateField(field);
      setShowAutoUpdateConfirm(true);
    } else {
      executeAutoUpdateToggle(field, false);
    }
  };

  const executeAutoUpdateToggle = async (field: 'plugins' | 'themes', value: boolean) => {
    const prev = field === 'plugins' ? autoUpdatePlugins : autoUpdateThemes;
    if (field === 'plugins') setAutoUpdatePlugins(value);
    else setAutoUpdateThemes(value);
    setAutoUpdateLoading(field);

    const newPlugins = field === 'plugins' ? value : autoUpdatePlugins;
    const newThemes = field === 'themes' ? value : autoUpdateThemes;

    try {
      const { error: dbError } = await supabase
        .from('site_auto_update_config')
        .upsert({
          site_id: site.id,
          auto_update_plugins: newPlugins,
          auto_update_themes: newThemes,
        }, { onConflict: 'site_id' });

      if (dbError) throw dbError;

      // Single call — plugin handles immediate updates + exclusions internally
      const { data, error } = await supabase.functions.invoke('push-mitigation', {
        body: {
          site_id: site.id,
          action: 'push_auto_update',
          payload: { auto_update_plugins: newPlugins, auto_update_themes: newThemes },
        },
      });
      if (error) throw error;

      const wpRes = data?.wordpress_response;

      if (value) {
        // Handle immediate_update response from plugin
        const immediateUpdate = wpRes?.immediate_update;
        const updatedCount = immediateUpdate?.updated_count ?? 0;
        const failedCount = immediateUpdate?.failed_count ?? 0;
        // Plugin returns results as array of {slug, type, status, ...}
        const results: Array<{ slug: string; type: string; status: string }> = immediateUpdate?.results || [];
        const updatedSlugs: string[] = results.filter((r: any) => r.status === 'updated').map((r: any) => r.slug);
        const failedSlugs: string[] = results.filter((r: any) => r.status === 'failed').map((r: any) => r.slug);

        // Mark updated components visually
        if (updatedSlugs.length > 0) {
          const targetType = field === 'plugins' ? 'plugin' : 'theme';
          setOutdatedComponents(prevMap => {
            const next = new Map(prevMap);
            const newJustUpdated = new Set(justUpdated);
            for (const slug of updatedSlugs) {
              const key = `${targetType}-${slug}`;
              next.delete(key);
              newJustUpdated.add(key);
            }
            setJustUpdated(newJustUpdated);
            return next;
          });
        }

        let description = field === 'plugins' ? t('wsi.toast.auto_enabled_plugins_desc') : t('wsi.toast.auto_enabled_themes_desc');
        if (updatedCount > 0) {
          description += t('wsi.toast.auto_enabled_extra').replace('{count}', String(updatedCount));
        }
        toast({ title: t('wsi.toast.auto_enabled'), description });

        if (failedCount > 0) {
          toast({
            title: t('wsi.toast.auto_some_failed_title'),
            description: t('wsi.toast.auto_some_failed_desc').replace('{slugs}', failedSlugs.join(', ')),
            variant: 'destructive',
          });
        }

        refreshAfterUpdate(5000);
      } else {
        toast({
          title: t('wsi.toast.auto_disabled'),
          description: field === 'plugins' ? t('wsi.toast.auto_disabled_plugins_desc') : t('wsi.toast.auto_disabled_themes_desc'),
        });
      }
    } catch (err: any) {
      if (field === 'plugins') setAutoUpdatePlugins(prev);
      else setAutoUpdateThemes(prev);
      toast({
        title: t('common.error'),
        description: t('wsi.toast.sync_failed_desc').replace('{error}', err.message || t('wsi.toast.unknown_error')),
        variant: 'destructive',
      });
    } finally {
      setAutoUpdateLoading(null);
    }
  };

  const loadSiteInfo = async () => {
    try {
      const { data: info, error: infoError } = await supabase
        .from('site_info')
        .select('*')
        .eq('site_id', site.id)
        .maybeSingle();

      if (infoError) return;

      setSiteInfo(info ? {
        ...info,
        plugins: info.plugins as unknown as PluginInfo[] || [],
        themes: info.themes as unknown as ThemeInfo[] || []
      } : null);
    } catch (error) {
      toast({ title: t('common.error'), description: t('wsi.toast.load_error_desc'), variant: "destructive" });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Silent check for outdated components — populates outdatedComponents map and auto-updates if enabled
  const checkAllComponentUpdatesSilent = async (info: SiteInfo) => {
    if (!isPluginVersionCompatible(info.plugins)) return;
    
    // Skip if already checked in the last 5 minutes
    const now = Date.now();
    if (silentCheckCache.current && (now - silentCheckCache.current) < 5 * 60 * 1000) return;
    silentCheckCache.current = now;

    const components = [
      ...(info.plugins || []).map(p => ({ slug: p.slug, current_version: p.version, component_type: 'plugin' as const, component_name: p.name, site_id: site.id })),
      ...(info.themes || []).map(t => ({ slug: t.slug, current_version: t.version, component_type: 'theme' as const, component_name: t.name, site_id: site.id })),
    ];
    if (components.length === 0) return;

    const results = await Promise.allSettled(
      components.map(comp => supabase.functions.invoke('check-component-update', { body: comp }))
    );

    const manualOutdated = new Map<string, OutdatedInfo>();
    const autoUpdateTargets: { slug: string; type: 'plugin' | 'theme'; name: string }[] = [];

    results.forEach((result, i) => {
      if (result.status === 'fulfilled' && result.value.data?.is_outdated) {
        const comp = components[i];
        const key = `${comp.component_type}-${comp.slug}`;
        const autoEnabled = comp.component_type === 'plugin' ? autoUpdatePlugins : autoUpdateThemes;
        const excluded = isExcluded(comp.slug, comp.component_type);

        if (autoEnabled && !excluded && !failedAutoUpdates.current.has(key)) {
          autoUpdateTargets.push({ slug: comp.slug, type: comp.component_type, name: comp.component_name });
        } else {
          manualOutdated.set(key, { latest_version: result.value.data.latest_version });
        }
      }
    });

    setOutdatedComponents(manualOutdated);
  };

  const checkComponentUpdate = async (slug: string, currentVersion: string, componentType: 'plugin' | 'theme', componentName: string) => {
    if (siteInfo && !isPluginVersionCompatible(siteInfo.plugins)) {
      showPluginIncompatibleWarning();
      return;
    }
    const componentKey = `${componentType}-${slug}`;
    setCheckingComponents(prev => ({ ...prev, [componentKey]: true }));
    try {
      const { data, error } = await supabase.functions.invoke('check-component-update', {
        body: { slug, current_version: currentVersion, component_type: componentType, site_id: site.id, component_name: componentName }
      });
      if (error) throw error;
      if (data.is_outdated) {
        const autoEnabled = componentType === 'plugin' ? autoUpdatePlugins : autoUpdateThemes;
        const excluded = isExcluded(slug, componentType);

        if (autoEnabled && !excluded) {
          // Auto-update is enabled: trigger update automatically
          toast({
            title: t('wsi.toast.outdated_detected'),
            description: t('wsi.toast.outdated_detected_desc').replace('{name}', componentName).replace('{current}', currentVersion).replace('{latest}', data.latest_version)
          });
          triggerComponentUpdate(slug, componentType, componentName);
        } else {
          setOutdatedComponents(prev => {
            const next = new Map(prev);
            next.set(componentKey, { latest_version: data.latest_version });
            return next;
          });
          setJustUpdated(prev => {
            const next = new Set(prev);
            next.delete(componentKey);
            return next;
          });
          toast({
            title: t('wsi.toast.update_available'),
            description: t('wsi.toast.update_available_desc').replace('{name}', componentName).replace('{current}', currentVersion).replace('{latest}', data.latest_version),
            variant: "destructive"
          });
        }
      } else {
        setOutdatedComponents(prev => {
          const next = new Map(prev);
          next.delete(componentKey);
          return next;
        });
        toast({ title: t('wsi.toast.up_to_date'), description: t('wsi.toast.up_to_date_desc').replace('{name}', componentName).replace('{version}', currentVersion) });
      }
    } catch {
      toast({ title: t('common.error'), description: t('wsi.toast.check_component_error').replace('{name}', componentName), variant: "destructive" });
    } finally {
      setCheckingComponents(prev => ({ ...prev, [componentKey]: false }));
    }
  };

  const checkAllComponentUpdates = async () => {
    if (!siteInfo) return;
    if (!isPluginVersionCompatible(siteInfo.plugins)) {
      showPluginIncompatibleWarning();
      return;
    }
    setCheckingAllUpdates(true);
    try {
      // Refresh site info first to get latest versions after any recent auto-updates
      await loadSiteInfo();
      // Re-read from the DB to get the freshest data
      const { data: freshInfo } = await supabase
        .from('site_info')
        .select('*')
        .eq('site_id', site.id)
        .maybeSingle();
      const info = freshInfo || siteInfo;
      const plugins = (info as any).plugins || [];
      const themes = (info as any).themes || [];
      const components = [
        ...plugins.map((p: any) => ({ slug: p.slug, current_version: p.version, component_type: 'plugin' as const, component_name: p.name, site_id: site.id })),
        ...themes.map((t: any) => ({ slug: t.slug, current_version: t.version, component_type: 'theme' as const, component_name: t.name, site_id: site.id })),
      ];
      if (components.length === 0) { toast({ title: t('wsi.toast.no_components') }); return; }
      const results = await Promise.allSettled(components.map(comp => supabase.functions.invoke('check-component-update', { body: comp })));

      const newOutdated = new Map<string, OutdatedInfo>();
      let outdatedCount = 0;
      results.forEach((result, i) => {
        if (result.status === 'fulfilled' && result.value.data?.is_outdated) {
          const comp = components[i];
          const key = `${comp.component_type}-${comp.slug}`;
          newOutdated.set(key, { latest_version: result.value.data.latest_version });
          outdatedCount++;
        }
      });
      // Separate outdated components into auto-updatable and manual
      const manualOutdated = new Map<string, OutdatedInfo>();
      const autoUpdateTargets: { slug: string; type: 'plugin' | 'theme'; name: string }[] = [];

      for (const [key, info] of newOutdated) {
        const [type, ...slugParts] = key.split('-');
        const slug = slugParts.join('-');
        const autoEnabled = type === 'plugin' ? autoUpdatePlugins : autoUpdateThemes;
        const excluded = isExcluded(slug, type);

        if (autoEnabled && !excluded) {
          const comp = components.find(c => c.component_type === type && c.slug === slug);
          autoUpdateTargets.push({ slug, type: type as 'plugin' | 'theme', name: comp?.component_name || slug });
        } else {
          manualOutdated.set(key, info);
        }
      }

      setOutdatedComponents(manualOutdated);
      setOutdatedDismissed(false);

      toast({
        title: t('wsi.toast.check_complete'),
        description: outdatedCount > 0
          ? t('wsi.toast.check_complete_outdated').replace('{count}', String(outdatedCount)).replace('{total}', String(components.length))
          : t('wsi.toast.check_complete_all_ok'),
        variant: outdatedCount > 0 ? "destructive" : "default",
      });
    } catch {
      toast({ title: t('common.error'), description: t('wsi.toast.check_error'), variant: "destructive" });
    } finally {
      setCheckingAllUpdates(false);
    }
  };

  // Load site info and subscribe to changes
  useEffect(() => {
    if (!site?.id) return;
    loadSiteInfo();
    const channel = supabase
      .channel('site-info-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_info', filter: `site_id=eq.${site.id}` }, () => loadSiteInfo())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [site.id]);

  // WordPress and the plugin detect updates; the SIEM only receives informational
  // events. A manual check is available via the button.

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const { data, error } = await supabase.functions.invoke('on-demand-sync', { body: { site_id: site.id } });
      if (error) throw error;
      if (data?.success) {
        toast({ title: t('wsi.toast.sync_complete') });
        loadSiteInfo();
      } else throw new Error(data?.error || t('wsi.toast.unknown_error'));
    } catch (error: any) {
      toast({ title: t('wsi.toast.sync_error_title'), description: error.message, variant: "destructive" });
    } finally {
      setRefreshing(false);
    }
  };

  const formatDate = (dateString: string) => new Date(dateString).toLocaleDateString(language, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const outdatedCount = outdatedComponents.size;

  if (loading) return <div className="space-y-6"><Skeleton className="h-32 w-full" /><Skeleton className="h-48 w-full" /><Skeleton className="h-64 w-full" /></div>;

  if (!siteInfo) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Server className="h-5 w-5" />{t('wsi.system_wp')}</CardTitle>
          <CardDescription>{t('wsi.system_info')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Alert><AlertDescription>{t('wsi.no_info')}</AlertDescription></Alert>
        </CardContent>
      </Card>
    );
  }

  const allComponentKeys = [
    ...(siteInfo?.plugins || []).map(p => `plugin-${p.slug}`),
    ...(siteInfo?.themes || []).map(th => `theme-${th.slug}`),
  ];
  const isAllComponentsSelected = allComponentKeys.length > 0 && selectedComponents.size === allComponentKeys.length;
  const toggleComponentSelection = (key: string) => {
    setSelectedComponents(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const selectAllComponents = (checked: boolean) => {
    setSelectedComponents(checked ? new Set(allComponentKeys) : new Set());
  };
  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedComponents(new Set());
  };

  const renderComponentCard = (component: PluginInfo | ThemeInfo, type: 'plugin' | 'theme') => {
    const componentKey = `${type}-${component.slug}`;
    const isChecking = checkingComponents[componentKey];
    const isUpdating = updatingComponents[componentKey];
    const excluded = isExcluded(component.slug, type);
    const isOutdated = outdatedComponents.has(componentKey);
    const isJustUpdated = justUpdated.has(componentKey);
    const outdatedInfo = outdatedComponents.get(componentKey);

    return (
      <Card key={component.slug} className={cn(
        isJustUpdated ? 'border-green-200 bg-green-50/30 dark:bg-green-950/10' : isOutdated ? 'border-amber-200 bg-amber-50/30 dark:bg-amber-950/10' : '',
        selectionMode && selectedComponents.has(componentKey) && 'ring-2 ring-primary/40'
      )}>
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-2">
            {selectionMode && (
              <Checkbox
                checked={selectedComponents.has(componentKey)}
                onCheckedChange={() => toggleComponentSelection(componentKey)}
                aria-label={component.name}
                className="shrink-0"
              />
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <h4 className="font-medium truncate">{component.name}</h4>
                <Badge variant={component.status === 'active' ? 'default' : 'secondary'}>{component.status === 'active' ? t('common.active') : t('common.inactive')}</Badge>
                {isJustUpdated && (
                  <Badge variant="outline" className="bg-green-100 text-green-800 border-green-300 dark:bg-green-900/20 dark:text-green-300 dark:border-green-800">
                    <CheckCircle className="h-3 w-3 mr-1" />{t('wsi.badge_updated')}
                  </Badge>
                )}
                {isOutdated && !isJustUpdated && (
                  <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-800">
                    <AlertCircle className="h-3 w-3 mr-1" />{t('wsi.badge_outdated')}
                  </Badge>
                )}
                {excluded && (
                  <Badge variant="outline" className="bg-muted text-muted-foreground border-border">
                    <Ban className="h-3 w-3 mr-1" />{t('wsi.badge_excluded')}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {t('wsi.version_label')} {component.version}
                {isOutdated && outdatedInfo && !isJustUpdated && (
                  <span className="text-amber-600 dark:text-amber-400"> → {outdatedInfo.latest_version}</span>
                )}
              </p>
              <p className="text-xs text-muted-foreground mt-1">{t('wsi.slug_label')} {component.slug}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Check for update */}
              <Button
                variant="outline"
                size="sm"
                onClick={() => checkComponentUpdate(component.slug, component.version, type, component.name)}
                disabled={isChecking || (siteInfo && !isPluginVersionCompatible(siteInfo.plugins))}
              >
                {isChecking ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <CheckCircle className="h-4 w-4 mr-1" />}
                {t('wsi.btn_check')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-6">
      {/* Auto-update confirmation dialog */}
      <AlertDialog open={showAutoUpdateConfirm} onOpenChange={setShowAutoUpdateConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('wsi.confirm_auto_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingAutoUpdateField === 'plugins' ? t('wsi.confirm_auto_desc_plugins') : t('wsi.confirm_auto_desc_themes')}
              <br /><br />
              {t('wsi.confirm_auto_question')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setPendingAutoUpdateField(null);
            }}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (pendingAutoUpdateField) {
                executeAutoUpdateToggle(pendingAutoUpdateField, true);
              }
              setShowAutoUpdateConfirm(false);
              setPendingAutoUpdateField(null);
            }}>
              {t('wsi.confirm_auto_yes')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Tabs value={activeSection} onValueChange={(value) => setActiveSection(value as any)} className="w-full">
        <TabsList className="w-full grid grid-cols-2 relative transition-all duration-300">
          <TabsTrigger value="plugins-themes" className="flex items-center gap-2 transition-all duration-300">
            <Package className="h-4 w-4" />{t('wsi.tab_plugins_themes')}
          </TabsTrigger>
          <TabsTrigger value="event-log" className="flex items-center gap-2 transition-all duration-300">
            <ScrollText className="h-4 w-4" />{t('wsi.tab_event_log')}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {activeSection !== 'event-log' && (
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-semibold">{t('wsi.system_wp')}</h2>
            <p className="text-muted-foreground">{t('wsi.last_updated').replace('{date}', formatDate(siteInfo.updated_at))}</p>
          </div>
          <div className="flex items-center gap-2">
            {selectionMode ? (
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={isAllComponentsSelected}
                  onCheckedChange={(checked) => selectAllComponents(!!checked)}
                  aria-label={t('wsi.select_all')}
                />
                {selectedComponents.size > 0 && (
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    {selectedComponents.size} {t('wsi.sel')}
                  </span>
                )}
                <Button variant="ghost" size="sm" onClick={exitSelection} className="h-8 px-2 text-xs">
                  {t('wsi.deselect')}
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setSelectionMode(true)} className="gap-1.5">
                <CheckSquare className="h-4 w-4" />
                {t('wsi.select')}
              </Button>
            )}
            <Button variant="default" size="sm" onClick={checkAllComponentUpdates} disabled={checkingAllUpdates || (siteInfo && !isPluginVersionCompatible(siteInfo.plugins))}>
              {checkingAllUpdates && <RefreshCw className="h-4 w-4 mr-2 animate-spin" />}
              {checkingAllUpdates ? t('wsi.checking') : t('wsi.check_updates')}
            </Button>
          </div>
        </div>
      )}

      {/* Version compatibility warning */}
      {siteInfo && !isPluginVersionCompatible(siteInfo.plugins) && (
        <div className="flex items-start gap-3 p-4 rounded-lg border border-amber-500/30 bg-amber-500/5">
          <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-medium text-amber-600 dark:text-amber-400">{t('wsi.plugin_outdated_title')}</p>
            <p className="text-muted-foreground mt-0.5">
              {t('wsi.plugin_outdated_desc_a').replace('{min}', MIN_PLUGIN_VERSION)}
              {' '}<span className="font-mono">{getSiemWpPluginVersion(siteInfo.plugins) || t('wsi.plugin_not_detected')}</span>.
              {' '}{t('wsi.plugin_outdated_desc_b')}
            </p>
          </div>
        </div>
      )}

      <div className="space-y-6">
        {activeSection !== 'event-log' ? (
          <>
            {/* System Overview */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Card><CardContent className="p-4"><div className="flex items-center justify-between"><div><p className="text-sm text-muted-foreground">WordPress</p><p className="text-lg font-semibold">{siteInfo.wordpress_version}</p></div><Server className="h-8 w-8 text-blue-500" /></div></CardContent></Card>
              <Card><CardContent className="p-4"><div className="flex items-center justify-between"><div><p className="text-sm text-muted-foreground">PHP</p><p className="text-lg font-semibold">{siteInfo.php_version || 'N/A'}</p></div><Package className="h-8 w-8 text-green-500" /></div></CardContent></Card>
              <Card><CardContent className="p-4"><div className="flex items-center justify-between"><div><p className="text-sm text-muted-foreground">MySQL</p><p className="text-lg font-semibold">{siteInfo.mysql_version || 'N/A'}</p></div><Server className="h-8 w-8 text-orange-500" /></div></CardContent></Card>
            </div>

            {/* Update Stats Strip */}
            <div className="flex items-center gap-3 px-3 py-2 rounded-md bg-muted/30 border border-border/50">
              <div className="flex items-center gap-4 flex-1">
                <div className="flex items-center gap-2">
                  <Package className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">{t('wsi.plugins_updated')}</span>
                  <span className="text-sm font-semibold">{updateStats.pluginsUpdated}</span>
                </div>
                <div className="w-px h-4 bg-border" />
                <div className="flex items-center gap-2">
                  <Palette className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">{t('wsi.themes_updated')}</span>
                  <span className="text-sm font-semibold">{updateStats.themesUpdated}</span>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {[7, 14, 30, 90].map(d => (
                  <button
                    key={d}
                    onClick={() => setStatsPeriodDays(d)}
                    className={`px-2 py-0.5 text-xs rounded transition-colors ${statsPeriodDays === d ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>

            {/* Outdated info (no update actions) */}
            {outdatedCount > 0 && !outdatedDismissed && (
              <Alert className="border-amber-200 bg-amber-50/50 dark:bg-amber-950/20">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <AlertDescription className="flex items-center justify-between">
                  <span>{(outdatedCount === 1 ? t('wsi.outdated_singular') : t('wsi.outdated_plural')).replace('{count}', String(outdatedCount))}</span>
                  <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setOutdatedDismissed(true)}>
                    <X className="h-4 w-4" />
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            <Tabs defaultValue="plugins" className="w-full">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="plugins" className="flex items-center gap-2">
                  <Package className="h-4 w-4" />{t('wsi.subtab_plugins').replace('{count}', String(siteInfo.plugins.length))}
                </TabsTrigger>
                <TabsTrigger value="themes" className="flex items-center gap-2">
                  <Palette className="h-4 w-4" />{t('wsi.subtab_themes').replace('{count}', String(siteInfo.themes.length))}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="plugins" className="space-y-4 mt-4">
                {siteInfo.plugins.map(plugin => renderComponentCard(plugin, 'plugin'))}
              </TabsContent>

              <TabsContent value="themes" className="space-y-4 mt-4">
                {siteInfo.themes.map(theme => renderComponentCard(theme, 'theme'))}
              </TabsContent>
            </Tabs>
          </>
        ) : (
          <InfoEventLog siteId={site.id} />
        )}
      </div>
    </div>
  );
}
