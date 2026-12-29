import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { ReportAutomation } from '@/types/reports';
import { toast } from 'sonner';
import { isRecoverableFetchError } from '@/utils/recoverableFetchError';
import { getDefaultTimezone } from '@/utils/timezone';
import { calculateNextRun } from '@/utils/reportSchedule';
import i18n from '@/i18n';

export function useReportAutomations() {
  const [automations, setAutomations] = useState<ReportAutomation[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAutomations = useCallback(async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('report_automations')
        .select('*, report_templates(*)')
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Último estado real por automatización desde report_delivery_log,
      // que es donde escribe el scheduler.
      const automationIds = (data || []).map((a: any) => a.id);
      const lastDeliveryMap: Record<string, { send_status: string | null }> = {};

      if (automationIds.length > 0) {
        const { data: deliveryData } = await supabase
          .from('report_delivery_log' as any)
          .select('automation_id, send_status, created_at')
          .in('automation_id', automationIds)
          .order('created_at', { ascending: false });

        if (deliveryData) {
          for (const d of deliveryData as any[]) {
            if (d.automation_id && !lastDeliveryMap[d.automation_id]) {
              lastDeliveryMap[d.automation_id] = { send_status: d.send_status };
            }
          }
        }
      }

      const mapped = (data || []).map((a: any) => ({
        ...a,
        template: a.report_templates || undefined,
        last_send_status: lastDeliveryMap[a.id]?.send_status || null,
        last_report_status: null,
      }));
      setAutomations(mapped as unknown as ReportAutomation[]);
    } catch (err: any) {
      if (!isRecoverableFetchError(err)) {
        console.error('Error fetching automations:', err);
        toast.error(i18n.t('report_hook.load_automations_error', { ns: 'common' }));
      }
      setAutomations([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAutomations(); }, [fetchAutomations]);

  const createAutomation = async (automation: Partial<ReportAutomation>) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error(i18n.t('auth_err.not_signed_in', { ns: 'auth' }));

    const { data: profile } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', user.id)
      .single();

    const nextRun = calculateNextRun(
      automation.frequency || 'monthly',
      automation.day_of_execution ?? 1,
      automation.hour_of_execution ?? 9,
      0,
      automation.timezone || getDefaultTimezone()
    );

    const { data, error } = await supabase
      .from('report_automations')
      .insert({
        user_id: user.id,
        organization_id: profile?.organization_id,
        template_id: automation.template_id,
        name: automation.name || i18n.t('auto.new_title', { ns: 'reports' }),
        site_ids: automation.site_ids || [],
        frequency: automation.frequency || 'monthly',
        day_of_execution: automation.day_of_execution ?? 1,
        hour_of_execution: automation.hour_of_execution ?? 9,
        minute_of_execution: 0,
        timezone: automation.timezone || getDefaultTimezone(),
        period_type: automation.period_type || 'previous_month',
        report_format: automation.report_format || 'pdf',
        report_filename: automation.report_filename || i18n.t('auto.default_filename', { ns: 'reports' }),
        email_enabled: automation.email_enabled ?? true,
        recipients: automation.recipients || [],
        email_subject: automation.email_subject || null,
        email_body: automation.email_body || null,
        smtp_account_id: automation.smtp_account_id || null,
        enabled: true,
        next_run: nextRun,
      } as any)
      .select()
      .single();

    if (error) throw error;
    await fetchAutomations();
    return data;
  };

  const updateAutomation = async (id: string, updates: Partial<ReportAutomation>) => {
    const updateData: any = { ...updates };
    // Remove non-DB fields
    delete updateData.id;
    delete updateData.user_id;
    delete updateData.organization_id;
    delete updateData.created_at;
    delete updateData.updated_at;
    delete updateData.template;
    delete updateData.report_templates;
    delete updateData.last_send_status;
    delete updateData.last_report_status;

    if (updates.frequency !== undefined || updates.day_of_execution !== undefined || updates.hour_of_execution !== undefined || updates.timezone !== undefined) {
      // El recálculo parte de los valores efectivos de la automatización: un
      // update parcial no debe cambiar la frecuencia.
      const current = automations.find(a => a.id === id);
      updateData.next_run = calculateNextRun(
        updates.frequency ?? current?.frequency ?? 'monthly',
        updates.day_of_execution ?? current?.day_of_execution ?? 1,
        updates.hour_of_execution ?? current?.hour_of_execution ?? 9,
        0,
        updates.timezone ?? current?.timezone ?? getDefaultTimezone()
      );
    }
    updateData.minute_of_execution = 0;

    const { error } = await supabase
      .from('report_automations')
      .update(updateData)
      .eq('id', id);

    if (error) throw error;
    await fetchAutomations();
  };

  const deleteAutomation = async (id: string) => {
    const { error } = await supabase
      .from('report_automations')
      .delete()
      .eq('id', id);

    if (error) throw error;
    await fetchAutomations();
  };

  const toggleAutomation = async (id: string, enabled: boolean) => {
    await updateAutomation(id, { enabled } as any);
  };

  const createBulkAutomations = async (
    sharedConfig: {
      template_id: string;
      frequency: string;
      day_of_execution: number;
      hour_of_execution: number;
      minute_of_execution: number;
      timezone: string;
      period_type: string;
      report_format: string;
      report_filename: string;
      email_enabled: boolean;
      email_subject: string;
      email_body: string;
      smtp_account_id: string;
    },
    items: { site_id: string; domain: string; recipients: string[] }[]
  ) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error(i18n.t('auth_err.not_signed_in', { ns: 'auth' }));

    const { data: profile } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', user.id)
      .single();

    const nextRun = calculateNextRun(
      sharedConfig.frequency,
      sharedConfig.day_of_execution,
      sharedConfig.hour_of_execution,
      0,
      sharedConfig.timezone || getDefaultTimezone()
    );

    const rows = items.map(item => ({
      user_id: user.id,
      organization_id: profile?.organization_id,
      template_id: sharedConfig.template_id,
      name: i18n.t('report_hook.automation_name', { ns: 'common', domain: item.domain.replace(/^https?:\/\//i, '').replace(/\/+$/, '') }),
      site_ids: [item.site_id],
      frequency: sharedConfig.frequency,
      day_of_execution: sharedConfig.day_of_execution,
      hour_of_execution: sharedConfig.hour_of_execution,
      minute_of_execution: 0,
      timezone: sharedConfig.timezone,
      period_type: sharedConfig.period_type,
      report_format: sharedConfig.report_format,
      report_filename: sharedConfig.report_filename,
      email_enabled: sharedConfig.email_enabled,
      email_subject: sharedConfig.email_subject,
      email_body: sharedConfig.email_body,
      smtp_account_id: sharedConfig.smtp_account_id || null,
      recipients: item.recipients,
      enabled: true,
      next_run: nextRun,
    }));

    const { error } = await supabase
      .from('report_automations')
      .insert(rows as any);

    if (error) throw error;
    await fetchAutomations();
  };

  const triggerManualRun = async (id: string) => {
    const { data, error } = await supabase.functions.invoke('schedule-reports-manual', {
      body: { automation_id: id },
    });
    if (error) throw error;
    // Check if the edge function returned a failure in results
    if (data?.results?.length > 0) {
      const result = data.results[0];
      if (result.status === 'failed') {
        throw new Error(result.error || i18n.t('rg.generate_error', { ns: 'reports' }));
      }
    }
    await fetchAutomations();
  };

  return { automations, loading, createAutomation, updateAutomation, deleteAutomation, toggleAutomation, createBulkAutomations, triggerManualRun, refetch: fetchAutomations };
}
