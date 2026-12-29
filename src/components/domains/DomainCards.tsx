import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Globe, ArrowUpRight } from '@phosphor-icons/react';
import { getConnectionCause, SiteWithHeartbeat } from '@/hooks/useSites';
import { cleanDomainDisplay } from '@/utils/domainUtils';
import { compareVersions } from '@/utils/versionComparison';
import { getSitePreviewUrl } from '@/utils/sitePreview';
import { useLanguage } from '@/contexts/LanguageContext';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import { DelegatedLoginButton } from './DelegatedLoginButton';
import { HealthWarningsBadge } from './HealthWarningsBadge';

/** El plugin debe soportar login delegado para mostrar el botón directo. */
const DELEGATED_LOGIN_MIN_VERSION = '1.4.0';

interface DomainCardsProps {
  sites: SiteWithHeartbeat[];
  loading: boolean;
  onReactivate?: (siteId: string) => void;
  latestPluginVersion?: string;
}

function getInitials(value: string): string {
  const cleaned = String(value || '').replace(/^https?:\/\//, '').replace(/^www\./, '');
  const letters = cleaned.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase();
  return letters || '??';
}

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'destructive' | 'outline'> = {
  active: 'success',
  pending: 'warning',
  inactive: 'destructive',
  error: 'destructive',
  disconnected: 'destructive',
};

const STATUS_LABEL_KEY: Record<string, string> = {
  active: 'dom.active',
  pending: 'dom.pending',
  inactive: 'dom.inactive',
  error: 'dom.error',
  disconnected: 'dom.disconnected',
};

/**
 * Captura de la web. mShots devuelve un placeholder "generando" en la primera
 * petición de un dominio nuevo, así que a los 4s forzamos un único reintento con
 * cache-buster. Si nunca carga, caemos a un fallback neutro con el favicon.
 */
const SitePreview: React.FC<{ site: SiteWithHeartbeat; alt: string; unavailableLabel: string }> = ({ site, alt, unavailableLabel }) => {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const timerRef = useRef<number | null>(null);

  const src = getSitePreviewUrl(site.domain, { retry: retry || undefined });

  useEffect(() => {
    if (status !== 'loading' || retry > 0 || !src) return;
    timerRef.current = window.setTimeout(() => setRetry(1), 4000);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [status, retry, src]);

  if (!src || status === 'error') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-muted text-muted-foreground">
        <Avatar className="h-10 w-10">
          <AvatarImage src={site.avatar_url} alt="" />
          <AvatarFallback className="text-xs">{getInitials(site.domain)}</AvatarFallback>
        </Avatar>
        {src && <span className="text-[11px]">{unavailableLabel}</span>}
      </div>
    );
  }

  return (
    <>
      {status === 'loading' && <div className="absolute inset-0 animate-pulse bg-muted" aria-hidden />}
      <img
        key={retry}
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        className={cn(
          'h-full w-full object-cover object-top transition-opacity duration-300',
          status === 'loaded' ? 'opacity-100' : 'opacity-0',
        )}
        onLoad={() => setStatus('loaded')}
        onError={() => (retry < 1 ? setRetry((r) => r + 1) : setStatus('error'))}
      />
    </>
  );
};

