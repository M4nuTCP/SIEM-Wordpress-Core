import { supabase } from "@/integrations/supabase/client";

export interface BlockedIP {
  sync_status?: 'unknown' | 'pending' | 'applied';
  id: string;
  ip_address: string;
  site_id: string;
  blocked_by_user_id: string;
  blocked_at: string;
  expires_at: string | null;
  reason: string;
  block_duration: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface BruteForceAlert {
  id: string;
  site_id: string;
  alert_type: string;
  severity: string;
  title: string;
  description: string;
  status: string;
  created_at: string;
  updated_at: string;
  metadata: {
    ip_address: string;
    username: string;
    total_attempts: number;
    recent_attempts: number;
    attack_duration_seconds: number;
    site_domain: string;
    block_url: string;
    site_name: string;
    detection_time: string;
    site_url?: string;
  };
}

export class BruteForceService {
  /**
   * Block an IP address for a specific site
   */
  static async blockIP(
    ipAddress: string,
    siteId: string,
    duration: string,
    reason = 'Brute force attack',
    options?: { confirmCloudflare?: boolean }
  ) {
    const { data, error } = await supabase.functions.invoke('block-ip', {
      body: {
        ip_address: ipAddress,
        site_id: siteId,
        duration,
        reason,
        confirm_cloudflare: options?.confirmCloudflare === true
      }
    });

    if (error) {
      throw new Error(`Failed to block IP: ${error.message}`);
    }

    if (data?.plugin_applied === false) throw new Error('Block saved; WordPress application pending. Retry synchronization.');
    return data;
  }

  /**
   * Unblock an IP address
   */
  static async unblockIP(blockedIpId: string) {
    const { data, error } = await supabase.functions.invoke('unblock-ip', {
      body: {
        blocked_ip_id: blockedIpId
      }
    });

    if (error) {
      throw new Error(`Failed to unblock IP: ${error.message}`);
    }

    return data;
  }

  /**
   * Get blocked IPs for a specific site
   */
  static async getBlockedIPs(siteId: string): Promise<BlockedIP[]> {
    const { data, error } = await supabase
      .from('blocked_ips')
      .select('*')
      .eq('site_id', siteId)
      .eq('is_active', true)
      .order('blocked_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch blocked IPs: ${error.message}`);
    }

    return (data || []).map(item => ({
      ...item,
      ip_address: String(item.ip_address)
    })) as BlockedIP[];
  }

  /**
   * Get all blocked IPs for the current user
   */
  static async getAllBlockedIPs(): Promise<BlockedIP[]> {
    const { data, error } = await supabase
      .from('blocked_ips')
      .select(`
        *,
        sites!inner(
          id,
          domain,
          name,
          user_id
        )
      `)
      .eq('is_active', true)
      .order('blocked_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch blocked IPs: ${error.message}`);
    }

    return (data || []).map(item => ({
      ...item,
      ip_address: String(item.ip_address)
    })) as BlockedIP[];
  }

  /**
   * Get brute force alerts for a specific site
   */
  static async getBruteForceAlerts(siteId: string): Promise<BruteForceAlert[]> {
    const { data, error } = await supabase
      .from('alerts')
      .select('*')
      .eq('site_id', siteId)
      .eq('event_type', 'brute_force_attack')
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      throw new Error(`Failed to fetch brute force alerts: ${error.message}`);
    }

    return (data || []).filter(item => 
      item.details && typeof item.details === 'object' && item.details !== null
    ).map(item => ({
      id: item.event_uuid,
      site_id: item.site_id,
      alert_type: item.event_type,
      severity: item.severity,
      title: item.summary,
      description: item.description,
      status: item.status,
      created_at: item.created_at,
      updated_at: item.created_at,
      metadata: item.details as unknown as BruteForceAlert['metadata']
    })) as BruteForceAlert[];
  }

  /**
   * Get all brute force alerts for the current user
   */
  static async getAllBruteForceAlerts(): Promise<BruteForceAlert[]> {
    const { data, error } = await supabase
      .from('alerts')
      .select(`
        *,
        sites!inner(
          id,
          domain,
          name,
          user_id
        )
      `)
      .eq('event_type', 'brute_force_attack')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      throw new Error(`Failed to fetch brute force alerts: ${error.message}`);
    }

    return (data || []).filter(item => 
      item.details && typeof item.details === 'object' && item.details !== null
    ).map(item => ({
      id: item.event_uuid,
      site_id: item.site_id,
      alert_type: item.event_type,
      severity: item.severity,
      title: item.summary,
      description: item.description,
      status: item.status,
      created_at: item.created_at,
      updated_at: item.created_at,
      metadata: item.details as unknown as BruteForceAlert['metadata']
    })) as BruteForceAlert[];
  }

  /**
   * Resolve a brute force alert
   */
  static async resolveAlert(alertId: string) {
    const { data, error } = await supabase
      .from('alerts')
      .update({
        status: 'resolved'
      })
      .eq('event_uuid', alertId)
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to resolve alert: ${error.message}`);
    }

    return data;
  }

  /**
   * Check if an IP is currently blocked for a site
   */
  static async isIPBlocked(ipAddress: string, siteId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from('blocked_ips')
      .select('id')
      .eq('ip_address', ipAddress)
      .eq('site_id', siteId)
      .eq('is_active', true)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .single();

    if (error && error.code !== 'PGRST116') {
      throw new Error(`Failed to check IP block status: ${error.message}`);
    }

    return !!data;
  }

  /**
   * Clean up expired IP blocks
   */
  static async cleanupExpiredBlocks(): Promise<number> {
    const { data, error } = await supabase.rpc('cleanup_expired_ip_blocks');

    if (error) {
      throw new Error(`Failed to cleanup expired blocks: ${error.message}`);
    }

    return data || 0;
  }
}