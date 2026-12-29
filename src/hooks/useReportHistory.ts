import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { ReportHistoryEntry } from '@/types/reports';
import { toast } from 'sonner';
import i18n from '@/i18n';

export function useReportHistory() {
  const [history, setHistory] = useState<ReportHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchHistory = useCallback(async () => {
    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get user's organization_id
      const { data: profile } = await supabase
        .from('profiles')
        .select('organization_id')
        .eq('user_id', user.id)
        .single();

      let userIds: string[] = [user.id];

      if (profile?.organization_id) {
        // Get all members of the organization
        const { data: orgMembers } = await supabase
          .from('profiles')
          .select('user_id')
          .eq('organization_id', profile.organization_id);

        if (orgMembers && orgMembers.length > 0) {
          userIds = orgMembers.map(m => m.user_id);
        }
      }

      const { data, error } = await supabase
        .from('report_history')
        .select('id, name, report_type, file_format, file_size, generated_at, status, error_message, download_url, template_id, automation_id, generation_type, recipients_sent, send_status, period_start, period_end, date_range_start, date_range_end, sites_filter')
        .in('user_id', userIds)
        .order('generated_at', { ascending: false })
        .limit(100);

      if (error) throw error;
      setHistory((data || []) as unknown as ReportHistoryEntry[]);
    } catch (err: any) {
      console.error('Error fetching report history:', err);
      toast.error(i18n.t('report_hook.load_history_error', { ns: 'common' }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchHistory(); }, [fetchHistory]);

  const deleteReport = async (id: string) => {
    // Vía edge function para borrar también el fichero de Storage (el cliente
    // no tiene permiso DELETE en el bucket reports).
    const { data, error } = await supabase.functions.invoke('delete-report', {
      body: { reportId: id },
    });
    if (error || (data && data.error)) {
      // En respuestas non-2xx, data es null: el mensaje real viene en el body
      // de error.context.
      let serverMessage: string | null = (data && data.error) || null;
      if (!serverMessage && (error as any)?.context?.json) {
        try { serverMessage = (await (error as any).context.json())?.error || null; } catch { /* body ilegible */ }
      }
      throw new Error(serverMessage || error?.message || 'Failed to delete report');
    }
    await fetchHistory();
  };

  return { history, loading, deleteReport, refetch: fetchHistory };
}
