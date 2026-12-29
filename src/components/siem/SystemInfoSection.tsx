import { useState, useEffect, forwardRef, useImperativeHandle } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Package, Palette, ArrowsClockwise as RefreshCw, CheckCircle, Clock, Info, CaretDown as ChevronDown, Download, CircleNotch as Loader2, Prohibit as Ban } from "@phosphor-icons/react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { compareVersions } from "@/utils/versionComparison";
import { useLanguage } from '@/contexts/LanguageContext';
import { ComponentIcon } from './ComponentIcon';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { SiemWpShieldIcon, VulnerabilityIcon, WordPressSiteIcon } from '@/components/icons/siemwp-icons';

const MIN_PLUGIN_VERSION = '1.2.2';

const getSiemWpPluginVersion = (plugins: PluginInfo[]): string | null => {
  const siemwp = plugins?.find(p => p.slug === 'siem-wordpress');
  return siemwp?.version || null;
};

const isPluginVersionCompatible = (pluginVersion: string | null): boolean => {
  if (!pluginVersion) return false;
  return compareVersions(pluginVersion, MIN_PLUGIN_VERSION) >= 0;
};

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

interface SiteInfo {
  id: string;
  site_id: string;
  wordpress_version: string;
  php_version: string;
  mysql_version: string;
  plugins: PluginInfo[];
  themes: ThemeInfo[];
  last_scan: string;
  site: {
    name: string;
    domain: string;
    avatar_url: string | null;
  };
}

interface SystemInfoSectionProps {
  hideHeader?: boolean;
  searchQuery?: string;
  selectable?: boolean;
  selectedSiteIds?: Set<string>;
  onSelectionChange?: (siteId: string, checked: boolean) => void;
}

export interface SystemInfoSectionHandle {
  checkAllSitesUpdates: () => Promise<void>;
  checkingAll: boolean;
  getSiteIds: () => string[];
}