export function DomainCards({ sites, loading }: DomainCardsProps) {
  const { t, language } = useLanguage();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();

  const heartbeatLabel = (site: SiteWithHeartbeat): { dotClass: string; text: string } => {
    const cause = getConnectionCause(site);
    const causeLabels: Record<string, string> = {
      plugin_deactivated_by_user: language === 'es' ? 'Desactivado en WordPress' : 'Disabled in WordPress',
      plugin_disconnected: language === 'es' ? 'Desconectado manualmente' : 'Manually disconnected',
      token_invalidated: language === 'es' ? 'Vinculación inválida' : 'Invalid pairing',
      scheduled_heartbeat_missing: t('dom.cause_scheduled_heartbeat_missing'),
      plugin_signal_lost: language === 'es' ? 'Sin señal del plugin' : 'Plugin signal lost',
      no_heartbeat_yet: t('dom.hb_never'),
      healthy: t('dom.hb_active'),
    };
    const map: Record<string, { dotClass: string; text: string }> = {
      active: { dotClass: 'bg-success', text: t('dom.hb_active') },
      warning: { dotClass: 'bg-warning', text: t('dom.hb_warning') },
      critical: { dotClass: 'bg-destructive', text: t('dom.hb_critical') },
      disconnected: { dotClass: 'bg-muted-foreground', text: causeLabels[cause] || t('dom.hb_never') },
      never: { dotClass: 'bg-foreground/40', text: t('dom.hb_never') },
    };
    return map[site.heartbeatStatus as keyof typeof map] || map.never;
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Card key={i} className="overflow-hidden">
            <div className="aspect-[16/10] animate-pulse bg-muted" />
            <div className="space-y-3 p-4">
              <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
              <div className="h-9 w-full animate-pulse rounded bg-muted" />
            </div>
          </Card>
        ))}
      </div>
    );
  }

  if (sites.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-16 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted">
          <Globe className="h-5 w-5 text-muted-foreground" />
        </div>
        <p className="mt-4 text-sm font-medium text-foreground">{t('dom.no_domains')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('dom.no_domains_hint')}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {sites.map((site) => {
        const domainDisplay = cleanDomainDisplay(site.domain);
        const hb = heartbeatLabel(site);
        const supportsDelegated = compareVersions(site.plugin_version || '0', DELEGATED_LOGIN_MIN_VERSION) >= 0;
        const goToDetail = () => navigate(`/app/domain/${site.id}`);

        return (
          <Card
            key={site.id}
            className="group flex flex-col overflow-hidden transition-shadow hover:shadow-medium"
          >
            {/* Preview — click abre el detalle del dominio */}
            <button
              type="button"
              onClick={goToDetail}
              aria-label={t('dom.view_siem')}
              className="relative block aspect-[16/10] w-full overflow-hidden border-b border-border bg-muted text-left"
            >
              <SitePreview
                site={site}
                alt={t('dom.preview_alt', { domain: domainDisplay })}
                unavailableLabel={t('dom.preview_unavailable')}
              />
              <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-background/80 p-1 opacity-0 shadow-sm backdrop-blur transition-opacity group-hover:opacity-100">
                <ArrowUpRight className="h-4 w-4 text-foreground" />
              </span>
            </button>

            {/* Datos + acción */}
            <div className="flex flex-1 flex-col gap-3 p-4">
              <div className="flex items-start gap-3">
                <Avatar className="h-9 w-9 shrink-0">
                  <AvatarImage src={site.avatar_url} alt="" />
                  <AvatarFallback className="text-xs">{getInitials(site.name || site.domain)}</AvatarFallback>
                </Avatar>
                <button type="button" onClick={goToDetail} className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm font-medium text-foreground" title={domainDisplay}>
                    {domainDisplay}
                  </span>
                  {site.name && site.name !== domainDisplay && (
                    <span className="block truncate text-xs text-muted-foreground" title={site.name}>
                      {site.name}
                    </span>
                  )}
                </button>
                <Badge variant={STATUS_VARIANT[site.status] || 'outline'} className="shrink-0">
                  {STATUS_LABEL_KEY[site.status] ? t(STATUS_LABEL_KEY[site.status]) : site.status}
                </Badge>
              </div>

              <div className="flex items-center gap-2">
                <span className={cn('status-dot', hb.dotClass)} />
                <span className="text-xs font-medium text-muted-foreground">{hb.text}</span>
                <span className="ml-auto">
                  <HealthWarningsBadge site={site} />
                </span>
              </div>

              <div className="mt-auto pt-1" onClick={(e) => e.stopPropagation()}>
                {!isAdmin ? (
                  // El acceso directo a wp-admin es solo para admins (delegated-login).
                  <Button variant="outline" onClick={goToDetail} className="w-full justify-center gap-2">
                    <ArrowUpRight className="h-4 w-4" />
                    {t('dom.view_domain')}
                  </Button>
                ) : supportsDelegated ? (
                  <DelegatedLoginButton siteId={site.id} fullWidth />
                ) : (
                  <Button variant="outline" onClick={goToDetail} className="w-full justify-center gap-2">
                    <ArrowUpRight className="h-4 w-4" />
                    {t('dom.update_plugin_for_login')}
                  </Button>
                )}
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
