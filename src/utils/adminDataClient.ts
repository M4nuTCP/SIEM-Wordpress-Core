import { ENV_CONFIG } from '@/config/environment';
import { getAdminSession } from '@/utils/adminSessionValidator';

interface AdminDataRequest {
  action: string;
  table?: string;
  query?: any;
}

async function callAdminFunction(fnName: 'admin-data', request: AdminDataRequest) {
  const session = getAdminSession();
  const token = session?.token || '';

  const response = await fetch(
    `${ENV_CONFIG.SUPABASE_URL}/functions/v1/${fnName}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(request),
    }
  );

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'unknown_error' }));
    throw new Error(error.error || 'request_failed');
  }

  return response.json();
}

export const adminDataClient = {
  async query(request: AdminDataRequest) {
    return callAdminFunction('admin-data', request);
  },

  getOrganizations: () =>
    adminDataClient.query({ action: 'get_organizations' }),

  getRegisteredDomains: () => 
    adminDataClient.query({ action: 'get_registered_domains' }),

  getPluginVersionConfig: () =>
    adminDataClient.query({ action: 'get_plugin_version_config' }),

  setPluginVersionConfig: (data: { version: string; message?: string }) =>
    adminDataClient.query({ action: 'set_plugin_version_config', query: data }),

  getPlatformMetrics: (from: string, to: string) =>
    adminDataClient.query({ action: 'get_platform_metrics', query: { from, to } }),
};
