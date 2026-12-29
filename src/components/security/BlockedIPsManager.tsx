import { BlockSyncBadge } from '@/components/mitigation/BlockSyncBadge';
import React, { useState, useEffect } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { BruteForceService, BlockedIP } from '@/services/BruteForceService';
import { Shield, MagnifyingGlass as Search, Clock, ArrowsClockwise as RefreshCw, Funnel as Filter, Lock, Prohibit as Ban, LockOpen as Unlock, Globe, CaretDown as ChevronDown, CaretRight as ChevronRight, StackSimple as Layers, PaperPlaneTilt as Send } from "@phosphor-icons/react";
import { useSites } from '@/hooks/useSites';
import { BlockIPForm } from './BlockIPForm';
import { useLanguage } from '@/contexts/LanguageContext';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { CloudflareBadge, CloudflareConfirmDialog } from '@/components/mitigation/CloudflareGuard';
import { targetOverlapsCloudflare } from '@/utils/cloudflareRanges';

interface GroupedIP {
  ip_address: string;
  entries: BlockedIP[];
  domains: string[];
}

export function BlockedIPsManager() {
  const [blockedIPs, setBlockedIPs] = useState<BlockedIP[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSite, setSelectedSite] = useState<string>('all');
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [unblockingAllIP, setUnblockingAllIP] = useState<string | null>(null);
  const [blockingAllId, setBlockingAllId] = useState<string | null>(null);
  const [showBlockDialog, setShowBlockDialog] = useState(false);
  const [expandedIPs, setExpandedIPs] = useState<Set<string>>(new Set());
  const [propagateDialog, setPropagateDialog] = useState<{ ip: string; reason: string; blockedSiteIds: string[] } | null>(null);
  const [propagateSelected, setPropagateSelected] = useState<Set<string>>(new Set());
  const [propagating, setPropagating] = useState(false);
  // A global or propagated block of a Cloudflare address waits for explicit confirmation.
  const [cloudflarePending, setCloudflarePending] = useState<{ ip: string; run: () => void } | null>(null);
  const withCloudflareConfirmation = (ip: string, run: (confirmCloudflare: boolean) => void) => {
    if (targetOverlapsCloudflare(ip)) setCloudflarePending({ ip, run: () => run(true) });
    else run(false);
  };
  const { toast } = useToast();
  const { t, language } = useLanguage();
  const { sites } = useSites();

  useEffect(() => {
    fetchBlockedIPs();

    // blocked_ips no está en la publicación realtime: polling ligero.
    const interval = setInterval(fetchBlockedIPs, 60_000);

    return () => { clearInterval(interval); };
  }, [selectedSite]);

  const fetchBlockedIPs = async () => {
    setLoading(true);
    try {
      const data = selectedSite === 'all'
        ? await BruteForceService.getAllBlockedIPs()
        : await BruteForceService.getBlockedIPs(selectedSite);
      const now = new Date();
      const active = data.filter(ip => {
        if (!ip.is_active) return false;
        if (ip.expires_at && new Date(ip.expires_at) < now) return false;
        return true;
      });
      setBlockedIPs(active);
    } catch (error) {
      console.error('Error fetching blocked IPs:', error);
      toast({ title: t('common.error'), description: t('bim.load_error'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleUnblock = async (blockedIpId: string, ipAddress: string) => {
    setUnblockingId(blockedIpId);
    try {
      await BruteForceService.unblockIP(blockedIpId);
      toast({ title: t('bip.unblocked'), description: t('bip.unblocked_desc', { ip: ipAddress }) });
      fetchBlockedIPs();
    } catch (error) {
      console.error('Error unblocking IP:', error);
      toast({ title: t('common.error'), description: t('bip.unblock_error'), variant: 'destructive' });
    } finally {
      setUnblockingId(null);
    }
  };

  const handleUnblockAll = async (ipAddress: string, entries: BlockedIP[]) => {
    setUnblockingAllIP(ipAddress);
    try {
      let successCount = 0;
      for (const entry of entries) {
        try {
          await BruteForceService.unblockIP(entry.id);
          successCount++;
        } catch (e) {
          console.error(`Error unblocking ${entry.id}:`, e);
        }
      }
      toast({
        title: t('bim.unblocked_all'),
        description: t('bim.unblocked_all_desc', { ip: ipAddress, ok: successCount, total: entries.length }),
      });
      fetchBlockedIPs();
    } catch (error) {
      toast({ title: t('common.error'), description: t('bip.unblock_error'), variant: 'destructive' });
    } finally {
      setUnblockingAllIP(null);
    }
  };

  const handleBlockInAllDomains = (ipAddress: string, currentSiteId: string, reason: string) => {
    if (!sites || sites.length <= 1) {
      toast({ title: t('common.info'), description: t('bim.only_one_domain') });
      return;
    }
    withCloudflareConfirmation(ipAddress, confirmCloudflare => { void blockInAllDomains(ipAddress, currentSiteId, reason, confirmCloudflare); });
  };

  const blockInAllDomains = async (ipAddress: string, currentSiteId: string, reason: string, confirmCloudflare: boolean) => {
    if (!sites) return;
    setBlockingAllId(ipAddress);
    try {
      const otherSites = sites.filter(s => s.id !== currentSiteId);
      await Promise.all(
        otherSites.map(site =>
          BruteForceService.blockIP(ipAddress, site.id, '24h', `[global] ${reason}`, { confirmCloudflare })
        )
      );
      toast({
        title: t('bim.blocked_all'),
        description: t('bim.blocked_more_desc', { ip: ipAddress, total: otherSites.length }),
      });
      fetchBlockedIPs();
    } catch (error: any) {
      toast({ title: t('common.error'), description: error.message || t('bim.block_all_error'), variant: 'destructive' });
    } finally {
      setBlockingAllId(null);
    }
  };

  const openPropagateDialog = (ipAddress: string, reason: string, entries: BlockedIP[]) => {
    const blockedSiteIds = entries.map(e => e.site_id);
    setPropagateDialog({ ip: ipAddress, reason, blockedSiteIds });
    setPropagateSelected(new Set());
  };

  const handlePropagate = () => {
    if (!propagateDialog || propagateSelected.size === 0) return;
    withCloudflareConfirmation(propagateDialog.ip, confirmCloudflare => { void propagate(confirmCloudflare); });
  };

  const propagate = async (confirmCloudflare: boolean) => {
    if (!propagateDialog || propagateSelected.size === 0) return;
    setPropagating(true);
    try {
      const selectedSites = Array.from(propagateSelected);
      await Promise.all(
        selectedSites.map(siteId =>
          BruteForceService.blockIP(propagateDialog.ip, siteId, '24h', `[propagated] ${propagateDialog.reason}`, { confirmCloudflare })
        )
      );
      toast({
        title: t('bim.propagated'),
        description: t('bim.blocked_more_desc', { ip: propagateDialog.ip, total: selectedSites.length }),
      });
      setPropagateDialog(null);
      fetchBlockedIPs();
    } catch (error: any) {
      toast({ title: t('common.error'), description: error.message || t('bim.propagate_error'), variant: 'destructive' });
    } finally {
      setPropagating(false);
    }
  };

  const togglePropagateSelect = (siteId: string) => {
    setPropagateSelected(prev => {
      const next = new Set(prev);
      if (next.has(siteId)) next.delete(siteId); else next.add(siteId);
      return next;
    });
  };

  const togglePropagateSelectAll = () => {
    if (!propagateDialog || !sites) return;
    const availableSites = sites.filter(s => !propagateDialog.blockedSiteIds.includes(s.id));
    if (propagateSelected.size === availableSites.length) {
      setPropagateSelected(new Set());
    } else {
      setPropagateSelected(new Set(availableSites.map(s => s.id)));
    }
  };

  const filteredIPs = blockedIPs.filter(ip =>
    ip.ip_address.includes(searchTerm) ||
    ip.reason.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Group IPs by address
  const groupedIPs: GroupedIP[] = React.useMemo(() => {
    const map = new Map<string, BlockedIP[]>();
    filteredIPs.forEach(ip => {
      const existing = map.get(ip.ip_address) || [];
      existing.push(ip);
      map.set(ip.ip_address, existing);
    });
    return Array.from(map.entries()).map(([ip_address, entries]) => ({
      ip_address,
      entries,
      domains: entries.map(e => {
        const site = sites?.find(s => s.id === e.site_id);
        return site?.domain || t('bim.unknown_domain');
      }),
    }));
  }, [filteredIPs, sites]);

  const permanentCount = filteredIPs.filter(ip => !ip.expires_at).length;
  const temporalCount = filteredIPs.filter(ip => ip.expires_at).length;

  const getTimeRemaining = (expiresAt: string | null) => {
    if (!expiresAt) return null;
    const diff = new Date(expiresAt).getTime() - Date.now();
    if (diff <= 0) return t('bim.expired');
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    if (hours > 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  };

  const formatDate = (dateStr: string) =>
    new Intl.DateTimeFormat(language, {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    }).format(new Date(dateStr));

  const formatExpiration = (expiresAt: string | null) => {
    if (!expiresAt) return null;
    return new Intl.DateTimeFormat(language, {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    }).format(new Date(expiresAt));
  };

  const toggleExpanded = (ip: string) => {
    setExpandedIPs(prev => {
      const next = new Set(prev);
      if (next.has(ip)) next.delete(ip); else next.add(ip);
      return next;
    });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h2 className="sr-only">{t('bim.live_title')}</h2>
          <Badge variant="outline" className="font-mono text-xs">
            {t('bim.ips_blocks_summary').replace('{ipCount}', String(groupedIPs.length)).replace('{blockCount}', String(filteredIPs.length))}
          </Badge>
        </div>

        <div className="flex gap-2">
          <Dialog open={showBlockDialog} onOpenChange={setShowBlockDialog}>
            <DialogTrigger asChild>
              <Button variant="destructive" size="sm">
                <Ban className="h-4 w-4 mr-2" />
                {t('bim.block_new')}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Ban className="h-5 w-5 text-destructive" />
                  {t('bim.block_new')}
                </DialogTitle>
              </DialogHeader>
              <BlockIPForm 
                sites={sites} 
                onBlocked={() => {
                  fetchBlockedIPs();
                  setShowBlockDialog(false);
                }} 
              />
            </DialogContent>
          </Dialog>

          <Button onClick={fetchBlockedIPs} disabled={loading} variant="outline" size="sm">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-2xl font-bold">{filteredIPs.length}</div>
              <div className="text-xs text-muted-foreground">{t('bim.total_blocked')}</div>
            </div>
            <Shield className="h-8 w-8 text-destructive/20" />
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-2xl font-bold">{temporalCount}</div>
              <div className="text-xs text-muted-foreground">{t('bim.temporal')}</div>
            </div>
            <Clock className="h-8 w-8 text-amber-500/20" />
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-2xl font-bold">{permanentCount}</div>
              <div className="text-xs text-muted-foreground">{t('bim.permanent')}</div>
            </div>
            <Lock className="h-8 w-8 text-primary/20" />
          </div>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t('bim.search_placeholder')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 h-9"
          />
        </div>
        <div className="flex items-center gap-2">
          <Filter className="h-4 w-4 text-muted-foreground shrink-0" />
          <Select value={selectedSite} onValueChange={setSelectedSite}>
            <SelectTrigger className="w-52 h-9">
              <SelectValue placeholder={t('bim.all_domains')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('bim.all_domains')}</SelectItem>
              {sites?.map(site => (
                <SelectItem key={site.id} value={site.id}>{site.domain}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Table */}
      <Card>
        <div className="border-b px-4 py-3 flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
          </span>
          <span className="text-sm font-medium">{t('bim.realtime')}</span>
          <span className="text-xs text-muted-foreground">· {t('bim.auto_update')}</span>
        </div>

        {loading ? (
          <LoadingSpinner message={t('bim.loading')} />
        ) : groupedIPs.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <Shield className="h-10 w-10 mx-auto mb-3 opacity-20" />
            <p className="font-medium">{t('bim.no_active')}</p>
            {searchTerm && <p className="text-xs mt-1">{t('bim.no_results')}</p>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8"></TableHead>
                  <TableHead>{t('bim.ip_col')}</TableHead>
                  <TableHead>{t('bim.domains_col')}</TableHead>
                  <TableHead>{t('bim.block_date')}</TableHead>
                  <TableHead>{t('bim.expires_col')}</TableHead>
                  <TableHead>{t('bim.reason_col')}</TableHead>
                  <TableHead className="text-center">{t('bim.propagation')}</TableHead>
                  <TableHead className="text-right">{t('bim.actions_col')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groupedIPs.map((group) => {
                  const isMulti = group.entries.length > 1;
                  const isExpanded = expandedIPs.has(group.ip_address);
                  const firstEntry = group.entries[0];
                  const totalDomains = sites?.length || 1;
                  const isBlockedInAll = group.entries.length >= totalDomains;

                  return (
                    <React.Fragment key={group.ip_address}>
                      {/* Main row */}
                      <TableRow className={isMulti ? 'cursor-pointer hover:bg-muted/50' : ''} onClick={isMulti ? () => toggleExpanded(group.ip_address) : undefined}>
                        <TableCell className="w-8 px-2">
                          {isMulti ? (
                            isExpanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />
                          ) : null}
                        </TableCell>

                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-sm">{group.ip_address}</span>
                            <CloudflareBadge ip={group.ip_address} />
                          </div>
                        </TableCell>

                        <TableCell>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {isMulti ? (
                              <>
                                <Badge variant="secondary" className="text-[10px] px-1.5 py-0 gap-1">
                                  <Layers className="h-3 w-3" />
                                  {t('bim.sites_count').replace('{count}', String(group.entries.length))}
                                </Badge>
                                {group.domains.slice(0, 2).map((d, i) => (
                                  <Badge key={i} variant="outline" className="text-[10px] px-1.5 py-0">{d}</Badge>
                                ))}
                                {group.domains.length > 2 && (
                                  <Badge variant="outline" className="text-[10px] px-1.5 py-0">+{group.domains.length - 2}</Badge>
                                )}
                              </>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                                <span className="text-sm">{group.domains[0]}</span>
                              </div>
                            )}
                          </div>
                        </TableCell>

                        <TableCell>
                          <span className="text-sm">{formatDate(firstEntry.blocked_at)}</span>
                        </TableCell>

                        <TableCell>
                          {firstEntry.expires_at ? (
                            <div className="flex items-center gap-1.5">
                              <Clock className="h-3.5 w-3.5 text-amber-500" />
                              <span className="text-sm">{getTimeRemaining(firstEntry.expires_at)}</span>
                            </div>
                          ) : (
                            <Badge variant="outline" className="text-xs gap-1">
                              <Lock className="h-2.5 w-2.5" />
                              {t('bim.permanent_single')}
                            </Badge>
                          )}
                        </TableCell>

                        <TableCell>
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="text-sm text-muted-foreground truncate block max-w-[200px] cursor-help">
                                  {firstEntry.reason.replace(/\[plugin\]\s*/i, '').replace(/\[global\]\s*/i, '').replace(/\[Cross-Site Auto-Block\]\s*/i, '')}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="top" className="max-w-xs">
                                {firstEntry.reason}
                                <BlockSyncBadge status={group.entries.some(e => e.sync_status === 'pending') ? 'pending' : group.entries.every(e => e.sync_status === 'applied') ? 'applied' : 'unknown'} />
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        </TableCell>

                        {/* Propagation column */}
                        <TableCell className="text-center" onClick={e => e.stopPropagation()}>
                          {!isBlockedInAll && sites && sites.length > 1 ? (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    onClick={() => openPropagateDialog(group.ip_address, firstEntry.reason, group.entries)}
                                    variant="outline"
                                    size="sm"
                                    className="h-8 px-2"
                                  >
                                    <Send className="h-3.5 w-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{t('bim.propagate')}</TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          ) : (
                            <Badge variant="secondary" className="text-[10px]">{t('bim.all_label')}</Badge>
                          )}
                        </TableCell>

                        <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-1">

                            {/* Unblock all (for multi-site) */}
                            {isMulti ? (
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      onClick={() => handleUnblockAll(group.ip_address, group.entries)}
                                      disabled={unblockingAllIP === group.ip_address}
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 px-2 text-muted-foreground hover:text-foreground"
                                    >
                                      {unblockingAllIP === group.ip_address ? (
                                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Unlock className="h-3.5 w-3.5" />
                                      )}
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>{t('bim.unblock_all_count').replace('{count}', String(group.entries.length))}</TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            ) : (
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      onClick={() => handleUnblock(firstEntry.id, group.ip_address)}
                                      disabled={unblockingId === firstEntry.id}
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 px-2 text-muted-foreground hover:text-foreground"
                                    >
                                      {unblockingId === firstEntry.id ? (
                                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Unlock className="h-3.5 w-3.5" />
                                      )}
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>{t('bim.unblock_ip')}</TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>

                      {/* Expanded sub-rows for multi-site blocks */}
                      {isMulti && isExpanded && group.entries.map((entry) => {
                        const site = sites?.find(s => s.id === entry.site_id);
                        return (
                          <TableRow key={entry.id} className="bg-muted/30">
                            <TableCell className="w-8 px-2" />
                            <TableCell>
                              <span className="text-xs text-muted-foreground font-mono pl-4">└─</span>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1.5">
                                <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                                <span className="text-sm">{site?.domain || t('bim.unknown_domain')}</span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <span className="text-sm">{formatDate(entry.blocked_at)}</span>
                            </TableCell>
                            <TableCell>
                              {entry.expires_at ? (
                                <div className="flex items-center gap-1.5">
                                  <Clock className="h-3.5 w-3.5 text-amber-500" />
                                  <span className="text-sm">{getTimeRemaining(entry.expires_at)}</span>
                                </div>
                              ) : (
                                <Badge variant="outline" className="text-xs gap-1">
                                  <Lock className="h-2.5 w-2.5" />
                                  {t('bim.permanent_single')}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell>
                              <span className="text-xs text-muted-foreground truncate block max-w-[200px]">
                                {entry.reason.replace(/\[plugin\]\s*/i, '').replace(/\[global\]\s*/i, '').replace(/\[Cross-Site Auto-Block\]\s*/i, '')}
                              </span>
                            </TableCell>
                            <TableCell /> {/* Propagation - empty for sub-rows */}
                            <TableCell className="text-right">
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      onClick={() => handleUnblock(entry.id, entry.ip_address)}
                                      disabled={unblockingId === entry.id}
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 px-2 text-muted-foreground hover:text-foreground"
                                    >
                                      {unblockingId === entry.id ? (
                                        <RefreshCw className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Unlock className="h-3 w-3" />
                                      )}
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>{t('bim.unblock_in_domain').replace('{domain}', site?.domain || '')}</TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      <CloudflareConfirmDialog
        open={cloudflarePending !== null}
        targets={cloudflarePending ? [cloudflarePending.ip] : []}
        onCancel={() => setCloudflarePending(null)}
        onConfirm={() => { const pending = cloudflarePending; setCloudflarePending(null); pending?.run(); }}
      />

      {/* Propagation Dialog */}
      <Dialog open={!!propagateDialog} onOpenChange={(open) => { if (!open) setPropagateDialog(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="h-5 w-5 text-destructive" />
              {t('bim.propagate_title')}
            </DialogTitle>
          </DialogHeader>

          {propagateDialog && (
            <div className="space-y-4">
              <div className="p-3 bg-muted rounded-lg">
                <div className="text-sm text-muted-foreground">{t('bim.ip_to_propagate')}</div>
                <div className="font-mono font-semibold">{propagateDialog.ip}</div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{t('bim.select_sites')}</span>
                  {sites && sites.filter(s => !propagateDialog.blockedSiteIds.includes(s.id)).length > 0 && (
                    <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={togglePropagateSelectAll}>
                      {propagateSelected.size === sites.filter(s => !propagateDialog.blockedSiteIds.includes(s.id)).length
                        ? t('bim.deselect_all')
                        : t('bim.select_all')}
                    </Button>
                  )}
                </div>

                <div className="space-y-1 max-h-60 overflow-y-auto border rounded-lg p-2">
                  {sites?.map(site => {
                    const isAlreadyBlocked = propagateDialog.blockedSiteIds.includes(site.id);
                    const isSelected = propagateSelected.has(site.id);
                    return (
                      <label
                        key={site.id}
                        className={`flex items-center gap-3 p-2 rounded-md transition-colors ${
                          isAlreadyBlocked
                            ? 'opacity-50 cursor-not-allowed'
                            : 'hover:bg-muted cursor-pointer'
                        }`}
                      >
                        <Checkbox
                          checked={isAlreadyBlocked || isSelected}
                          disabled={isAlreadyBlocked}
                          onCheckedChange={() => {
                            if (!isAlreadyBlocked) togglePropagateSelect(site.id);
                          }}
                        />
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <Globe className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                          <span className="text-sm truncate">{site.domain}</span>
                        </div>
                        {isAlreadyBlocked && (
                          <Badge variant="secondary" className="text-[10px] shrink-0">{t('bim.already_blocked')}</Badge>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setPropagateDialog(null)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="destructive"
                  onClick={handlePropagate}
                  disabled={propagateSelected.size === 0 || propagating}
                >
                  {propagating ? (
                    <>
                      <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                      {t('bim.propagating')}
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4 mr-2" />
                      {t('bim.block_in_n_sites').replace('{count}', String(propagateSelected.size))}
                    </>
                  )}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