export const SystemInfoSection = forwardRef<SystemInfoSectionHandle, SystemInfoSectionProps>(({ hideHeader = false, searchQuery = '', selectable = false, selectedSiteIds, onSelectionChange }, ref) => {
  const [siteInfos, setSiteInfos] = useState<SiteInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingUpdates, setCheckingUpdates] = useState<string | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [expandedSites, setExpandedSites] = useState<Record<string, boolean>>({});
  const [outdatedSlugs, setOutdatedSlugs] = useState<Set<string>>(new Set());
  const [updatingComponents, setUpdatingComponents] = useState<Record<string, boolean>>({});
  const { toast } = useToast();
  const { t, language } = useLanguage();

  const toggleSite = (id: string) => {
    setExpandedSites(prev => ({ ...prev, [id]: !prev[id] }));
  };

  useImperativeHandle(ref, () => ({
    checkAllSitesUpdates,
    checkingAll,
    getSiteIds: () => siteInfos.map(s => s.site_id),
  }));

  useEffect(() => {
    loadSystemInfo();
  }, []);

  const loadSystemInfo = async () => {
    try {
      setLoading(true);

      // Pre-fetch user's own site IDs for explicit filtering
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: userSites } = await supabase
        .from('sites')
        .select('id')
        .eq('user_id', user.id);

      const siteIds = (userSites || []).map(s => s.id);
      if (siteIds.length === 0) {
        setSiteInfos([]);
        return;
      }
      
      const { data: siteInfoData, error } = await supabase
        .from('site_info')
        .select(`
          *,
          sites!site_info_site_id_fkey (
            name,
            domain,
            avatar_url
          )
        `)
        .in('site_id', siteIds)
        .order('last_scan', { ascending: false });

      if (error) throw error;

      const processedData = siteInfoData?.map((info: any) => ({
        ...info,
        site: info.sites
      })) || [];

      setSiteInfos(processedData);
    } catch (error) {
      console.error('Error loading system info:', error);
      toast({
        title: t('common.error'),
        description: t('sis.load_error'),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const incompatibleDescription = (current: string | null) =>
    t('wsi.toast.plugin_incompatible_desc')
      .replace('{min}', MIN_PLUGIN_VERSION)
      .replace('{current}', current || t('wsi.plugin_not_detected'));

  const checkAllUpdates = async (siteInfo: SiteInfo) => {
    const siteId = siteInfo.site_id;

    // Version gate
    const siemwpVersion = getSiemWpPluginVersion(siteInfo.plugins);
    if (!isPluginVersionCompatible(siemwpVersion)) {
      toast({
        title: t('wsi.toast.plugin_incompatible'),
        description: incompatibleDescription(siemwpVersion),
        variant: "destructive",
      });
      return;
    }

    setCheckingUpdates(siteInfo.id);

    try {
      const components = [
        ...(siteInfo.plugins || []).map(p => ({
          slug: p.slug,
          current_version: p.version,
          component_type: 'plugin' as const,
          component_name: p.name,
          site_id: siteId,
        })),
        ...(siteInfo.themes || []).map(t => ({
          slug: t.slug,
          current_version: t.version,
          component_type: 'theme' as const,
          component_name: t.name,
          site_id: siteId,
        })),
      ];

      if (components.length === 0) {
        toast({ title: t('wsi.toast.no_components'), description: t('sis.no_components_desc') });
        return;
      }

      const results = await Promise.allSettled(
        components.map(comp =>
          supabase.functions.invoke('check-component-update', { body: comp })
        )
      );

      const newOutdated = new Set(outdatedSlugs);
      let outdatedCount = 0;
      results.forEach((r, i) => {
        if (r.status === 'fulfilled' && r.value.data?.is_outdated) {
          newOutdated.add(`${siteId}:${components[i].slug}`);
          outdatedCount++;
        }
      });
      setOutdatedSlugs(newOutdated);

      toast({
        title: t('wsi.toast.check_complete'),
        description: outdatedCount > 0
          ? t('wsi.toast.check_complete_outdated').replace('{count}', String(outdatedCount)).replace('{total}', String(components.length))
          : t('wsi.toast.check_complete_all_ok'),
        variant: outdatedCount > 0 ? "destructive" : "default",
      });
    } catch (error) {
      console.error('Error checking updates:', error);
      toast({
        title: t('common.error'),
        description: t('wsi.toast.check_error'),
        variant: "destructive",
      });
    } finally {
      setCheckingUpdates(null);
    }
  };

  const checkAllSitesUpdates = async () => {
    if (siteInfos.length === 0) return;
    setCheckingAll(true);

    try {
      let totalOutdated = 0;
      let totalChecked = 0;
      let skippedSites = 0;
      const newOutdated = new Set(outdatedSlugs);

      for (const siteInfo of siteInfos) {
        // Skip sites with incompatible plugin version
        const pluginVersion = getSiemWpPluginVersion(siteInfo.plugins || []);
        if (!isPluginVersionCompatible(pluginVersion)) {
          skippedSites++;
          continue;
        }

        const components = [
          ...(siteInfo.plugins || []).map(p => ({
            slug: p.slug,
            current_version: p.version,
            component_type: 'plugin' as const,
            component_name: p.name,
            site_id: siteInfo.site_id,
          })),
          ...(siteInfo.themes || []).map(t => ({
            slug: t.slug,
            current_version: t.version,
            component_type: 'theme' as const,
            component_name: t.name,
            site_id: siteInfo.site_id,
          })),
        ];

        if (components.length === 0) continue;
        totalChecked += components.length;

        const results = await Promise.allSettled(
          components.map(comp =>
            supabase.functions.invoke('check-component-update', { body: comp })
          )
        );

        results.forEach((r, i) => {
          if (r.status === 'fulfilled' && r.value.data?.is_outdated) {
            newOutdated.add(`${siteInfo.site_id}:${components[i].slug}`);
            totalOutdated++;
          }
        });
      }

      setOutdatedSlugs(newOutdated);

      const skippedMsg = skippedSites > 0 ? ` ${t('sis.sites_skipped').replace('{count}', String(skippedSites)).replace('{min}', MIN_PLUGIN_VERSION)}` : '';
      toast({
        title: t('sis.check_all_complete'),
        description: totalOutdated > 0
          ? `${t('wsi.toast.check_complete_outdated').replace('{count}', String(totalOutdated)).replace('{total}', String(totalChecked))}${skippedMsg}`
          : `${t('wsi.toast.check_complete_all_ok')}${skippedMsg}`,
        variant: totalOutdated > 0 ? "destructive" : "default",
      });
    } catch (error) {
      console.error('Error checking all updates:', error);
      toast({
        title: t('common.error'),
        description: t('wsi.toast.check_error'),
        variant: "destructive",
      });
    } finally {
      setCheckingAll(false);
    }
  };

  const triggerComponentUpdate = async (siteId: string, slug: string, type: 'plugin' | 'theme', name: string, plugins: PluginInfo[]) => {
    // Version gate
    const siemwpVersion = getSiemWpPluginVersion(plugins);
    if (!isPluginVersionCompatible(siemwpVersion)) {
      toast({
        title: t('wsi.toast.plugin_incompatible'),
        description: incompatibleDescription(siemwpVersion),
        variant: "destructive",
      });
      return;
    }

    const key = `${siteId}:${type}-${slug}`;
    setUpdatingComponents(prev => ({ ...prev, [key]: true }));
    try {
      const { error } = await supabase.functions.invoke('push-mitigation', {
        body: { site_id: siteId, action: 'push_trigger_update', payload: { components: [{ slug, type }] } },
      });
      if (error) throw error;

      // Optimistically remove from outdated set
      setOutdatedSlugs(prev => {
        const next = new Set(prev);
        next.delete(`${siteId}:${slug}`);
        return next;
      });

      toast({ title: t('wsi.toast.update_sent'), description: t('wsi.toast.update_sent_desc').replace('{name}', name) });

      // Refresh site_info after delay
      setTimeout(async () => {
        try {
          await supabase.functions.invoke('on-demand-sync', { body: { site_id: siteId } });
        } catch { /* ignore */ }
        loadSystemInfo();
      }, 3000);
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message || t('wsi.toast.wp_could_not_update').replace('{name}', name), variant: 'destructive' });
    } finally {
      setUpdatingComponents(prev => ({ ...prev, [key]: false }));
    }
  };

  const getStatusBadge = (status: string) => {
    return status === 'active' ? (
      <Badge className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 shadow-sm">
        <CheckCircle className="h-3 w-3 mr-1" />
        {t('gsys.status_active')}
      </Badge>
    ) : (
      <Badge variant="secondary" className="bg-muted/60 text-muted-foreground border border-border/50">
        <Clock className="h-3 w-3 mr-1" />
        {t('gsys.status_inactive')}
      </Badge>
    );
  };

  const formatDate = (dateString: string) => {
    return new Intl.DateTimeFormat(language, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(dateString));
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <LoadingSpinner message={t('common.loading')} />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {!hideHeader && (
        <>
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <WordPressSiteIcon className="h-6 w-6 text-primary" />
                {t('sis.title')}
              </h3>
              <p className="text-sm text-muted-foreground">
                {t('sis.subtitle')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-8 w-8">
                    <Info className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent side="bottom" align="end" className="w-80 text-sm">
                  <p>{t('sis.sync_info')}</p>
                </PopoverContent>
              </Popover>
              <Button variant="outline" size="sm" onClick={loadSystemInfo}>
                <RefreshCw className="h-4 w-4 mr-2" />
                {t('giel.refresh')}
              </Button>
            </div>
          </div>

          {siteInfos.length > 0 && (
            <div className="flex justify-end">
              <Button
                variant="default"
                size="sm"
                onClick={checkAllSitesUpdates}
                disabled={checkingAll}
              >
                {checkingAll ? (
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <VulnerabilityIcon className="h-5 w-5 mr-2" />
                )}
                {checkingAll ? t('wsi.checking') : t('sis.check_all_sites')}
              </Button>
            </div>
          )}
        </>
      )}

      {(() => {
        const filtered = searchQuery
          ? siteInfos.filter(s => {
              const q = searchQuery.toLowerCase();
              return (s.site?.name || '').toLowerCase().includes(q) ||
                     (s.site?.domain || '').toLowerCase().includes(q);
            })
          : siteInfos;

        if (filtered.length === 0) {
          return (
            <Card>
              <CardContent className="p-8 text-center">
                <WordPressSiteIcon className="h-14 w-14 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">
                  {searchQuery ? t('gsys.aggregated_no_results') : t('wsi.no_info')}
                </h3>
                <p className="text-muted-foreground">
                  {searchQuery
                    ? t('sis.no_match').replace('{query}', searchQuery)
                    : t('sis.empty_desc')}
                </p>
              </CardContent>
            </Card>
          );
        }

        return (
        <div className="space-y-3">
          {filtered.map((siteInfo) => (
            <Collapsible
              key={siteInfo.id}
              open={!!expandedSites[siteInfo.id]}
              onOpenChange={() => toggleSite(siteInfo.id)}
            >
              <Card className={cn(
                "overflow-hidden",
                selectable && selectedSiteIds?.has(siteInfo.site_id) && "ring-2 ring-primary/40"
              )}>
                <CollapsibleTrigger asChild>
                  <CardHeader className="bg-muted/30 border-b border-border/50 pb-4 cursor-pointer hover:bg-muted/50 transition-colors">
                    <div className="flex items-center justify-between flex-wrap gap-3">
                      <div className="flex items-center gap-3">
                        {selectable && (
                          <div onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={selectedSiteIds?.has(siteInfo.site_id) || false}
                              onCheckedChange={(checked) => onSelectionChange?.(siteInfo.site_id, !!checked)}
                            />
                          </div>
                        )}
                        {siteInfo.site?.avatar_url ? (
                          <img
                            src={siteInfo.site.avatar_url}
                            alt={siteInfo.site.name}
                            className="h-10 w-10 rounded-lg border border-border/50 object-contain bg-background"
                          />
                        ) : (
                          <div className="h-10 w-10 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center">
                            <WordPressSiteIcon className="h-6 w-6 text-primary" />
                          </div>
                        )}
                        <div>
                          <CardTitle className="text-base flex items-center gap-2">
                            {siteInfo.site?.name || siteInfo.site?.domain}
                            <ChevronDown className={cn(
                              "h-4 w-4 text-muted-foreground transition-transform duration-200",
                              !!expandedSites[siteInfo.id] && "rotate-180"
                            )} />
                          </CardTitle>
                          <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                            <span className="flex items-center gap-1">
                              <WordPressSiteIcon className="h-3 w-3" />
                              WordPress {siteInfo.wordpress_version}
                            </span>
                            {siteInfo.php_version && (
                              <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                PHP {siteInfo.php_version}
                              </span>
                            )}
                            {siteInfo.mysql_version && (
                              <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                {siteInfo.mysql_version}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => checkAllUpdates(siteInfo)}
                          disabled={checkingUpdates === siteInfo.id}
                        >
                          {checkingUpdates === siteInfo.id ? (
                            <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                          ) : (
                            <VulnerabilityIcon className="h-5 w-5 mr-2" />
                          )}
                          {checkingUpdates === siteInfo.id ? t('wsi.checking') : t('wsi.check_updates')}
                        </Button>
                        <Badge variant="outline" className="text-xs">
                          <Clock className="h-3 w-3 mr-1" />
                          {formatDate(siteInfo.last_scan)}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>
                </CollapsibleTrigger>
                
                <CollapsibleContent>
                  <CardContent className="space-y-6 pt-5">
                    {/* Version compatibility warning */}
                    {!isPluginVersionCompatible(getSiemWpPluginVersion(siteInfo.plugins)) && (
                      <div className="flex items-start gap-3 p-3 rounded-lg border border-amber-500/30 bg-amber-500/5">
                        <SiemWpShieldIcon className="h-6 w-6 text-amber-500 shrink-0 mt-0.5" />
                        <div className="text-sm">
                          <p className="font-medium text-amber-600 dark:text-amber-400">{t('wsi.plugin_outdated_title')}</p>
                          <p className="text-muted-foreground mt-0.5">
                            {t('wsi.plugin_outdated_desc_a').replace('{min}', MIN_PLUGIN_VERSION)}{' '}
                            <span className="font-mono">{getSiemWpPluginVersion(siteInfo.plugins) || t('wsi.plugin_not_detected')}</span>.{' '}
                            {t('wsi.plugin_outdated_desc_b')}
                          </p>
                        </div>
                      </div>
                    )}
                    {/* Plugins Section */}
                    <div>
                      <h4 className="font-semibold text-sm mb-3 flex items-center gap-2 text-foreground/80">
                        <div className="h-6 w-6 rounded-md bg-primary/10 flex items-center justify-center">
                          <Package className="h-3.5 w-3.5 text-primary" />
                        </div>
                        {t('gsys.aggregated_plugins')}
                        <Badge variant="secondary" className="ml-1 text-xs font-normal">
                          {siteInfo.plugins?.length || 0}
                        </Badge>
                      </h4>
                      {siteInfo.plugins?.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {siteInfo.plugins.map((plugin) => (
                            <div
                              key={plugin.slug}
                              className={cn(
                                "group relative rounded-lg border-2 p-3 transition-all duration-200",
                                outdatedSlugs.has(`${siteInfo.site_id}:${plugin.slug}`)
                                  ? "border-destructive bg-destructive/5 shadow-sm shadow-destructive/10"
                                  : plugin.status === 'active'
                                    ? "bg-card hover:bg-muted/30 border-border/60 hover:border-primary/30 hover:shadow-sm"
                                    : "bg-muted/20 border-border/40 opacity-75 hover:opacity-100"
                              )}
                            >
                              <div className="flex items-start gap-2.5">
                                <ComponentIcon
                                  slug={plugin.slug}
                                  name={plugin.name}
                                  type="plugin"
                                  size={32}
                                />
                                <div className="min-w-0 flex-1">
                                  <h5 className="font-medium text-sm leading-tight truncate" title={plugin.name}>
                                    {plugin.name}
                                  </h5>
                                  <p className="text-xs text-muted-foreground mt-1 font-mono">
                                    v{plugin.version}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1">
                                  {outdatedSlugs.has(`${siteInfo.site_id}:${plugin.slug}`) && (
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            variant="default"
                                            size="icon"
                                            className="h-6 w-6"
                                            onClick={() => triggerComponentUpdate(siteInfo.site_id, plugin.slug, 'plugin', plugin.name, siteInfo.plugins)}
                                            disabled={!!updatingComponents[`${siteInfo.site_id}:plugin-${plugin.slug}`]}
                                          >
                                            {updatingComponents[`${siteInfo.site_id}:plugin-${plugin.slug}`]
                                              ? <Loader2 className="h-3 w-3 animate-spin" />
                                              : <Download className="h-3 w-3" />}
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>{t('sis.update_plugin')}</TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                  )}
                                  {getStatusBadge(plugin.status)}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground italic">{t('gsys.aggregated_no_plugins')}</p>
                      )}
                    </div>

                    <div className="border-t border-border/40" />

                    {/* Themes Section */}
                    <div>
                      <h4 className="font-semibold text-sm mb-3 flex items-center gap-2 text-foreground/80">
                        <div className="h-6 w-6 rounded-md bg-accent/50 flex items-center justify-center">
                          <Palette className="h-3.5 w-3.5 text-foreground/60" />
                        </div>
                        {t('gsys.aggregated_themes')}
                        <Badge variant="secondary" className="ml-1 text-xs font-normal">
                          {siteInfo.themes?.length || 0}
                        </Badge>
                      </h4>
                      {siteInfo.themes?.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {siteInfo.themes.map((theme) => (
                            <div
                              key={theme.slug}
                              className={cn(
                                "group relative rounded-lg border-2 p-3 transition-all duration-200",
                                outdatedSlugs.has(`${siteInfo.site_id}:${theme.slug}`)
                                  ? "border-destructive bg-destructive/5 shadow-sm shadow-destructive/10"
                                  : theme.status === 'active'
                                    ? "bg-card hover:bg-muted/30 border-border/60 hover:border-primary/30 hover:shadow-sm"
                                    : "bg-muted/20 border-border/40 opacity-75 hover:opacity-100"
                              )}
                            >
                              <div className="flex items-start gap-2.5">
                                <ComponentIcon
                                  slug={theme.slug}
                                  name={theme.name}
                                  type="theme"
                                  version={theme.version}
                                  size={32}
                                />
                                <div className="min-w-0 flex-1">
                                  <h5 className="font-medium text-sm leading-tight truncate" title={theme.name}>
                                    {theme.name}
                                  </h5>
                                  <p className="text-xs text-muted-foreground mt-1 font-mono">
                                    v{theme.version}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1">
                                  {outdatedSlugs.has(`${siteInfo.site_id}:${theme.slug}`) && (
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            variant="default"
                                            size="icon"
                                            className="h-6 w-6"
                                            onClick={() => triggerComponentUpdate(siteInfo.site_id, theme.slug, 'theme', theme.name, siteInfo.plugins)}
                                            disabled={!!updatingComponents[`${siteInfo.site_id}:theme-${theme.slug}`]}
                                          >
                                            {updatingComponents[`${siteInfo.site_id}:theme-${theme.slug}`]
                                              ? <Loader2 className="h-3 w-3 animate-spin" />
                                              : <Download className="h-3 w-3" />}
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>{t('sis.update_theme')}</TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                  )}
                                  {getStatusBadge(theme.status)}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground italic">{t('gsys.aggregated_no_themes')}</p>
                      )}
                    </div>
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          ))}
        </div>
        );
      })()}
    </div>
  );
});
