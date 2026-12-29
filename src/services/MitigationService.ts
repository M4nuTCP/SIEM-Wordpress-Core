import { withCountingWindow, parseBlockDuration } from '@/utils/blockDuration';
import { supabase } from "@/integrations/supabase/client";
import { normalizeIPAddress } from "@/utils/ipAddress";
import { normalizeIPTarget } from "@/utils/ipTarget";
import { isAutomaticBlockReason } from "@/utils/blockReason";
import { 
  MitigationConfig, 
  WhitelistedIP,
  BlockedIPExtended,
  AlertTypeMitigation,
  MitigationPolicy,
  SiemWpBlacklistSettings,
  PluginBlockedIP,
  PluginSyncData,
  IpTrustSetting,
  IpTrustState,
  LastRulesPush
} from "@/types/mitigation";

export class MitigationService {
  private static STORAGE_KEY = 'mitigation_configs';
  private static WHITELIST_KEY = 'ip_whitelist';
  private static POLICY_KEY = 'mitigation_policy';
  private static BLACKLIST_SETTINGS_KEY = 'siemwp_blacklist_settings';

  /**
   * Get current mitigation policy
   */
  static getCurrentPolicy(): MitigationPolicy {
    const stored = localStorage.getItem(this.POLICY_KEY);
    return (stored as MitigationPolicy) || 'recommended';
  }

  /**
   * Set mitigation policy
   */
  static setPolicy(policy: MitigationPolicy): void {
    localStorage.setItem(this.POLICY_KEY, policy);
  }

  /**
   * Get mitigation configurations
   */
  static getMitigationConfigs(): MitigationConfig[] {
    const stored = localStorage.getItem(this.STORAGE_KEY);
    if (stored) {
      try {
        return JSON.parse(stored);
      } catch (e) {
        console.error('Failed to parse mitigation configs:', e);
      }
    }
    return this.getDefaultConfigs();
  }

