import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { compareVersions } from '@/utils/versionComparison';
import { ENV_CONFIG } from '@/config/environment';
import type { SiteWithHeartbeat } from '@/hooks/useSites';
import { useLanguage } from '@/contexts/LanguageContext';

export type PluginVersionNoticeConfig = {
  version: string;
  message: string;
};

export function parsePluginVersionConfig(value?: unknown): PluginVersionNoticeConfig {
  if (!value) return { version: '', message: '' };

  if (typeof value === 'object') {
    return {
      version: typeof (value as { version?: unknown }).version === 'string' ? (value as { version: string }).version : '',
      message: typeof (value as { message?: unknown }).message === 'string' ? (value as { message: string }).message : '',
    };
  }

  if (typeof value !== 'string') return { version: '', message: '' };

  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      return {
        version: typeof parsed.version === 'string' ? parsed.version : '',
        message: typeof parsed.message === 'string' ? parsed.message : '',
      };
    }
  } catch {
    return { version: value, message: '' };
  }

  return { version: '', message: '' };
}

export function usePluginUpdateNotice(sitesWithHeartbeat: SiteWithHeartbeat[]) {
  const { t } = useLanguage();
  const { data } = useQuery({
    queryKey: ['latest-siemwp-plugin-version'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('system_configurations')
        .select('config_value')
        .eq('config_key', 'latest_siemwp_plugin_version')
        .maybeSingle();

      if (error) throw error;
      return parsePluginVersionConfig(data?.config_value);
    },
    staleTime: 60_000,
  });

  const latestPluginVersion = data?.version?.trim() || '';
  // Message of the administrator plus where to get the new ZIP.
  const pluginUpdateMessage = [
    data?.message?.trim(),
    t('sidebar.plugin_update_hint', { url: ENV_CONFIG.PLUGIN.DOWNLOAD_URL }),
  ].filter(Boolean).join(' ');

  const outdatedPluginSites = useMemo(() => {
    if (!latestPluginVersion) return [];

    return sitesWithHeartbeat.filter(site => {
      if (site.is_demo) return false;
      if (!site.plugin_version) return false;
      return compareVersions(site.plugin_version, latestPluginVersion) < 0;
    });
  }, [latestPluginVersion, sitesWithHeartbeat]);

  const outdatedPluginSiteIds = useMemo(
    () => new Set(outdatedPluginSites.map(site => site.id)),
    [outdatedPluginSites]
  );

  return {
    latestPluginVersion,
    pluginUpdateMessage,
    outdatedPluginSites,
    outdatedPluginSiteIds,
    outdatedPluginCount: outdatedPluginSites.length,
  };
}
