import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { useIPReputation, IPReputationEntry, IPBlockStatus } from '@/hooks/useIPReputation';
import { supabase } from '@/integrations/supabase/client';
import { Globe, ShieldWarning as ShieldAlert, Clock, Prohibit as Ban, ShieldCheck, Copy, Check, FileX as FileWarning } from "@phosphor-icons/react";
import { cn } from '@/lib/utils';
import { useLanguage } from '@/contexts/LanguageContext';

interface IPAlert {
  event_uuid: string;
  event_type: string;
  severity: string;
  summary: string;
  domain: string;
  occurred_at: string;
  status: string;
}

interface Props {
  entry: IPReputationEntry;
  open: boolean;
  onClose: () => void;
}

function formatEventType(type: string): string {
  return type
    .replace(/_/g, ' ')
    .replace(/\b\w/g, l => l.toUpperCase());
}

export function IPReputationDetailDialog({ entry, open, onClose }: Props) {
  const { fetchBlockStatusForIP } = useIPReputation();
  const { toast } = useToast();
  const { t, language } = useLanguage();
  const [blockStatus, setBlockStatus] = useState<IPBlockStatus[]>([]);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [copied, setCopied] = useState(false);
  const [ipAlerts, setIpAlerts] = useState<IPAlert[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(true);

  useEffect(() => {
    if (!open || !entry) return;

    let isCancelled = false;

    const normalizeIp = (value?: string | null) => (value ?? '').trim().replace(/^::ffff:/, '');
    const targetIp = normalizeIp(entry.ip_address);

    const matchesTargetIp = (value: unknown) => {
      if (typeof value !== 'string') return false;
      return normalizeIp(value) === targetIp;
    };

    const loadAlertsForIp = async (): Promise<IPAlert[]> => {
      if (!entry.site_ids?.length) return [];

      const pageSize = 1000;
      const maxRows = 5000;
      let from = 0;
      const collected: any[] = [];

      while (from < maxRows) {
        const { data, error } = await supabase
          .from('alerts')
          .select('event_uuid, event_type, severity, summary, domain, occurred_at, status, source, details')
          .in('site_id', entry.site_ids)
          .order('occurred_at', { ascending: false })
          .range(from, from + pageSize - 1);

        if (error) throw error;
        if (!data?.length) break;

        collected.push(...data);

        if (data.length < pageSize) break;
        from += pageSize;
      }

      const seen = new Set<string>();

      return collected
        .filter((alert: any) => {
          const candidateIps = [
            alert.source?.ip,
            alert.source?.ip_address,
            alert.details?.ip_address,
            alert.details?.ip,
            alert.details?.attacker_ip,
            alert.details?.source?.ip,
          ];

          const matches = candidateIps.some(matchesTargetIp);
          if (!matches) return false;

          if (seen.has(alert.event_uuid)) return false;
          seen.add(alert.event_uuid);
          return true;
        })
        .map((alert: any) => ({
          event_uuid: alert.event_uuid,
          event_type: alert.event_type,
          severity: alert.severity,
          summary: alert.summary,
          domain: alert.domain,
          occurred_at: alert.occurred_at,
          status: alert.status,
        }));
    };

    const loadDialogData = async () => {
      setLoadingStatus(true);
      setLoadingAlerts(true);

      try {
        const [status, alerts] = await Promise.all([
          fetchBlockStatusForIP(entry.ip_address, entry.site_ids),
          loadAlertsForIp(),
        ]);

        if (isCancelled) return;

        setBlockStatus(status);
        setIpAlerts(alerts);
      } catch (e: any) {
        if (isCancelled) return;
        setIpAlerts([]);
        toast({
          title: t('common.error'),
          description: e?.message || t('iprd.load_alerts_error'),
          variant: 'destructive',
        });
      } finally {
        if (!isCancelled) {
          setLoadingStatus(false);
          setLoadingAlerts(false);
        }
      }
    };

    void loadDialogData();

    return () => {
      isCancelled = true;
    };
  }, [open, entry, fetchBlockStatusForIP, toast, t]);

  const copyIP = () => {
    navigator.clipboard.writeText(entry.ip_address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const totalScore = entry.alerts_critical * 25 + entry.alerts_high * 10 + entry.alerts_medium * 3 + entry.alerts_low;

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-destructive" />
            {t('iprd.title')}
          </DialogTitle>
          <DialogDescription>
            {t('iprd.description')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {/* IP Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <code className="text-lg font-bold font-mono">{entry.ip_address}</code>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={copyIP}>
                {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
            <Badge 
              variant="outline" 
              className={cn(
                "text-sm",
                totalScore >= 100 ? "text-destructive border-destructive/30" :
                totalScore >= 40 ? "text-warning border-warning/30" :
                totalScore >= 15 ? "text-amber-500 border-amber-500/30" :
                "text-success border-success/30"
              )}
            >
              {t('iprd.score').replace('{score}', String(totalScore))}
            </Badge>
          </div>

          {/* Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="border-border">
              <CardContent className="p-3 text-center">
                <p className="text-2xl font-bold">{entry.total_alerts}</p>
                <p className="text-[10px] text-muted-foreground uppercase">{t('iprd.alerts_total')}</p>
              </CardContent>
            </Card>
            <Card className="border-border">
              <CardContent className="p-3 text-center">
                <p className="text-2xl font-bold">{entry.sites_affected}</p>
                <p className="text-[10px] text-muted-foreground uppercase">{t('iprd.affected_sites')}</p>
              </CardContent>
            </Card>
            <Card className="border-border">
              <CardContent className="p-3 text-center">
                <p className="text-2xl font-bold">{entry.event_types.length}</p>
                <p className="text-[10px] text-muted-foreground uppercase">{t('iprd.attack_types')}</p>
              </CardContent>
            </Card>
            <Card className="border-border">
              <CardContent className="p-3 text-center">
                <div className="flex justify-center gap-1">
                  {entry.alerts_critical > 0 && <Badge variant="outline" className="text-[10px] text-destructive">{entry.alerts_critical}C</Badge>}
                  {entry.alerts_high > 0 && <Badge variant="outline" className="text-[10px] text-warning">{entry.alerts_high}H</Badge>}
                  {entry.alerts_medium > 0 && <Badge variant="outline" className="text-[10px] text-amber-500">{entry.alerts_medium}M</Badge>}
                  {entry.alerts_low > 0 && <Badge variant="outline" className="text-[10px] text-success">{entry.alerts_low}L</Badge>}
                </div>
                <p className="text-[10px] text-muted-foreground uppercase mt-1">{t('iprd.by_severity')}</p>
              </CardContent>
            </Card>
          </div>

          {/* Timestamps */}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <div className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {t('iprd.first_seen')} {new Date(entry.first_seen_at).toLocaleDateString(language, { day: '2-digit', month: 'short', year: 'numeric' })}
            </div>
            <div className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {t('iprd.last_activity')} {new Date(entry.last_seen_at).toLocaleDateString(language, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </div>
          </div>

          {/* Attack types */}
          <div>
            <h4 className="text-sm font-semibold mb-2">{t('iprd.detected_types')}</h4>
            <div className="flex flex-wrap gap-1.5">
              {entry.event_types.map(t => (
                <Badge key={t} variant="secondary" className="text-xs">
                  {formatEventType(t)}
                </Badge>
              ))}
            </div>
          </div>

          <Separator />

          {/* Alerts history */}
          <div>
            <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
              <FileWarning className="h-4 w-4 text-muted-foreground" />
              {t('iprd.history_heading').replace('{count}', String(ipAlerts.length))}
            </h4>
            {loadingAlerts ? (
              <div className="space-y-2">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-12" />)}
              </div>
            ) : ipAlerts.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">{t('iprd.no_alerts')}</p>
            ) : (
              <div className="space-y-1.5 max-h-[250px] overflow-y-auto pr-1">
                {ipAlerts.map(alert => (
                  <div
                    key={alert.event_uuid}
                    className="flex items-start gap-3 p-2.5 rounded-lg border border-border hover:bg-muted/30 transition-colors"
                  >
                    <div className={cn(
                      "mt-0.5 h-2 w-2 rounded-full shrink-0",
                      alert.severity === 'critical' ? "bg-destructive" :
                      alert.severity === 'high' ? "bg-warning" :
                      alert.severity === 'medium' ? "bg-amber-500" :
                      "bg-success"
                    )} />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">{alert.summary}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
                          {formatEventType(alert.event_type)}
                        </Badge>
                        <span className="text-[10px] text-muted-foreground">{alert.domain}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <Badge variant="outline" className={cn(
                        "text-[10px]",
                        alert.severity === 'critical' ? "text-destructive border-destructive/30" :
                        alert.severity === 'high' ? "text-warning border-warning/30" :
                        alert.severity === 'medium' ? "text-amber-500 border-amber-500/30" :
                        "text-success border-success/30"
                      )}>
                        {t(`acv.${alert.severity}`)}
                      </Badge>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        {new Date(alert.occurred_at).toLocaleDateString(language, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Separator />
          <div>
            <h4 className="text-sm font-semibold mb-3">{t('iprd.affected_domains')}</h4>
            
            {loadingStatus ? (
              <div className="space-y-2">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-10" />)}
              </div>
            ) : (
              <div className="space-y-2">
                {blockStatus.map(status => (
                  <div
                    key={status.site_id}
                    className={cn(
                      "flex items-center justify-between p-2.5 rounded-lg border",
                      status.is_blocked ? "bg-destructive/5 border-destructive/20" : "border-border"
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-sm font-medium">{status.domain}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {status.is_blocked ? (
                        <>
                          <Badge variant="outline" className="text-[10px] text-destructive border-destructive/30">
                            <Ban className="h-3 w-3 mr-1" />
                            {t('iprd.blocked_badge')}
                          </Badge>
                          {status.expires_at && (
                            <span className="text-[10px] text-muted-foreground">
                              {t('iprd.blocked_until').replace('{date}', new Date(status.expires_at).toLocaleDateString(language, { day: '2-digit', month: 'short' }))}
                            </span>
                          )}
                        </>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-success border-success/30">
                          <ShieldCheck className="h-3 w-3 mr-1" />
                          {t('iprd.not_blocked_badge')}
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
