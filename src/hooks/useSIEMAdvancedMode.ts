import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export const SIEM_ADVANCED_MODE_QUERY_KEY = (orgId: string | null | undefined) =>
  ['siem_advanced_mode', orgId] as const;

export const useSIEMAdvancedMode = () => {
  const { profile, loading: authLoading } = useAuth();
  const orgId = profile?.organization_id ?? null;

  const query = useQuery({
    queryKey: SIEM_ADVANCED_MODE_QUERY_KEY(orgId),
    enabled: !authLoading && !!orgId,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('organization_settings')
        .select('setting_value')
        .eq('organization_id', orgId!)
        .eq('setting_key', 'siem_advanced_mode')
        .maybeSingle();
      if (error) throw error;
      const val = data?.setting_value as { enabled?: boolean } | undefined;
      return val?.enabled ?? false;
    },
  });

  return {
    advancedMode: query.data ?? false,
    isLoading: query.isLoading,
    orgId,
  };
};