  /**
   * Save mitigation configurations
   */
  static saveMitigationConfigs(configs: MitigationConfig[]): void {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(configs));
  }

  /**
   * Get default configurations (all disabled by default)
   */
  static getDefaultConfigs(): MitigationConfig[] {
    return [
      { alertType: 'brute_force', enabled: false, threshold: 5, duration: '1h', minSeverity: 'medium' },
      { alertType: 'brute_force_breach', enabled: false, threshold: 1, duration: '24h', minSeverity: 'critical' },
      { alertType: 'php_file_uploaded', enabled: false, threshold: 1, duration: '7days', minSeverity: 'critical' },
      { alertType: 'suspicious_query', enabled: false, threshold: 3, duration: '6h', minSeverity: 'high' },
      { alertType: 'scanner_detected', enabled: false, threshold: 1, duration: '24h', minSeverity: 'medium' },
      { alertType: 'manage-user', enabled: false, threshold: 1, duration: '1h', minSeverity: 'medium' },
      { alertType: 'file_editor_used', enabled: false, threshold: 2, duration: '1h', minSeverity: 'medium' }
    ];
  }

  /**
   * Get all blocked IPs with extended information
   */
  static async getBlockedIPs(): Promise<BlockedIPExtended[]> {
    const { data, error } = await supabase
      .from('blocked_ips')
      .select(`
        *,
        sites!inner(
          id,
          name,
          domain
        )
      `)
      .eq('is_active', true)
      .order('blocked_at', { ascending: false });

    if (error) {
      console.error('Error fetching blocked IPs:', error);
      return [];
    }

    const blockedRows = data || [];
    if (blockedRows.length === 0) return [];

    // Cross-check auto-blocked events reported by plugin in alerts.details.action
    const { data: autoBlockedAlerts } = await supabase
      .from('alerts')
      .select('site_id, details')
      .eq('event_type', 'system_notification')
      .eq('details->>action', 'auto_blocked')
      .limit(1000);

    const autoBlockedSet = new Set(
      (autoBlockedAlerts || [])
        .map((alert: any) => {
          const blockedIp = alert?.details?.blocked_ip;
          if (!blockedIp || !alert?.site_id) return null;
          return `${alert.site_id}:${String(blockedIp)}`;
        })
        .filter(Boolean)
    );

    return blockedRows.map(item => {
      const key = `${item.site_id}:${String(item.ip_address)}`;
      const isAutoBlockedByAlert = autoBlockedSet.has(key);

      return {
        id: item.id,
        ip_address: String(item.ip_address),
        site_id: item.site_id,
        site_name: item.sites?.name,
        site_domain: item.sites?.domain,
        reason: item.reason,
        block_duration: item.block_duration,
        blocked_at: item.blocked_at,
        expires_at: item.expires_at,
        sync_status: item.sync_status as BlockedIPExtended['sync_status'],
        is_active: item.is_active,
        blocked_automatically: isAutoBlockedByAlert || isAutomaticBlockReason(item.reason),
        alert_type: item.alert_id
      };
    });
  }

  /**
   * Block an IP address manually - supports multiple sites
   */
  static async blockIPManually(
    ipAddress: string,
    siteIds: string | string[],
    duration: string,
    reason: string,
    options?: { confirmCloudflare?: boolean }
  ): Promise<{ success: number; failed: number; errors: string[] }> {
    const sites = Array.isArray(siteIds) ? siteIds : [siteIds];
    const results = await Promise.allSettled(
      sites.map(siteId =>
        supabase.functions.invoke('block-ip', {
          body: {
            ip_address: ipAddress,
            site_id: siteId,
            duration,
            reason,
            // block-ip answers 409 cloudflare_edge_ip without it.
            confirm_cloudflare: options?.confirmCloudflare === true
          }
        })
      )
    );

    let success = 0;
    let failed = 0;
    const errors: string[] = [];

    results.forEach((result, index) => {
      if (result.status === 'fulfilled' && result.value.data?.success && result.value.data?.plugin_applied !== false) {
        success++;
      } else {
        failed++;
        const errorMsg = result.status === 'rejected' 
          ? result.reason?.message 
          : result.value.data?.plugin_applied === false ? 'Block saved; WordPress application pending. Retry synchronization.' : result.value.error?.message || 'Unknown error';
        errors.push(`Site ${sites[index]}: ${errorMsg}`);
      }
    });

    if (failed > 0 && success === 0) {
      throw new Error(`Failed to block IP on all sites: ${errors.join(', ')}`);
    }

    return { success, failed, errors };
  }

  /**
   * Unblock an IP manually - supports both SIEM (by UUID) and Plugin (by site_id + ip_address)
   */
  static async unblockIP(blockedIpId: string, options?: { source?: 'siem' | 'plugin'; siteId?: string; ipAddress?: string }): Promise<void> {
    const body = options?.source === 'plugin' && options.siteId && options.ipAddress
      ? { site_id: options.siteId, ip_address: options.ipAddress, source: 'plugin' }
      : { blocked_ip_id: blockedIpId };

    const { data, error } = await supabase.functions.invoke('unblock-ip', { body });

    if (error) {
      throw new Error(`Failed to unblock IP: ${error.message}`);
    }

    // Check for error in response body (edge function may return 200 with error)
    if (data && data.error) {
      throw new Error(data.error);
    }
  }

  /**
   * Una IP que entra en lista blanca no debe seguir bloqueada: quita sus
   * bloqueos exactos en esos sitios (panel y WordPress, vía unblock-ip).
   * Los rangos CIDR que la contienen se dejan, porque desbloquearlos soltaría
   * también al resto de IPs del rango.
   */
  static async unblockWhitelistedIP(ip: string, siteIds: string[]): Promise<{ unblocked: number; failed: number }> {
    const target = normalizeIPAddress(ip);
    if (!target || siteIds.length === 0) return { unblocked: 0, failed: 0 };

    const [blocked, plugin] = await Promise.all([
      supabase.from('blocked_ips').select('site_id, ip_address').in('site_id', siteIds).eq('is_active', true),
      supabase.from('site_configurations').select('site_id, config_value').in('site_id', siteIds).eq('config_key', 'plugin_blocked_ips'),
    ]);
    if (blocked.error) throw blocked.error;
    if (plugin.error) throw plugin.error;

    const affected = new Set<string>();
    for (const row of blocked.data || []) {
      if (normalizeIPTarget(row.ip_address) === target) affected.add(row.site_id);
    }
    for (const row of plugin.data || []) {
      const entries = Array.isArray(row.config_value) ? row.config_value as unknown as PluginBlockedIP[] : [];
      if (entries.some(entry => normalizeIPTarget(entry?.ip) === target)) affected.add(row.site_id);
    }

    const results = await Promise.allSettled([...affected].map(siteId =>
      this.unblockIP('', { source: 'plugin', siteId, ipAddress: target })
    ));
    const failed = results.filter(r => r.status === 'rejected').length;
    return { unblocked: results.length - failed, failed };
  }

  /**
   * Get whitelist
   */
  static getWhitelist(): WhitelistedIP[] {
    const stored = localStorage.getItem(this.WHITELIST_KEY);
    if (stored) {
      try {
        return JSON.parse(stored);
      } catch (e) {
        console.error('Failed to parse whitelist:', e);
      }
    }
    return [];
  }

  /**
   * Add IP to whitelist
   */
  static addToWhitelist(ip: string, description: string): WhitelistedIP {
    const whitelist = this.getWhitelist();
    const newEntry: WhitelistedIP = {
      id: crypto.randomUUID(),
      ip_address: ip,
      description,
      created_at: new Date().toISOString()
    };
    whitelist.push(newEntry);
    localStorage.setItem(this.WHITELIST_KEY, JSON.stringify(whitelist));
    return newEntry;
  }

  /**
   * Remove IP from whitelist
   */
  static removeFromWhitelist(id: string): void {
    const whitelist = this.getWhitelist().filter(item => item.id !== id);
    localStorage.setItem(this.WHITELIST_KEY, JSON.stringify(whitelist));
  }

  /**
   * Get SIEM WordPress Blacklist settings
   */
  static getBlacklistSettings(): SiemWpBlacklistSettings {
    const settings = localStorage.getItem(this.BLACKLIST_SETTINGS_KEY);
    if (!settings) {
      return {
        enabled: false,
        lastSync: null,
        totalIPs: 0
      };
    }
    return JSON.parse(settings);
  }

  /**
   * Initialize default configuration for a site
   */
  static async initializeSiteConfiguration(siteId: string): Promise<void> {
    const defaultConfigs = this.getDefaultConfigs();
    const defaultBlacklistSettings: SiemWpBlacklistSettings = {
      enabled: false,
      lastSync: null,
      totalIPs: 0
    };

    // Comprobar si ya existe ip_whitelist (ej: creada durante pairing)
    const { data: existingWhitelist } = await supabase
      .from('site_configurations')
      .select('config_key')
      .eq('site_id', siteId)
      .eq('config_key', 'ip_whitelist')
      .maybeSingle();

    const configurationsToInsert = [
      {
        site_id: siteId,
        config_key: 'mitigation_rules',
        config_value: defaultConfigs
      },
      // Solo crear ip_whitelist si NO existe (para no borrar IPs del pairing)
      ...(existingWhitelist ? [] : [{
        site_id: siteId,
        config_key: 'ip_whitelist',
        config_value: [] as any
      }]),
      {
        site_id: siteId,
        config_key: 'siemwp_blacklist_settings',
        config_value: defaultBlacklistSettings
      }
    ];

    const { error } = await supabase
      .from('site_configurations')
      .upsert(configurationsToInsert.map(c => ({
        ...c,
        config_value: c.config_value as any
      })), {
        onConflict: 'site_id,config_key'
      });

    if (error) {
      console.error('[MitigationService] Error initializing site configuration:', error);
      throw error;
    }
  }

  /**
   * Get mitigation configuration for a specific site
   */
  static async getMitigationConfigForSite(siteId: string): Promise<{
    mitigationRules: MitigationConfig[];
    whitelist: WhitelistedIP[];
    blacklistSettings: SiemWpBlacklistSettings;
    pluginData: PluginSyncData;
  }> {
    try {
      const { data: configs, error: configError } = await supabase
        .from('site_configurations')
        .select('config_key, config_value')
        .eq('site_id', siteId)
        .in('config_key', [
          'mitigation_rules', 'ip_whitelist', 'siemwp_blacklist_settings',
          'plugin_blocked_ips', 'plugin_whitelist_ips', 'plugin_last_sync'
        ]);

      if (configError) throw configError;

      const configMap = configs?.reduce((acc, config) => {
        acc[config.config_key] = config.config_value;
        return acc;
      }, {} as Record<string, any>) || {};

      // Convert whitelist from string array to WhitelistedIP[]
      const whitelistIPs = configMap['ip_whitelist'] || [];
      const whitelist: WhitelistedIP[] = Array.isArray(whitelistIPs)
        ? whitelistIPs.map((ip: string) => ({
            id: crypto.randomUUID(),
            ip_address: ip,
            description: 'Added during pairing',
            created_at: new Date().toISOString(),
            created_by: 'plugin-pairing'
          }))
        : [];

      // Parse plugin sync data
      const pluginData: PluginSyncData = {
        blocked_ips: Array.isArray(configMap['plugin_blocked_ips']) ? configMap['plugin_blocked_ips'] : [],
        whitelist_ips: Array.isArray(configMap['plugin_whitelist_ips']) ? configMap['plugin_whitelist_ips'] : [],
        last_sync: configMap['plugin_last_sync']?.timestamp || null
      };

      return {
        mitigationRules: configMap['mitigation_rules'] || [],
        whitelist,
        blacklistSettings: configMap['siemwp_blacklist_settings'] || { enabled: false },
        pluginData
      };
    } catch (error) {
      console.error('Error getting mitigation config for site:', error);
      return {
        mitigationRules: this.getMitigationConfigs(),
        whitelist: this.getWhitelist(),
        blacklistSettings: this.getBlacklistSettings(),
        pluginData: { blocked_ips: [], whitelist_ips: [], last_sync: null }
      };
    }
  }

  /**
   * Get plugin blocked IPs for a specific site
   */
  static async getPluginBlockedIPs(siteId: string): Promise<PluginBlockedIP[]> {
    try {
      const { data, error } = await supabase
        .from('site_configurations')
        .select('config_value')
        .eq('site_id', siteId)
        .eq('config_key', 'plugin_blocked_ips')
        .maybeSingle();

      if (error) throw error;
      return Array.isArray(data?.config_value) ? (data.config_value as unknown as PluginBlockedIP[]) : [];
    } catch (error) {
      console.error('Error fetching plugin blocked IPs:', error);
      return [];
    }
  }

  /**
   * Lista blanca del panel (ip_whitelist) para un sitio. A diferencia de
   * getMitigationConfigForSite, lanza si la lectura falla: quien vaya a
   * guardar encima no debe partir de una lista de respaldo.
   */
  static async getSiteWhitelistIPs(siteId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('site_configurations')
      .select('config_value')
      .eq('site_id', siteId)
      .eq('config_key', 'ip_whitelist')
      .maybeSingle();
    if (error) throw error;
    return Array.isArray(data?.config_value)
      ? (data.config_value as unknown[]).map(ip => normalizeIPAddress(String(ip)) || String(ip))
      : [];
  }

  /**
   * Get plugin whitelist IPs for a specific site
   */
  static async getPluginWhitelistIPs(siteId: string): Promise<string[]> {
    try {
      const { data, error } = await supabase
        .from('site_configurations')
        .select('config_value')
        .eq('site_id', siteId)
        .eq('config_key', 'plugin_whitelist_ips')
        .maybeSingle();

      if (error) throw error;
      return Array.isArray(data?.config_value) ? (data.config_value as unknown as string[]) : [];
    } catch (error) {
      console.error('Error fetching plugin whitelist IPs:', error);
      return [];
    }
  }

  /**
   * Save mitigation configuration for a specific site
   */
  static async saveMitigationConfigForSite(
    siteId: string, 
    configs: MitigationConfig[]
  ): Promise<void> {
    const { error } = await supabase
      .from('site_configurations')
      .upsert({
        site_id: siteId,
        config_key: 'mitigation_rules',
        config_value: configs.map(config => { parseBlockDuration(config.duration, config.customMinutes); return withCountingWindow(config); }) as any
      }, {
        onConflict: 'site_id,config_key'
      });

    if (error) {
      console.error('[MitigationService] Error saving mitigation config:', error);
      throw error;
    }
  }

  /**
   * Push mitigation changes to WordPress plugin via edge function
   */
  static async pushToPlugin(
    siteId: string,
    action: string,
    payload?: Record<string, any>
  ): Promise<{ success: boolean; wordpress_response?: any; last_rules_push?: LastRulesPush }> {
    const { data, error } = await supabase.functions.invoke('push-mitigation', {
      body: { site_id: siteId, action, payload: payload || {} }
    });

    if (error) {
      // Con un no-2xx, supabase-js deja `data` a null y el mensaje útil queda
      // dentro del cuerpo de la respuesta. Sin leerlo, el operador sólo vería
      // "Edge Function returned a non-2xx status code". push-mitigation también
      // devuelve no-2xx cuando WordPress responde 200 con success:false.
      let message = error.message;
      try {
        const body = await (error as { context?: { json?: () => Promise<{ error?: string }> } }).context?.json?.();
        if (body?.error) message = body.error;
      } catch {
        // Cuerpo ilegible: nos quedamos con el mensaje de transporte.
      }
      throw new Error(message);
    }

    if (!data?.success) {
      throw new Error(data?.error || 'Unknown error pushing to plugin');
    }

    return data;
  }

  /**
   * Real-visitor-IP setting plus what Core and the plugin know about it.
   */
  static async getIpTrustState(siteId: string): Promise<IpTrustState> {
    const { data, error } = await supabase
      .from('site_configurations')
      .select('config_key, config_value')
      .eq('site_id', siteId)
      .in('config_key', ['ip_trust', 'cloudflare_detection', 'plugin_ip_resolution', 'last_rules_push']);
    if (error) throw error;
    const map = Object.fromEntries((data || []).map(row => [row.config_key, row.config_value as any]));
    const setting = map.ip_trust && ['auto', 'on', 'off'].includes(map.ip_trust.cloudflare)
      ? { cloudflare: map.ip_trust.cloudflare, proxies: Array.isArray(map.ip_trust.proxies) ? map.ip_trust.proxies.map(String) : [] }
      : null;
    return {
      setting,
      detection: map.cloudflare_detection ?? null,
      resolution: map.plugin_ip_resolution ?? null,
      lastPush: map.last_rules_push ?? null,
    };
  }

  /**
   * Always writes explicit values (never deletes the key): the revision the
   * plugin receives is this row's updated_at, set by the database (default
   * on insert, update_site_configurations_updated_at trigger on update).
   */
  static async saveIpTrustForSite(siteId: string, setting: IpTrustSetting): Promise<void> {
    const { error } = await supabase
      .from('site_configurations')
      .upsert({
        site_id: siteId,
        config_key: 'ip_trust',
        config_value: { cloudflare: setting.cloudflare, proxies: setting.proxies } as any
      }, {
        onConflict: 'site_id,config_key'
      });
    if (error) {
      console.error('[MitigationService] Error saving ip_trust:', error);
      throw error;
    }
  }

  /**
   * Save whitelist for a specific site
   */
  static async saveWhitelistForSite(siteId: string, whitelist: WhitelistedIP[]): Promise<void> {
    const { error } = await supabase
      .from('site_configurations')
      .upsert({
        site_id: siteId,
        config_key: 'ip_whitelist',
        config_value: whitelist.map(w => w.ip_address) as any
      }, {
        onConflict: 'site_id,config_key'
      });

    if (error) {
      console.error('[MitigationService] Error saving whitelist:', error);
      throw error;
    }
  }

  /**
   * Save plugin whitelist snapshot for a specific site
   */
  static async savePluginWhitelistForSite(siteId: string, whitelist: string[]): Promise<void> {
    const { error } = await supabase
      .from('site_configurations')
      .upsert({
        site_id: siteId,
        config_key: 'plugin_whitelist_ips',
        config_value: whitelist as any
      }, {
        onConflict: 'site_id,config_key'
      });

    if (error) {
      console.error('[MitigationService] Error saving plugin whitelist:', error);
      throw error;
    }
  }

  /**
   * Save blacklist settings for a specific site
   */
  static async saveBlacklistSettingsForSite(
    siteId: string, 
    settings: SiemWpBlacklistSettings
  ): Promise<void> {
    const { error } = await supabase
      .from('site_configurations')
      .upsert({
        site_id: siteId,
        config_key: 'siemwp_blacklist_settings',
        config_value: settings as any
      }, {
        onConflict: 'site_id,config_key'
      });

    if (error) {
      console.error('[MitigationService] Error saving blacklist settings:', error);
      throw error;
    }
  }

  /**
   * Trigger automatic mitigation analysis for a site
   */
  static async triggerAutoMitigation(siteId: string): Promise<{
    success: boolean;
    triggered: number;
    analysis: any[];
  }> {
    try {
      const { data, error } = await supabase.functions.invoke('auto-mitigation-trigger', {
        body: { site_id: siteId }
      });

      if (error) throw error;

      return {
        success: true,
        triggered: data.triggered?.length || 0,
        analysis: data.analysis || []
      };
    } catch (error) {
      console.error('Error triggering auto mitigation:', error);
      throw error;
    }
  }

  /**
   * Get mitigation effectiveness metrics
   */
  static async getMitigationEffectiveness(siteId?: string): Promise<{
    totalMitigations: number;
    successfulMitigations: number;
    failedMitigations: number;
    averageResponseTime: number;
    mostEffectiveType: string;
  }> {
    try {
      let query = supabase
        .from('mitigation_logs')
        .select('*');

      if (siteId) {
        query = query.eq('site_id', siteId);
      }

      const { data, error } = await query;

      if (error) throw error;

      const logs = data || [];
      const totalMitigations = logs.length;
      
      // Type-safe access to details
      const successfulMitigations = logs.filter(log => {
        const details = log.details as Record<string, any> | null;
        return details?.success === true;
      }).length;
      
      const failedMitigations = totalMitigations - successfulMitigations;

      // Calculate average response time (if available in details)
      const responseTimes = logs
        .filter(log => {
          const details = log.details as Record<string, any> | null;
          return details?.response_time !== undefined;
        })
        .map(log => {
          const details = log.details as Record<string, any>;
          return details.response_time as number;
        });
        
      const averageResponseTime = responseTimes.length > 0
        ? responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length
        : 0;

      // Find most effective type
      const typeSuccessRates: Record<string, { success: number; total: number }> = {};
      logs.forEach(log => {
        const alertType = log.alert_id || 'unknown';
        if (!typeSuccessRates[alertType]) {
          typeSuccessRates[alertType] = { success: 0, total: 0 };
        }
        typeSuccessRates[alertType].total++;
        
        const details = log.details as Record<string, any> | null;
        if (details?.success) {
          typeSuccessRates[alertType].success++;
        }
      });

      const mostEffectiveType = Object.entries(typeSuccessRates)
        .map(([type, stats]) => ({
          type,
          rate: stats.success / stats.total
        }))
        .sort((a, b) => b.rate - a.rate)[0]?.type || 'none';

      return {
        totalMitigations,
        successfulMitigations,
        failedMitigations,
        averageResponseTime,
        mostEffectiveType
      };
    } catch (error) {
      console.error('Error getting mitigation effectiveness:', error);
      return {
        totalMitigations: 0,
        successfulMitigations: 0,
        failedMitigations: 0,
        averageResponseTime: 0,
        mostEffectiveType: 'none'
      };
    }
  }

  /**
   * Rollback a mitigation (unblock and whitelist)
   */
  static async rollbackMitigation(
    blockedIpId: string,
    ipAddress: string,
    reason: string
  ): Promise<void> {
    try {
      // Unblock the IP
      await this.unblockIP(blockedIpId);

      // Add to whitelist to prevent future auto-blocks
      this.addToWhitelist(ipAddress, `Rollback: ${reason}`);

      // Log the rollback
      await supabase
        .from('system_activity_log')
        .insert({
          activity_type: 'mitigation_rollback',
          description: `Mitigation rolled back for IP ${ipAddress}`,
          metadata: {
            blocked_ip_id: blockedIpId,
            ip_address: ipAddress,
            reason
          }
        });
    } catch (error) {
      console.error('Error rolling back mitigation:', error);
      throw error;
    }
  }

  /**
   * Get mitigation history for an alert
   */
  static async getMitigationHistoryForAlert(alertId: string): Promise<any[]> {
    try {
      const { data, error } = await supabase
        .from('mitigation_logs')
        .select('*')
        .eq('alert_id', alertId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (error) {
      console.error('Error getting mitigation history:', error);
      return [];
    }
  }
}
