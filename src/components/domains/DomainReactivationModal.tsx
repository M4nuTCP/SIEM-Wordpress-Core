import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Warning as AlertTriangle, Clock } from "@phosphor-icons/react";
import { getConnectionCause, getWpCronDocsUrl, SiteWithHeartbeat } from '@/hooks/useSites';
import { useState } from 'react';
import { useLanguage } from '@/contexts/LanguageContext';

interface DomainReactivationModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  site: SiteWithHeartbeat | null;
  onReactivate: (siteId: string) => Promise<void>;
  onDownloadPlugin: (siteId: string) => Promise<void>;
}

export function DomainReactivationModal({
  open,
  onOpenChange,
  site,
  onReactivate,
  onDownloadPlugin
}: DomainReactivationModalProps) {
  const { t, language } = useLanguage();
  const [isReactivating, setIsReactivating] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  if (!site) return null;
  const isScheduledHeartbeatMissing = getConnectionCause(site) === 'scheduled_heartbeat_missing';

  const formatTimeSince = (minutes?: number) => {
    if (!minutes) return language === 'es' ? 'tiempo desconocido' : 'unknown time';
    if (minutes < 60) return `${minutes} ${t('dom.minutes')}`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} ${language === 'es' ? `hora${hours > 1 ? 's' : ''}` : `hour${hours > 1 ? 's' : ''}`}`;
    const days = Math.floor(hours / 24);
    return `${days} ${language === 'es' ? `día${days > 1 ? 's' : ''}` : `day${days > 1 ? 's' : ''}`}`;
  };

  const handleReactivate = async () => {
    setIsReactivating(true);
    try {
      await onReactivate(site.id);
    } finally {
      setIsReactivating(false);
    }
  };

  const handleDownload = async () => {
    setIsDownloading(true);
    try {
      await onDownloadPlugin(site.id);
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-red-500" />
            {t('dom.inactive_domain')}
          </DialogTitle>
          <DialogDescription>
            {site.domain}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Alert variant="destructive">
            <Clock className="h-4 w-4" />
            <AlertDescription>
              {t('dom.siem_no_heartbeat')}{' '}
              <strong>{formatTimeSince(site.minutesSinceHeartbeat)}</strong>
            </AlertDescription>
          </Alert>

          <div className="space-y-3">
            <h4 className="font-medium text-sm">{t('dom.why_happens')}</h4>
            <ul className="text-sm text-muted-foreground space-y-2 list-disc list-inside">
              {isScheduledHeartbeatMissing && <li>{t('dom.reason_wp_cron')}</li>}
              <li>{t('dom.reason_server_down')}</li>
              <li>{t('dom.reason_relink')}</li>
              <li>{t('dom.reason_expired')}</li>
            </ul>
            {isScheduledHeartbeatMissing && (
              <a
                href={getWpCronDocsUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex text-sm font-medium text-primary hover:underline"
              >
                {t('dom.wp_cron_docs')}
              </a>
            )}
          </div>

          <div className="space-y-3">
            <div className="space-y-2">
              <h4 className="font-medium text-sm">Site ID:</h4>
              <div className="p-3 bg-muted rounded-lg font-mono text-sm text-center break-all">
                {site.id}
              </div>
            </div>
            <div className="space-y-2">
              <h4 className="font-medium text-sm">{t('dom.pair_code')}:</h4>
              <div className="p-3 bg-muted rounded-lg font-mono text-lg text-center tracking-wider">
                {site.pair_code}
              </div>
            </div>
            <p className="text-xs text-muted-foreground text-center">
              {t('dom.use_credentials')}
            </p>
          </div>

          <div className="space-y-3">
            <h4 className="font-medium text-sm">{t('dom.reactivate_steps')}</h4>
            <ol className="text-sm text-muted-foreground space-y-2 list-decimal list-inside">
              <li>{t('dom.step_disconnect')}</li>
              <li>{t('dom.step_relink')}</li>
              <li>{t('dom.step_wait')}</li>
            </ol>
            <p className="text-xs text-muted-foreground italic">
              {t('dom.no_plugin_note')}
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>);
}
