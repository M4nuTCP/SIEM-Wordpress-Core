import { connectionIndicator, type ConnectionCheck } from '@/utils/connectionHealth'
import { useEffect, useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { ENV_CONFIG } from '@/config/environment'
import { useAuth } from './useAuth'
import { resetSitePairing } from "@/lib/siteSecrets"
import { fetchVisibleSites } from '@/utils/visibleSites'
import { isRecoverableFetchError } from '@/utils/recoverableFetchError'

export interface Site {
  id: string
  user_id: string
  domain: string
  name: string
  avatar_url?: string
  contact_email?: string
  description?: string
  environment: 'production' | 'staging' | 'development'
  client?: string
  tags: string[]
  status: 'pending' | 'active' | 'inactive' | 'error'
  inactive_reason?: string | null
  is_demo?: boolean
  mock_heartbeat_status?: 'active' | 'warning' | 'critical' | 'disconnected' | null
  api_key: string
  pair_code: string
  plugin_version?: string
  heartbeat_timeout_hours?: number | null
  connection_check?: ConnectionCheck
  last_heartbeat?: string
  health_warnings?: string[] | null
  health_warnings_updated_at?: string | null
  created_at: string
  updated_at: string
}

export interface SiteMetrics {
  openAlerts: number
  criticalAlerts: number
  totalAlerts: number
}

/** Error thrown by createSite when the organization has reached its domain limit. */
export const DOMAIN_LIMIT_ERROR = 'DOMAIN_LIMIT_REACHED'
const DOMAIN_LIMIT_CODES: unknown[] = [DOMAIN_LIMIT_ERROR, 'SUBSCRIPTION_LIMIT_REACHED']

export type HeartbeatStatus = 'active' | 'warning' | 'critical' | 'never' | 'disconnected'

export interface SiteWithHeartbeat extends Site {
  heartbeatStatus: HeartbeatStatus
  minutesSinceHeartbeat?: number
}

export type ConnectionCause = 'plugin_deactivated_by_user' | 'plugin_disconnected' | 'token_invalidated' | 'scheduled_heartbeat_missing' | 'plugin_signal_lost' | 'no_heartbeat_yet' | 'healthy'

// Warnings de salud que el plugin (1.4.0+) reporta en el heartbeat. Cada código
// es también el título (y ancla) de su apartado en docs/plugin-reference.md.
// Espejo de SIEMWP_Health_Warnings::ALLOWED_CODES en el plugin y de
// HEALTH_WARNING_CODES en la edge function heartbeat.
const HEALTH_WARNING_CODES = new Set([
  'wp_cron_external_cron_required',
  'wp_cron_missing_schedule',
  'wp_cron_fallback_active',
  'wp_cron_no_recent_success',
  'wp_cron_stale_success',
  'storage_db_fallback',
  'firewall_storage_cannot_create',
  'firewall_storage_not_writable',
  'log_storage_not_writable',
])

export const getWarningDocsUrl = (code: string): string =>
  HEALTH_WARNING_CODES.has(code) ? `${ENV_CONFIG.PLUGIN_REFERENCE_URL}#${code}` : ''

export const getWpCronDocsUrl = () => getWarningDocsUrl('wp_cron_fallback_active')

// Warnings activos a mostrar en la UI: nada para sitios demo (datos mock) ni
// para sitios caídos/nunca conectados (la columna guardaría el último estado
// conocido, ya rancio); los códigos desconocidos se filtran por si la columna
// contiene datos de una versión futura del plugin.
export const getActiveHealthWarnings = (site: SiteWithHeartbeat | Site): string[] => {
  if (site.is_demo) return []
  if (site.status !== 'active') return []
  const heartbeatStatus = (site as SiteWithHeartbeat).heartbeatStatus
  if (heartbeatStatus === 'disconnected' || heartbeatStatus === 'never') return []
  if (heartbeatStatus === undefined) {
    // Site plano (p.ej. DomainDetail): deriva la caducidad de last_heartbeat
    // con el umbral por defecto, para no mostrar warnings de un sitio caído
    // que el cron del backend aún no ha marcado como inactive.
    if (!site.last_heartbeat) return []
    const ageMinutes = (Date.now() - new Date(site.last_heartbeat).getTime()) / 60000
    if (!Number.isFinite(ageMinutes) || ageMinutes > DEFAULT_HEARTBEAT_TIMEOUT_HOURS * 60) return []
  }
  const raw = site.health_warnings
  if (!Array.isArray(raw)) return []
  return raw.filter((code): code is string => typeof code === 'string' && HEALTH_WARNING_CODES.has(code))
}

export const getConnectionCause = (site: SiteWithHeartbeat | Site): ConnectionCause => {
  if (site.status === 'inactive') {
    if (site.inactive_reason === 'plugin_deactivated_by_user') return 'plugin_deactivated_by_user'
    if (site.inactive_reason === 'token_invalidated') return 'token_invalidated'
    if (site.inactive_reason === 'heartbeat_timeout') return 'scheduled_heartbeat_missing'
    if (site.inactive_reason === 'plugin_disconnected') return 'plugin_disconnected'
  }

  if (!(site as Site).last_heartbeat) return 'no_heartbeat_yet'
  const heartbeatStatus = (site as SiteWithHeartbeat).heartbeatStatus
  if (heartbeatStatus === 'disconnected' || heartbeatStatus === 'critical') return 'plugin_signal_lost'
  return 'healthy'
}

// Umbral de desconexión por defecto (h). Coincide con el default del backend
// (HEARTBEAT_TIMEOUT_HOURS / DEFAULT_HEARTBEAT_DISCONNECT.timeout_hours = 26).
export const DEFAULT_HEARTBEAT_TIMEOUT_HOURS = 26

// Clave de React Query para el timeout de desconexión configurado por la org.
export const HEARTBEAT_TIMEOUT_QUERY_KEY = (orgId: string | null | undefined) =>
  ['heartbeat_disconnect_timeout', orgId] as const

// Calculate heartbeat status for a site (pure function).
// `disconnectedMinutes` es el umbral real de la organización (timeout_hours del
// setting heartbeat_disconnect_alerts); el aviso "warning" salta a la mitad de
// ese umbral, con tope en 8h para no tapar el warning cuando el timeout es alto.
const getHeartbeatStatus = (
  site: Site,
  disconnectedMinutes: number = DEFAULT_HEARTBEAT_TIMEOUT_HOURS * 60,
): { status: HeartbeatStatus; minutes?: number } => {
  if (site.is_demo && site.mock_heartbeat_status) {
    return { status: site.mock_heartbeat_status, minutes: 0 }
  }

  return connectionIndicator(site, disconnectedMinutes)
}

export const useSites = () => {
  const { user, profile } = useAuth()
  const orgId = profile?.organization_id ?? null
  const queryClient = useQueryClient()

  // Umbral de desconexión configurado por la organización (setting
  // heartbeat_disconnect_alerts.timeout_hours): el indicador visual usa el mismo
  // valor que el backend (check-heartbeat-timeouts).
  const { data: heartbeatTimeoutHours = DEFAULT_HEARTBEAT_TIMEOUT_HOURS } = useQuery({
    queryKey: HEARTBEAT_TIMEOUT_QUERY_KEY(orgId),
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('organization_settings')
        .select('setting_value')
        .eq('organization_id', orgId!)
        .eq('setting_key', 'heartbeat_disconnect_alerts')
        .maybeSingle()
      if (error) throw error
      const raw = (data?.setting_value as { timeout_hours?: number } | undefined)?.timeout_hours
      const parsed = Number(raw)
      // Mismo clamp que el backend (normalizeTimeoutHours: 8–168h).
      if (!Number.isFinite(parsed)) return DEFAULT_HEARTBEAT_TIMEOUT_HOURS
      return Math.min(168, Math.max(8, parsed))
    },
  })
  const heartbeatDisconnectedMinutes = heartbeatTimeoutHours * 60
  // React Query: single shared fetch for all useSites() instances
  const { data: sites = [], isLoading: loading, error: queryError, refetch } = useQuery({
    queryKey: ['sites', user?.id],
    queryFn: async () => {
      if (!user) return []
      const visible = (await fetchVisibleSites()) as Site[]
      if(!visible.length)return visible
      const checks = await supabase.from('site_connection_checks').select('site_id,checked_at,plugin_verified_at,consecutive_failures,web_result,http_status').in('site_id',visible.map(s=>s.id))
      const bySite = new Map(((checks.data||[]) as unknown as Array<ConnectionCheck & {site_id:string}>).map(c=>[c.site_id,c]))
      return visible.map(site=>({...site,connection_check:bySite.get(site.id)}))
    },
    enabled: !!user,
    // Aligned with the 60s polling interval below + the 'site-updated' event:
    // navigating between screens within a minute reuses the cache instead of refetching.
    staleTime: 60_000,
    refetchOnMount: true,
  })

  const error = queryError ? (queryError instanceof Error ? queryError.message : 'Error fetching sites') : null

  const fetchSites = useCallback(async () => {
    await refetch()
  }, [refetch])

  // Derive heartbeat status via useMemo (no state, no re-render loop)
  const sitesWithHeartbeat = useMemo<SiteWithHeartbeat[]>(() => {
    return sites.map(site => {
      const { status, minutes } = getHeartbeatStatus(site, heartbeatDisconnectedMinutes)
      return { ...site, heartbeatStatus: status, minutesSinceHeartbeat: minutes }
    })
  }, [sites, heartbeatDisconnectedMinutes])

  // Poll for fresh data every 60 seconds. Eventual updates are also pushed
  // through the 'site-updated' window event below, so a longer interval is
  // enough and roughly halves dashboard load when several operators share
  // the panel concurrently.
  useEffect(() => {
    const interval = setInterval(() => { refetch() }, 60000)
    return () => clearInterval(interval)
  }, [refetch])

  // Listen for site updates from other components
  useEffect(() => {
    const handleSiteUpdate = () => { fetchSites() }
    window.addEventListener('site-updated', handleSiteUpdate)
    return () => window.removeEventListener('site-updated', handleSiteUpdate)
  }, [fetchSites])

  const createSite = async (siteData: {
    domain: string
    name: string
    environment: 'production' | 'staging' | 'development'
    client?: string
    contact_email?: string
    tags?: string[]
    description?: string
    template_id?: string
  }) => {
    if (!user) throw new Error('User not authenticated')

    try {
      const { data, error } = await supabase.functions.invoke('register-site', {
        body: siteData,
        headers: {
          Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token}`
        }
      })

      if (error) {
        let errorBody: any = null
        try {
          if ('context' in error && (error as any).context?.body) {
            const reader = (error as any).context.body.getReader()
            const decoder = new TextDecoder()
            let result = ''
            let done = false
            while (!done) {
              const chunk = await reader.read()
              done = chunk.done
              if (chunk.value) result += decoder.decode(chunk.value)
            }
            errorBody = JSON.parse(result)
          }
        } catch {
          // Fall back to the original Supabase error when the response body is unreadable.
        }

        if (errorBody) {
          if (DOMAIN_LIMIT_CODES.includes(errorBody.error)) {
            const errorMsg = new Error(errorBody.message || 'Domain limit reached')
            errorMsg.name = DOMAIN_LIMIT_ERROR
            ;(errorMsg as Error & { details?: unknown }).details = errorBody.details
            throw errorMsg
          }
          if (errorBody.error === 'DOMAIN_ALREADY_EXISTS') {
            const errorMsg = new Error(errorBody.message || 'Domain already exists')
            errorMsg.name = 'DOMAIN_ALREADY_EXISTS'
            ;(errorMsg as Error & { details?: unknown }).details = errorBody.details
            throw errorMsg
          }
          throw new Error(errorBody.message || errorBody.error || error.message)
        }
        throw error
      }
      
      if (!data.success) {
        if (DOMAIN_LIMIT_CODES.includes(data.error)) {
          const errorMsg = new Error(data.message || 'Domain limit reached')
          errorMsg.name = DOMAIN_LIMIT_ERROR
          ;(errorMsg as Error & { details?: unknown }).details = data.details
          throw errorMsg
        }
        if (data.error === 'DOMAIN_ALREADY_EXISTS') {
          const errorMsg = new Error(data.message || 'Domain already exists')
          errorMsg.name = 'DOMAIN_ALREADY_EXISTS'
          ;(errorMsg as Error & { details?: unknown }).details = data.details
          throw errorMsg
        }
        throw new Error(data.message || data.error || 'Unknown error')
      }

      await fetchSites()
      return data.site
    } catch (err) {
      console.error('Error creating site:', err)
      throw err
    }
  }

  // Desconexión y borrado pasan por la edge function `disconnect-site`, que
  // escribe el estado deseado (o la lápida en site_disconnections) ANTES de
  // intentar hablar con el WordPress: así se puede reintentar si el sitio no
  // responde, y el resultado dice si el plugin llegó a confirmarlo.
  const disconnectOrDelete = async (
    siteId: string,
    mode: 'disconnect' | 'delete',
  ): Promise<{ pushConfirmed: boolean; message: string }> => {
    const session = await supabase.auth.getSession()
    const accessToken = session.data.session?.access_token
    if (!accessToken) throw new Error('User not authenticated')

    const { data, error } = await supabase.functions.invoke('disconnect-site', {
      body: { site_id: siteId, mode },
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (error) {
      let message = error.message
      try {
        const body = await (error as { context?: { json?: () => Promise<{ error?: string }> } }).context?.json?.()
        if (body?.error) message = body.error
      } catch {
        // Cuerpo ilegible: se mantiene el mensaje de transporte.
      }
      throw new Error(message)
    }
    if (!data?.success) {
      throw new Error(data?.error || 'The operation could not be completed')
    }

    if (mode === 'delete') {
      queryClient.setQueryData<Site[]>(['sites', user?.id], prev => prev?.filter(s => s.id !== siteId) || [])
    }
    window.dispatchEvent(new CustomEvent('site-updated', { detail: { siteId, action: mode === 'delete' ? 'deleted' : 'disconnected' } }))
    await fetchSites()

    return { pushConfirmed: Boolean(data.push_confirmed), message: data.message as string }
  }

  const deleteSite = async (siteId: string) => {
    try {
      return await disconnectOrDelete(siteId, 'delete')
    } catch (err) {
      console.error('Error deleting site:', err)
      throw err
    }
  }

  const disconnectSite = async (siteId: string) => {
    try {
      return await disconnectOrDelete(siteId, 'disconnect')
    } catch (err) {
      console.error('Error disconnecting site:', err)
      throw err
    }
  }

  const getSiteMetrics = async (siteId: string): Promise<SiteMetrics> => {
    try {
      const { data, error } = await supabase
        .from('alerts')
        .select('severity, status')
        .eq('site_id', siteId)

      if (error) throw error

      const metrics = { openAlerts: 0, criticalAlerts: 0, totalAlerts: data?.length || 0 }
      data?.forEach(alert => {
        if (alert.status === 'open') {
          metrics.openAlerts++
          if (alert.severity === 'critical') metrics.criticalAlerts++
        }
      })
      return metrics
    } catch (err) {
      if (!isRecoverableFetchError(err)) {
        console.error('Error fetching site metrics:', err)
      }
      return { openAlerts: 0, criticalAlerts: 0, totalAlerts: 0 }
    }
  }

  // Bulk variant: one aggregated RPC for every visible site instead of one
  // alerts query per site.
  // Stable identity (useCallback) so consumers can put it in effect deps
  // without re-running the effect on every render.
  const getSitesMetricsBulk = useCallback(async (siteIds: string[]): Promise<Record<string, SiteMetrics>> => {
    const metricsMap: Record<string, SiteMetrics> = {}
    // Sites with no alerts don't come back from the RPC — default them to zeros.
    siteIds.forEach(id => { metricsMap[id] = { openAlerts: 0, criticalAlerts: 0, totalAlerts: 0 } })

    try {
      const { data, error } = await supabase.rpc('get_sites_alert_metrics')
      if (error) throw error

      ;(data ?? []).forEach((row: { site_id: string; total_alerts: number; open_alerts: number; critical_open_alerts: number }) => {
        if (metricsMap[row.site_id]) {
          metricsMap[row.site_id] = {
            openAlerts: Number(row.open_alerts),
            criticalAlerts: Number(row.critical_open_alerts),
            totalAlerts: Number(row.total_alerts),
          }
        }
      })
    } catch (err) {
      if (!isRecoverableFetchError(err)) {
        console.error('Error fetching bulk site metrics:', err)
      }
    }

    return metricsMap
  }, [])

  const downloadPlugin = async (_siteId: string) => {
    try {
      const link = document.createElement('a')
      link.href = ENV_CONFIG.PLUGIN.DOWNLOAD_URL
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    } catch (err) {
      console.error('Error opening the plugin download page:', err)
      throw err
    }
  }

  const reactivateDomain = async (siteId: string): Promise<{ mode: 'remote' | 'remote-pending' | 'manual'; data: any }> => {
    if (!user) throw new Error('User not authenticated')

    // Try the remote path first: push 'remote_reactivate' to the plugin so the
    // operator does not need to enter the WordPress admin. Core marks the domain
    // active BEFORE calling the plugin, so the immediate heartbeat of the agent
    // already finds an active site.
    //
    // We pass the Authorization header explicitly because the supabase JS SDK's
    // functions.invoke does NOT consistently propagate the user JWT — without
    // this, the edge function rejects the call with 401 Unauthorized.
    try {
      const sessionResult = await supabase.auth.getSession()
      const accessToken = sessionResult.data.session?.access_token
      const { data: remote, error: remoteError } = await supabase.functions.invoke('push-mitigation', {
        body: { site_id: siteId, action: 'remote_reactivate' },
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      })
      if (!remoteError && remote && remote.success) {
        await fetchSites()
        return { mode: 'remote', data: remote }
      }
      if (!remoteError && remote?.reactivation_pending) {
        await fetchSites()
        return { mode: 'remote-pending', data: remote }
      }

      // Un no-2xx llega como FunctionsHttpError con `data: null`: el motivo viene
      // en el cuerpo de la respuesta (límite de dominios, reactivación pendiente).
      if (remoteError) {
        const body = await (remoteError as { context?: { json?: () => Promise<Record<string, unknown>> } })
          .context?.json?.()
          .catch(() => null)

        if (body?.quota_exceeded || body?.reactivation_pending) {
          await fetchSites()
          const knownError = new Error(
            (body.error as string) ||
            'The domain limit configured for this installation has been reached.'
          )
          knownError.name = body.quota_exceeded ? DOMAIN_LIMIT_ERROR : 'REACTIVATION_PENDING'
          throw knownError
        }
      }
    } catch (err) {
      // Un fallo con causa conocida se propaga: degradar a re-emparejamiento
      // manual escondería el motivo real.
      if (err instanceof Error && (err.name === DOMAIN_LIMIT_ERROR || err.name === 'REACTIVATION_PENDING')) {
        throw err
      }
      // fall through to manual flow
    }

    // Fallback: the plugin is unreachable or has lost its pairing. Regenerate the
    // pair_code and surface the manual re-pair instructions to the operator.
    try {
      // Solo admins: el pair_code se genera en el servidor y solo ellos lo ven.
      const data = await resetSitePairing(siteId)
      await fetchSites()
      return { mode: 'manual', data }
    } catch (err) {
      console.error('Error reactivating domain:', err)
      throw err
    }
  }

  return {
    sites,
    sitesWithHeartbeat,
    loading,
    error,
    fetchSites,
    createSite,
    deleteSite,
    getSiteMetrics,
    getSitesMetricsBulk,
    disconnectSite,
    downloadPlugin,
    reactivateDomain,
    getHeartbeatStatus: (site: Site) => getHeartbeatStatus(site, heartbeatDisconnectedMinutes)
  }
}
