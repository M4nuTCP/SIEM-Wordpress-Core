import { BlockSyncBadge } from './BlockSyncBadge';
import { useState, useEffect } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { MitigationService } from '@/services/MitigationService';
import { BlockedIPExtended, PluginBlockedIP, BlockOrigin } from '@/types/mitigation';
import { ArrowsClockwise as RefreshCw, LockOpen as Unlock, Globe, Clock, WarningCircle as AlertCircle, Prohibit as Ban, Plug, Monitor } from "@phosphor-icons/react";
import { useToast } from '@/hooks/use-toast';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ManualIPBlockDialog } from './ManualIPBlockDialog';
import { CloudflareBadge } from './CloudflareGuard';
import { useLanguage } from '@/contexts/LanguageContext';

interface BlockedIPsPanelProps {
  onRefresh: () => void;
  siteId?: string;
}

type UnifiedBlockedIP = BlockedIPExtended & {source: 'siem' | 'plugin';origin: BlockOrigin;};

function OriginBadge({ origin }: {origin: BlockOrigin;}) {
  const { t } = useLanguage();
  const isPlugin = origin === 'plugin_manual' || origin === 'plugin_automatic';
  const isSiem = origin === 'siem_manual' || origin === 'siem_global';

  if (isPlugin) {
    return (
      <Badge variant="outline" className="border-blue-500/30 text-blue-600 dark:text-blue-400 bg-blue-500/10 gap-1">
        <Plug className="h-3 w-3" />
        {t('bip_dom.plugin_badge')}
      </Badge>);
  }

  if (isSiem) {
    return (
      <Badge variant="outline" className="border-primary/30 text-primary bg-primary/10 gap-1">
        <Monitor className="h-3 w-3" />
        {t('bip_dom.siem_badge')}
      </Badge>);
  }

  return <Badge variant="secondary">{t('bip_dom.unknown_badge')}</Badge>;
}

function classifySiemOrigin(ip: BlockedIPExtended): BlockOrigin {
  const reason = (ip.reason || '').toLowerCase();
  const pluginTypedMatch = reason.match(/\[plugin:(manual|automatic)\]/);
  if (pluginTypedMatch) {
    return pluginTypedMatch[1] === 'automatic' ? 'plugin_automatic' : 'plugin_manual';
  }
  if (reason.includes('[plugin]')) {
    const pluginReason = reason.replace('[plugin]', '').trim();
    if (pluginReason.includes('auto') || pluginReason.includes('rule') || pluginReason.includes('regla') || pluginReason.includes('automát')) {
      return 'plugin_automatic';
    }
    return 'plugin_manual';
  }
  if (ip.blocked_automatically || reason.includes('auto_blocked') || reason.includes('auto-block') || reason.includes('automatically blocked') || reason.includes('auto blocked')) {
    return 'plugin_automatic';
  }
  if (reason.includes('[global]') || reason.includes('global')) {
    return 'siem_global';
  }
  return 'siem_manual';
}

function classifyPluginOrigin(pIP: PluginBlockedIP): BlockOrigin {
  if (pIP.type === 'automatic') return 'plugin_automatic';
  if (pIP.type === 'manual') return 'plugin_manual';
  const reason = (pIP.reason || '').toLowerCase();
  if (reason.includes('rule') || reason.includes('auto') || reason.includes('regla') || reason.includes('automát')) {
    return 'plugin_automatic';
  }
  return 'plugin_manual';
}

