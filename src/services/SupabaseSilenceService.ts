import { supabase } from "@/integrations/supabase/client";
import { AlertType, MuteRule } from "@/types";
import { isRecoverableFetchError } from "@/utils/recoverableFetchError";

export interface CreateSilenceRequest {
  alertType?: AlertType;
  siteId?: string;
  path?: string;
  reason: string;
  duration?: '15m' | '1h' | '24h' | 'indefinite';
}

class SupabaseSilenceService {
  
  async list(query?: { search?: string; siteId?: string; alertType?: AlertType }): Promise<{ silences: MuteRule[]; total: number }> {
    let queryBuilder = supabase
      .from('alert_silences')
      .select('*, sites(name, domain)')
      .order('created_at', { ascending: false });

    if (query?.search) {
      queryBuilder = queryBuilder.or(`reason.ilike.%${query.search}%,alert_type.ilike.%${query.search}%`);
    }

    if (query?.siteId) {
      queryBuilder = queryBuilder.eq('site_id', query.siteId);
    }

    if (query?.alertType) {
      queryBuilder = queryBuilder.eq('alert_type', query.alertType);
    }

    const { data, error } = await queryBuilder;
    
    if (error) {
      if (!isRecoverableFetchError(error)) {
        console.error('Error fetching silences:', error);
      }
      throw error;
    }

    const silences: MuteRule[] = (data || []).map(item => ({
      id: item.id,
      alertType: item.alert_type as AlertType,
      siteId: item.site_id,
      path: item.path,
      reason: item.reason,
      expiresAt: item.expires_at,
      createdBy: item.user_id ?? '',
      createdAt: item.created_at
    }));

    return {
      silences,
      total: silences.length
    };
  }

  async create(data: CreateSilenceRequest): Promise<MuteRule> {
    let expiresAt: string | null = null;
    
    if (data.duration && data.duration !== 'indefinite') {
      const now = new Date();
      switch (data.duration) {
        case '15m':
          expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
          break;
        case '1h':
          expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
          break;
        case '24h':
          expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
          break;
      }
    }

    const { data: insertData, error } = await supabase
      .from('alert_silences')
      .insert({
        alert_type: data.alertType,
        site_id: data.siteId,
        path: data.path,
        reason: data.reason,
        expires_at: expiresAt,
        user_id: (await supabase.auth.getUser()).data.user?.id
      })
      .select()
      .single();

    if (error) {
      console.error('Error creating silence:', error);
      throw error;
    }

    return {
      id: insertData.id,
      alertType: insertData.alert_type as AlertType,
      siteId: insertData.site_id,
      path: insertData.path,
      reason: insertData.reason,
      expiresAt: insertData.expires_at,
      createdBy: insertData.user_id ?? '',
      createdAt: insertData.created_at
    };
  }

  async update(id: string, updates: Partial<MuteRule>): Promise<MuteRule> {
    const { data, error } = await supabase
      .from('alert_silences')
      .update({
        alert_type: updates.alertType,
        site_id: updates.siteId,
        path: updates.path,
        reason: updates.reason,
        expires_at: updates.expiresAt
      })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Error updating silence:', error);
      throw error;
    }

    return {
      id: data.id,
      alertType: data.alert_type as AlertType,
      siteId: data.site_id,
      path: data.path,
      reason: data.reason,
      expiresAt: data.expires_at,
      createdBy: data.user_id ?? '',
      createdAt: data.created_at
    };
  }

  async delete(id: string): Promise<void> {
    const { error } = await supabase
      .from('alert_silences')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Error deleting silence:', error);
      throw error;
    }
  }

  async bulkDelete(ids: string[]): Promise<void> {
    const { error } = await supabase
      .from('alert_silences')
      .delete()
      .in('id', ids);

    if (error) {
      console.error('Error bulk deleting silences:', error);
      throw error;
    }
  }

  async cleanupExpired(): Promise<number> {
    const { data } = await supabase.rpc('cleanup_expired_silences');
    return data || 0;
  }

  async getActiveSilences(alertType: AlertType, siteId?: string): Promise<MuteRule[]> {
    let queryBuilder = supabase
      .from('alert_silences')
      .select('*')
      .or('expires_at.is.null,expires_at.gt.now()'); // Active silences

    // Match alert type (global or specific)
    queryBuilder = queryBuilder.or(`alert_type.is.null,alert_type.eq.${alertType}`);
    
    // Match site (global or specific)
    if (siteId) {
      queryBuilder = queryBuilder.or(`site_id.is.null,site_id.eq.${siteId}`);
    } else {
      queryBuilder = queryBuilder.is('site_id', null);
    }

    const { data, error } = await queryBuilder;
    
    if (error) {
      if (!isRecoverableFetchError(error)) {
        console.error('Error fetching active silences:', error);
      }
      return [];
    }

    return (data || []).map(item => ({
      id: item.id,
      alertType: item.alert_type as AlertType,
      siteId: item.site_id,
      path: item.path,
      reason: item.reason,
      expiresAt: item.expires_at,
      createdBy: item.user_id ?? '',
      createdAt: item.created_at
    }));
  }
}

export const supabaseSilenceService = new SupabaseSilenceService();
