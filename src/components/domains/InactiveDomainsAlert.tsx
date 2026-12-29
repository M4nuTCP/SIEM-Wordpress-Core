import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Warning as AlertTriangle, BookOpen, Clock, Trash as Trash2, X, CircleNotch } from "@phosphor-icons/react";
import { getConnectionCause, getWpCronDocsUrl, SiteWithHeartbeat } from '@/hooks/useSites';
import { useLanguage } from '@/contexts/LanguageContext';

interface InactiveDomainsAlertProps {
  inactiveDomains: SiteWithHeartbeat[];
  onReactivate: (siteId: string) => void | Promise<void>;
  onDelete?: (siteId: string) => void | Promise<void>;
}

type PendingAction = 'reactivate' | 'delete' | null;

export function InactiveDomainsAlert({ inactiveDomains, onReactivate, onDelete }: InactiveDomainsAlertProps) {
  const { t, language } = useLanguage();
  const [isDismissed, setIsDismissed] = useState(false);
  const [pendingActions, setPendingActions] = useState<Record<string, PendingAction>>({});

  if (inactiveDomains.length === 0 || isDismissed) return null;

  const isPending = (siteId: string, action: PendingAction) =>
    pendingActions[siteId] === action;
  const isAnyPending = (siteId: string) => Boolean(pendingActions[siteId]);

  const runAction = async (siteId: string, action: 'reactivate' | 'delete', fn: () => void | Promise<void>) => {
    if (pendingActions[siteId]) return; // double-click guard
    setPendingActions(prev => ({ ...prev, [siteId]: action }));
    try {
      await Promise.resolve(fn());
    } finally {
      setPendingActions(prev => {
        const next = { ...prev };
        delete next[siteId];
        return next;
      });
    }
  };

  const formatTimeSince = (minutes?: number) => {
    if (!minutes) return t('dom.unknown');
    if (minutes < 60) return `${minutes} ${t('dom.minutes')}`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} ${language === 'es' ? `hora${hours > 1 ? 's' : ''}` : `hour${hours > 1 ? 's' : ''}`}`;
    const days = Math.floor(hours / 24);
    return `${days} ${language === 'es' ? `día${days > 1 ? 's' : ''}` : `day${days > 1 ? 's' : ''}`}`;
  };

  const getCauseText = (site: SiteWithHeartbeat) => {
    const cause = getConnectionCause(site);
    const labels = {
      plugin_deactivated_by_user: language === 'es' ? 'Plugin desactivado desde WordPress' : 'Plugin disabled from WordPress',
      plugin_disconnected: language === 'es' ? 'Desconectado manualmente desde SIEM WordPress' : 'Manually disconnected from SIEM WordPress',
      token_invalidated: language === 'es' ? 'Vinculación inválida o rota' : 'Invalid or broken pairing',
      scheduled_heartbeat_missing: t('dom.cause_scheduled_heartbeat_missing'),
      plugin_signal_lost: language === 'es' ? 'Sin señal del plugin' : 'Plugin signal lost',
      no_heartbeat_yet: language === 'es' ? 'Aún no hay heartbeat' : 'No heartbeat yet',
      healthy: language === 'es' ? 'Conectado' : 'Connected',
    };
    return labels[cause];
  };

  return (
    <Alert variant="destructive" className="border-red-500/50 bg-red-50/10 relative">
      <AlertTriangle className="h-4 w-4" />
      
      <div className="flex items-center justify-between gap-3 pr-0">
        <AlertTitle className="text-lg font-semibold mb-0 pr-2">
          {inactiveDomains.length} {inactiveDomains.length > 1 ? t('dom.inactive_domains_plural') : t('dom.inactive_domains')}
        </AlertTitle>
        <button
          className="h-7 w-7 rounded-md hover:bg-destructive/20 text-destructive/70 hover:text-destructive flex items-center justify-center shrink-0"
          onClick={() => setIsDismissed(true)}
          aria-label={t('dom.close_alert')}
        >
          <span className="inline-flex"><X className="h-4 w-4" /></span>
        </button>
      </div>
      <AlertDescription>
        <div className="mt-3 space-y-2">
          {inactiveDomains.map((site) => (
            <div key={site.id} className="flex items-center justify-between p-3 rounded-md bg-background/50 border border-border overflow-hidden">
              <div className="flex-1 min-w-0">
                <div className="font-medium text-foreground truncate">{site.domain}</div>
                <div className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
                  <Clock className="h-3 w-3 shrink-0" />
                  <span>{getCauseText(site)} · {t('dom.no_heartbeat_since')} {formatTimeSince(site.minutesSinceHeartbeat)}</span>
                </div>
                {getConnectionCause(site) === 'scheduled_heartbeat_missing' && (
                  <a
                    href={getWpCronDocsUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    {t('dom.wp_cron_docs')}
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2 ml-4 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => runAction(site.id, 'reactivate', () => onReactivate(site.id))}
                  disabled={isAnyPending(site.id)}
                  className="transition-transform active:scale-95 min-w-[96px]"
                >
                  {isPending(site.id, 'reactivate') ? (
                    <>
                      <CircleNotch className="h-3.5 w-3.5 mr-1 animate-spin" />
                      {t('dom.reactivate')}
                    </>
                  ) : (
                    t('dom.reactivate')
                  )}
                </Button>
                {onDelete && (
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => runAction(site.id, 'delete', () => onDelete(site.id))}
                    disabled={isAnyPending(site.id)}
                    className="transition-transform active:scale-95"
                  >
                    {isPending(site.id, 'delete') ? (
                      <CircleNotch className="h-3.5 w-3.5 mr-1 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5 mr-1" />
                    )}
                    {t('dom.delete')}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </AlertDescription>
    </Alert>
  );
}