export function BlockedIPsPanel({ onRefresh, siteId }: BlockedIPsPanelProps) {
  const [blockedIPs, setBlockedIPs] = useState<UnifiedBlockedIP[]>([]);
  const [loading, setLoading] = useState(true);
  const [showManualBlockDialog, setShowManualBlockDialog] = useState(false);
  const [selectedIPs, setSelectedIPs] = useState<Set<string>>(new Set());
  const [bulkUnblocking, setBulkUnblocking] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const { toast } = useToast();
  const { t, language } = useLanguage();

  const loadBlockedIPs = async () => {
    setLoading(true);
    try {
      const ips = await MitigationService.getBlockedIPs();
      const now = new Date();
      const filteredSiemIPs: UnifiedBlockedIP[] = (siteId ?
      ips.filter((ip) => ip.site_id === siteId) :
      ips).
      filter((ip) => {
        if (!ip.is_active) return false;
        if (ip.expires_at && new Date(ip.expires_at) < now) return false;
        return true;
      }).map((ip) => ({ ...ip, source: 'siem' as const, origin: classifySiemOrigin(ip) }));

      let pluginIPs: UnifiedBlockedIP[] = [];
      if (siteId) {
        const pluginData = await MitigationService.getPluginBlockedIPs(siteId);

        pluginIPs = pluginData.map((pIP: PluginBlockedIP) => ({
          id: `plugin-${pIP.ip}`,
          ip_address: pIP.ip,
          site_id: siteId,
          reason: pIP.reason || t('bip_dom.plugin_default_reason'),
          block_duration: 'plugin',
          blocked_at: pIP.blocked_at || new Date().toISOString(),
          expires_at: pIP.expires_at || null,
          is_active: true,
          blocked_automatically: pIP.type === 'automatic',
          source: 'plugin' as const,
          origin: classifyPluginOrigin(pIP)
        }));

        const siemIPSet = new Set(filteredSiemIPs.map((ip) => ip.ip_address));
        pluginIPs = pluginIPs.filter((ip) => !siemIPSet.has(ip.ip_address));
      }

      setBlockedIPs([...filteredSiemIPs, ...pluginIPs]);
      setSelectedIPs(new Set()); // Clear selection on refresh
    } catch (error) {
      console.error('Error loading blocked IPs:', error);
      toast({
        title: t('common.error'),
        description: t('bip_dom.load_error'),
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBlockedIPs();

    // Ni blocked_ips ni site_configurations están en la publicación realtime:
    // se consultan con un polling ligero.
    const interval = setInterval(loadBlockedIPs, 60_000);

    return () => { clearInterval(interval); };
  }, [siteId]);

  const handleUnblock = async (blocked: UnifiedBlockedIP) => {
    setUnblockingId(blocked.id);
    try {
      if (blocked.source === 'plugin') {
        await MitigationService.unblockIP(blocked.id, {
          source: 'plugin',
          siteId: blocked.site_id || siteId,
          ipAddress: blocked.ip_address
        });
      } else {
        await MitigationService.unblockIP(blocked.id);
      }
      toast({ title: t('bip.unblocked'), description: t('bip.unblocked_desc', { ip: blocked.ip_address }) });
      loadBlockedIPs();
      onRefresh();
    } catch (error: any) {
      toast({ title: t('common.error'), description: error?.message || t('bip.unblock_error'), variant: 'destructive' });
    } finally {
      setUnblockingId(null);
    }
  };

  const handleBulkUnblock = async () => {
    if (selectedIPs.size === 0) return;
    setBulkUnblocking(true);
    const toUnblock = blockedIPs.filter((ip) => selectedIPs.has(ip.id));
    let successCount = 0;
    let errorCount = 0;

    for (const blocked of toUnblock) {
      try {
        if (blocked.source === 'plugin') {
          await MitigationService.unblockIP(blocked.id, {
            source: 'plugin',
            siteId: blocked.site_id || siteId,
            ipAddress: blocked.ip_address
          });
        } else {
          await MitigationService.unblockIP(blocked.id);
        }
        successCount++;
      } catch (error) {
        errorCount++;
        console.error(`Error unblocking ${blocked.ip_address}:`, error);
      }
    }

    setBulkUnblocking(false);
    setSelectedIPs(new Set());

    if (successCount > 0) {
      toast({
        title: t('bip.bulk_done'),
        description: errorCount > 0 ?
          t('bip.bulk_done_errors', { ok: successCount, errors: errorCount }) :
          t('bip.bulk_done_desc', { ok: successCount })
      });
    }
    if (errorCount > 0 && successCount === 0) {
      toast({ title: t('common.error'), description: t('bip.bulk_error'), variant: 'destructive' });
    }

    loadBlockedIPs();
    onRefresh();
  };

  const toggleIPSelection = (id: string) => {
    setSelectedIPs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIPs.size === blockedIPs.length) {
      setSelectedIPs(new Set());
    } else {
      setSelectedIPs(new Set(blockedIPs.map((ip) => ip.id)));
    }
  };

  const getTimeRemaining = (expiresAt: string | null) => {
    if (!expiresAt) return t('bip.permanent');
    const expires = new Date(expiresAt);
    const now = new Date();
    if (expires < now) return t('bip.expired');
    const diffMs = expires.getTime() - now.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays > 0) return `${diffDays}d ${diffHours % 24}h`;
    if (diffHours > 0) return `${diffHours}h ${diffMins % 60}m`;
    return `${diffMins}m`;
  };

  const siemCount = blockedIPs.filter((ip) => ip.source === 'siem').length;
  const pluginCount = blockedIPs.filter((ip) => ip.source === 'plugin').length;
  const allSelected = blockedIPs.length > 0 && selectedIPs.size === blockedIPs.length;
  const someSelected = selectedIPs.size > 0 && selectedIPs.size < blockedIPs.length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <Card className="p-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold">{t('bip.active_title')}</h3>
            <p className="text-sm text-muted-foreground mt-1">
              {t('bip.active_count', { total: blockedIPs.length })}
              {siemCount > 0 && pluginCount > 0 &&
              <span> ({siemCount} SIEM · {pluginCount} Plugin)</span>
              }
            </p>
          </div>
          <div className="flex gap-2">
            <Button onClick={loadBlockedIPs} variant="outline" size="icon" disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Button onClick={() => setShowManualBlockDialog(true)} variant="default" size="sm">
              <Ban className="h-4 w-4 mr-2" />
              {t('bip.block_ip')}
            </Button>
          </div>
        </div>
      </Card>

      {/* Bulk Actions Bar */}
      {selectedIPs.size > 0 && (
        <Card className="p-3 border-destructive/30 bg-destructive/5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">
              {t('bip.selected', { total: selectedIPs.size })}
            </p>
            <div className="flex gap-2">
              <Button
                onClick={() => setSelectedIPs(new Set())}
                variant="ghost"
                size="sm"
              >
                {t('bip.deselect')}
              </Button>
              <Button
                onClick={handleBulkUnblock}
                variant="destructive"
                size="sm"
                disabled={bulkUnblocking}
              >
                <Unlock className="h-4 w-4 mr-2" />
                {bulkUnblocking ? t('bip.unblocking') : t('bip.unblock_n', { total: selectedIPs.size })}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Blocked IPs Table */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                  onCheckedChange={toggleSelectAll}
                  disabled={blockedIPs.length === 0}
                  aria-label={t('bim.select_all')}
                />
              </TableHead>
              <TableHead>{t('bip.ip_address_label')}</TableHead>
              <TableHead>{t('bim.reason_col')}</TableHead>
              <TableHead>{t('bim.block_date')}</TableHead>
              <TableHead>{t('bim.expires_col')}</TableHead>
              <TableHead>{t('bip.origin')}</TableHead>
              <TableHead className="text-right">{t('bim.actions_col')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {blockedIPs.length === 0 ?
            <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                  {t('bip.empty')}
                </TableCell>
              </TableRow> :

            blockedIPs.map((blocked) =>
            <TableRow key={blocked.id} className={selectedIPs.has(blocked.id) ? 'bg-muted/50' : ''}>
                  <TableCell>
                    <Checkbox
                      checked={selectedIPs.has(blocked.id)}
                      onCheckedChange={() => toggleIPSelection(blocked.id)}
                      aria-label={t('bip.select_ip', { ip: blocked.ip_address })}
                    />
                  </TableCell>
                  <TableCell className="font-mono font-medium">
                    <div className="flex items-center gap-2">
                      <Globe className="h-4 w-4 text-muted-foreground" />
                      {blocked.ip_address}
                      <CloudflareBadge ip={blocked.ip_address} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-start gap-2 max-w-xs">
                      <AlertCircle className="h-4 w-4 text-muted-foreground mt-0.5 flex-shrink-0" />
                      <span className="text-sm">{blocked.reason.replace(/\[plugin(?::[\w]+)?\]\s*/i, '').replace(/\[global\]\s*/i, '')}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="text-sm">
                        {new Date(blocked.blocked_at).toLocaleDateString(language, { day: '2-digit', month: 'short', year: 'numeric' })}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {new Date(blocked.blocked_at).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm">{getTimeRemaining(blocked.expires_at)}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <OriginBadge origin={blocked.origin} />
                    <BlockSyncBadge status={blocked.sync_status} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button onClick={() => handleUnblock(blocked)} variant="ghost" size="sm" disabled={unblockingId === blocked.id}>
                      {unblockingId === blocked.id ? (
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <Unlock className="h-4 w-4 mr-2" />
                      )}
                      {unblockingId === blocked.id ? t('bip.unblocking') : t('bip.unblock')}
                    </Button>
                  </TableCell>
                </TableRow>
            )
            }
          </TableBody>
        </Table>
      </Card>

      <ManualIPBlockDialog
        open={showManualBlockDialog}
        onOpenChange={setShowManualBlockDialog}
        onSuccess={async () => {
          loadBlockedIPs();
          onRefresh();
          if (siteId) {
            try {
              await MitigationService.pushToPlugin(siteId, 'push_full_config');
              toast({ title: t('bip.synced'), description: t('bip.pushed_desc') });
            } catch (err: any) {
              console.error('Push to plugin failed:', err);
              toast({ title: t('bip.push_failed'), description: t('bip.push_failed_desc'), variant: 'destructive' });
            }
          }
        }} />

    </div>);

}
