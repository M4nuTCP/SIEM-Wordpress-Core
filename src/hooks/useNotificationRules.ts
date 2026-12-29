import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/hooks/use-toast';
import i18n from '@/i18n';

export interface NotificationRule {
  id: string;
  organization_id: string;
  name: string;
  enabled: boolean;
  rule_type: 'realtime' | 'digest';
  smtp_account_id: string;
  recipients: string[];
  conditions: {
    severities: string[];
    alert_types: string[];
    site_ids: string[];
  };
  digest_frequency: 'daily' | 'weekly' | null;
  digest_hour: number | null;
  digest_day: number | null;
  last_digest_run: string | null;
  next_digest_run: string | null;
  email_subject: string | null;
  email_body: string | null;
  created_at: string;
  updated_at: string;
}

export type NotificationRuleInsert = Omit<NotificationRule, 'id' | 'created_at' | 'updated_at' | 'last_digest_run' | 'next_digest_run'> & {
  next_digest_run?: string | null;
};

export function useNotificationRules() {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const orgId = profile?.organization_id;

  const { data: rules = [], isLoading, error } = useQuery({
    queryKey: ['notification-rules', orgId],
    queryFn: async () => {
      if (!orgId) return [];
      const { data, error } = await supabase
        .from('notification_rules')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as NotificationRule[];
    },
    enabled: !!orgId,
  });

  const createRule = useMutation({
    mutationFn: async (rule: NotificationRuleInsert) => {
      const { data, error } = await supabase
        .from('notification_rules')
        .insert(rule as any)
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notification-rules'] });
      toast({
        title: i18n.t('notif_rule.rule_created', { ns: 'auth' }),
        description: i18n.t('notif_rule.created_desc', { ns: 'auth' }),
      });
    },
    onError: (err: any) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const updateRule = useMutation({
    mutationFn: async ({ id, ...updates }: Partial<NotificationRule> & { id: string }) => {
      const { error } = await supabase
        .from('notification_rules')
        .update(updates as any)
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notification-rules'] });
    },
  });

  const deleteRule = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('notification_rules')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notification-rules'] });
      toast({ title: i18n.t('notif_rule.rule_deleted', { ns: 'auth' }) });
    },
    onError: (err: any) => {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    },
  });

  const toggleRule = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase
        .from('notification_rules')
        .update({ enabled } as any)
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notification-rules'] });
    },
  });

  return {
    rules,
    isLoading,
    error,
    createRule,
    updateRule,
    deleteRule,
    toggleRule,
    orgId,
  };
}
