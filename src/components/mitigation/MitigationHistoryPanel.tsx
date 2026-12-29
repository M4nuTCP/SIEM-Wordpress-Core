import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { Shield, ShieldSlash as ShieldOff, Calendar as CalendarIcon, Funnel as Filter, ArrowsClockwise as RefreshCw, Clock, User, WarningCircle as AlertCircle, Globe, Info, CaretDown as ChevronDown, CaretUp as ChevronUp, MagnifyingGlass as Search } from "@phosphor-icons/react";
import { Badge } from '@/components/ui/badge';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { format, subMonths, formatDistanceToNow } from 'date-fns';
import { es, enUS } from 'date-fns/locale';
import { isAutomaticBlockReason } from '@/utils/blockReason';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useLanguage } from '@/contexts/LanguageContext';

interface MitigationLog {
  id: string;
  action: string;
  ip_address: string;
  duration: string | null;
  duration_seconds: number | null;
  alert_id: string | null;
  site_id: string | null;
  executed_by: string | null;
  created_at: string;
  details: any;
  executor_name?: string;
  site_domain?: string;
}

interface MitigationHistoryPanelProps {
  siteId?: string;
}

export function MitigationHistoryPanel({ siteId }: MitigationHistoryPanelProps) {
  const [logs, setLogs] = useState<MitigationLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [dateFrom, setDateFrom] = useState<Date | undefined>(subMonths(new Date(), 1));
  const [dateTo, setDateTo] = useState<Date | undefined>(new Date());
  const [userNames, setUserNames] = useState<Record<string, string>>({});
  const [siteDomains, setSiteDomains] = useState<Record<string, string>>({});
  const [expandedLog, setExpandedLog] = useState<string | null>(null);
  const [searchIP, setSearchIP] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const { toast } = useToast();
  const { t, language } = useLanguage();
  const dateLocale = language === 'es' ? es : enUS;

  useEffect(() => {
    loadLogs();
  }, [siteId]);

  const loadLogs = async () => {
    setLoading(true);
    try {
      const isoFrom = dateFrom ? dateFrom.toISOString() : undefined;
      const end = dateTo ? new Date(dateTo) : undefined;
      if (end) end.setHours(23, 59, 59, 999);
      const isoTo = end ? end.toISOString() : undefined;

      let logsQuery = supabase
        .from('mitigation_logs')
        .select('*')
        .order('created_at', { ascending: false });
      if (siteId) logsQuery = logsQuery.eq('site_id', siteId);
      if (isoFrom) logsQuery = logsQuery.gte('created_at', isoFrom);
      if (isoTo) logsQuery = logsQuery.lte('created_at', isoTo);

      let blockedQuery = supabase.from('blocked_ips').select('*');
      if (siteId) blockedQuery = blockedQuery.eq('site_id', siteId);
      if (isoFrom) blockedQuery = blockedQuery.gte('blocked_at', isoFrom);
      if (isoTo) blockedQuery = blockedQuery.lte('blocked_at', isoTo);

      let unblockedQuery = supabase.from('blocked_ips').select('*').eq('is_active', false);
      if (siteId) unblockedQuery = unblockedQuery.eq('site_id', siteId);
      if (isoFrom) unblockedQuery = unblockedQuery.gte('updated_at', isoFrom);
      if (isoTo) unblockedQuery = unblockedQuery.lte('updated_at', isoTo);

      const [logsRes, blockedRes, unblockedRes] = await Promise.all([
        logsQuery.limit(500),
        blockedQuery.limit(500),
        unblockedQuery.limit(500),
      ]);

      if (logsRes.error) throw logsRes.error;
      if (blockedRes.error) throw blockedRes.error;
      if (unblockedRes.error) throw unblockedRes.error;

      const ml = (logsRes.data || []).map((log: any) => ({
        ...log,
        ip_address: String(log.ip_address),
      }));

      const blocked = (blockedRes.data || []).map((b: any) => ({
        id: `blocked:${b.id}`,
        action: 'blocked',
        ip_address: String(b.ip_address),
        duration: b.block_duration ?? null,
        duration_seconds: b.duration_seconds ?? null,
        alert_id: b.alert_id ?? null,
        site_id: b.site_id ?? null,
        executed_by: b.blocked_by_user_id ?? null,
        created_at: b.blocked_at,
        details: { 
          source: 'blocked_ips',
          reason: b.reason,
          expires_at: b.expires_at,
        },
      } as MitigationLog));

      const unblocked = (unblockedRes.data || []).map((b: any) => ({
        id: `unblocked:${b.id}:${b.updated_at}`,
        action: 'unblocked',
        ip_address: String(b.ip_address),
        duration: b.block_duration ?? null,
        duration_seconds: b.duration_seconds ?? null,
        alert_id: b.alert_id ?? null,
        site_id: b.site_id ?? null,
        executed_by: b.blocked_by_user_id ?? null,
        created_at: b.updated_at,
        details: { 
          source: 'blocked_ips',
          reason: b.unblock_reason,
          original_reason: b.reason,
        },
      } as MitigationLog));

      // Deduplicate: blocked_ips are canonical, remove mitigation_logs that match same IP+site within 60s
      const blockedIpKeys = new Set<string>();
      [...blocked, ...unblocked].forEach(entry => {
        const ts = new Date(entry.created_at).getTime();
        blockedIpKeys.add(`${entry.ip_address}:${entry.site_id}:${Math.floor(ts / 60000)}`);
      });

      const dedupedMl = ml.filter((log: MitigationLog) => {
        const ts = new Date(log.created_at).getTime();
        return !blockedIpKeys.has(`${log.ip_address}:${log.site_id}:${Math.floor(ts / 60000)}`);
      });

      const combined = [...dedupedMl, ...blocked, ...unblocked].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Get unique user IDs and site IDs
      const userIds = [...new Set(
        combined
          .map(log => log.executed_by)
          .filter(id => id && id !== 'auto-mitigation-system' && id.includes('-'))
      )];

      const siteIds = [...new Set(
        combined.map(log => log.site_id).filter(Boolean)
      )] as string[];

      // Fetch user names and site domains in parallel
      const promises: Promise<any>[] = [];
      
      const profilesRes = userIds.length > 0
        ? await supabase.from('profiles').select('user_id, full_name, email').in('user_id', userIds)
        : { data: [] };

      const sitesRes = siteIds.length > 0
        ? await supabase.from('sites').select('id, domain').in('id', siteIds)
        : { data: [] };

      const names: Record<string, string> = {};
      (profilesRes.data || []).forEach((p: any) => {
        names[p.user_id] = p.full_name || p.email || t('mhp.executor.user');
      });
      setUserNames(names);

      const domains: Record<string, string> = {};
      (sitesRes.data || []).forEach((s: any) => {
        domains[s.id] = s.domain;
      });
      setSiteDomains(domains);

      setLogs(combined);
    } catch (error) {
      console.error('Error loading mitigation logs:', error);
      toast({
        title: t('common.error'),
        description: t('mhp.load_error'),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleFilter = () => loadLogs();

  const handleReset = () => {
    setDateFrom(subMonths(new Date(), 1));
    setDateTo(new Date());
    setSearchIP('');
    setActionFilter('all');
    setTimeout(() => loadLogs(), 100);
  };

  const getExecutorName = (log: MitigationLog) => {
    const executedBy = log.executed_by;
    if (executedBy === 'auto-mitigation-system') return t('mhp.executor.auto_system');

    const reason = typeof log.details === 'object' && log.details !== null
      ? (log.details as any).reason
      : null;

    if (isAutomaticBlockReason(reason)) {
      return t('mhp.executor.plugin_auto');
    }

    if (!executedBy) return t('mhp.executor.auto_system');

    if (executedBy.includes('-')) {
      return userNames[executedBy] || t('mhp.executor.user');
    }

    return t('mhp.executor.user');
  };

  const getActionConfig = (action: string) => {
    const isBlocked = action === 'ip_blocked' || action === 'blocked';
    return {
      isBlocked,
      icon: isBlocked ? Shield : ShieldOff,
      label: isBlocked ? t('mhp.action.blocked') : t('mhp.action.unblocked'),
      color: isBlocked ? 'text-red-500' : 'text-emerald-500',
      bgColor: isBlocked ? 'bg-red-500/10 border-red-500/20' : 'bg-emerald-500/10 border-emerald-500/20',
      badgeVariant: isBlocked ? 'destructive' as const : 'default' as const,
      badgeClass: isBlocked ? '' : 'bg-emerald-600 hover:bg-emerald-700 text-white',
      dotColor: isBlocked ? 'bg-red-500' : 'bg-emerald-500',
    };
  };

  const formatDuration = (duration: string | null, seconds: number | null) => {
    if (!duration && !seconds) return null;
    if (seconds) {
      if (seconds < 60) return `${seconds}s`;
      if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
      if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
      return `${Math.floor(seconds / 86400)}d`;
    }
    return duration;
  };

  // Apply client-side filters
  const filteredLogs = logs.filter(log => {
    if (searchIP && !log.ip_address.includes(searchIP)) return false;
    if (actionFilter === 'blocked' && !(log.action === 'ip_blocked' || log.action === 'blocked')) return false;
    if (actionFilter === 'unblocked' && !(log.action === 'ip_unblocked' || log.action === 'unblocked')) return false;
    return true;
  });

  const totalBlocked = filteredLogs.filter(l => l.action === 'ip_blocked' || l.action === 'blocked').length;
  const totalUnblocked = filteredLogs.filter(l => l.action === 'ip_unblocked' || l.action === 'unblocked').length;

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map(i => (
          <Card key={i} className="animate-pulse">
            <CardContent className="p-6">
              <div className="h-16 bg-muted rounded" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Filters */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base flex items-center gap-2">
            <Filter className="h-4 w-4" />
            {t('mhp.filters')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t('mhp.from')}</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "w-full justify-start text-left font-normal h-9",
                      !dateFrom && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                    {dateFrom ? format(dateFrom, "P", { locale: dateLocale }) : t('mhp.pick_date')}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={dateFrom}
                    onSelect={setDateFrom}
                    initialFocus
                    className="p-3 pointer-events-auto"
                    disabled={(date) => date > new Date()}
                  />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{t('mhp.to')}</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "w-full justify-start text-left font-normal h-9",
                      !dateTo && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                    {dateTo ? format(dateTo, "P", { locale: dateLocale }) : t('mhp.pick_date')}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={dateTo}
                    onSelect={setDateTo}
                    initialFocus
                    className="p-3 pointer-events-auto"
                    disabled={(date) => date > new Date()}
                  />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{t('mhp.search_ip')}</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="192.0.2..."
                  value={searchIP}
                  onChange={(e) => setSearchIP(e.target.value)}
                  className="h-9 pl-8 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{t('mhp.action')}</Label>
              <Select value={actionFilter} onValueChange={setActionFilter}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('mhp.filter.all')}</SelectItem>
                  <SelectItem value="blocked">{t('mhp.filter.blocked')}</SelectItem>
                  <SelectItem value="unblocked">{t('mhp.filter.unblocked')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-end gap-2">
              <Button onClick={handleFilter} size="sm" className="flex-1 h-9 bg-primary hover:bg-primary/90">
                <Filter className="h-3.5 w-3.5 mr-1.5" />
                {t('mhp.apply')}
              </Button>
              <Button onClick={handleReset} variant="outline" size="sm" className="h-9">
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary Stats */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="p-4">
          <div className="text-2xl font-bold">{filteredLogs.length}</div>
          <div className="text-xs text-muted-foreground">{t('mhp.total_records')}</div>
        </Card>
        <Card className="p-4">
          <div className="text-2xl font-bold text-red-500">{totalBlocked}</div>
          <div className="text-xs text-muted-foreground">{t('mhp.blocks')}</div>
        </Card>
        <Card className="p-4">
          <div className="text-2xl font-bold text-emerald-500">{totalUnblocked}</div>
          <div className="text-xs text-muted-foreground">{t('mhp.unblocks')}</div>
        </Card>
      </div>

      {/* History Timeline */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">{t('mhp.history_title')}</CardTitle>
              <CardDescription className="text-xs mt-1">
                {t('mhp.records_found').replace('{count}', String(filteredLogs.length))}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {filteredLogs.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <Shield className="h-10 w-10 mx-auto mb-3 opacity-30" />
              <p className="font-medium">{t('mhp.no_records')}</p>
              <p className="text-xs mt-1">{t('mhp.adjust_filters')}</p>
            </div>
          ) : (
            <div className="relative">
              {/* Timeline line */}
              <div className="absolute left-[19px] top-0 bottom-0 w-px bg-border" />
              
              <div className="space-y-1">
                {filteredLogs.map((log, index) => {
                  const config = getActionConfig(log.action);
                  const ActionIcon = config.icon;
                  const isExpanded = expandedLog === log.id;
                  const executor = getExecutorName(log);
                  const domain = log.site_id ? siteDomains[log.site_id] : null;
                  const duration = formatDuration(log.duration, log.duration_seconds);
                  const reason = typeof log.details === 'object' && log.details !== null 
                    ? (log.details as any).reason || (log.details as any).original_reason
                    : null;

                  return (
                    <div key={log.id} className="relative pl-12">
                      {/* Timeline dot */}
                      <div className={cn(
                        "absolute left-[15px] top-4 w-[9px] h-[9px] rounded-full ring-2 ring-background z-10",
                        config.dotColor
                      )} />

                      <div 
                        className={cn(
                          "p-3.5 rounded-lg border cursor-pointer transition-all duration-150",
                          "hover:bg-muted/40",
                          isExpanded && "bg-muted/30"
                        )}
                        onClick={() => setExpandedLog(isExpanded ? null : log.id)}
                      >
                        {/* Main row */}
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <Badge 
                              variant={config.badgeVariant}
                              className={cn("shrink-0 text-xs", config.badgeClass)}
                            >
                              <ActionIcon className="h-3 w-3 mr-1" />
                              {config.isBlocked ? t('mhp.badge.blocked') : t('mhp.badge.unblocked')}
                            </Badge>
                            
                            <span className="font-mono text-sm font-semibold truncate">
                              {log.ip_address}
                            </span>

                            {duration && config.isBlocked && (
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Badge variant="outline" className="shrink-0 text-xs gap-1">
                                      <Clock className="h-2.5 w-2.5" />
                                      {duration}
                                    </Badge>
                                  </TooltipTrigger>
                                  <TooltipContent>{t('mhp.block_duration_tt')}</TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            )}

                            {domain && !siteId && (
                              <Badge variant="secondary" className="shrink-0 text-xs gap-1 hidden sm:flex">
                                <Globe className="h-2.5 w-2.5" />
                                {domain}
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-xs text-muted-foreground hidden md:block">
                              {formatDistanceToNow(new Date(log.created_at), { addSuffix: true, locale: dateLocale })}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4 text-muted-foreground" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-muted-foreground" />
                            )}
                          </div>
                        </div>

                        {/* Expanded details */}
                        {isExpanded && (
                          <div className="mt-3 pt-3 border-t border-border/50">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                              <div className="space-y-2.5">
                                <div className="flex items-start gap-2">
                                  <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                                  <div>
                                    <div className="text-xs text-muted-foreground">{t('mhp.col.datetime')}</div>
                                    <div className="font-medium text-xs">
                                      {format(new Date(log.created_at), "PPP, HH:mm:ss", { locale: dateLocale })}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-start gap-2">
                                  <User className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                                  <div>
                                    <div className="text-xs text-muted-foreground">{t('mhp.col.executed_by')}</div>
                                    <div className="font-medium text-xs">{executor}</div>
                                  </div>
                                </div>

                                {domain && (
                                  <div className="flex items-start gap-2">
                                    <Globe className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                                    <div>
                                      <div className="text-xs text-muted-foreground">{t('mhp.col.domain')}</div>
                                      <div className="font-medium text-xs">{domain}</div>
                                    </div>
                                  </div>
                                )}
                              </div>

                              <div className="space-y-2.5">
                                {duration && (
                                  <div className="flex items-start gap-2">
                                    <Clock className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                                    <div>
                                      <div className="text-xs text-muted-foreground">{t('mhp.col.duration')}</div>
                                      <div className="font-medium text-xs">{log.duration || duration}</div>
                                    </div>
                                  </div>
                                )}

                                {log.alert_id && (
                                  <div className="flex items-start gap-2">
                                    <AlertCircle className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                                    <div>
                                      <div className="text-xs text-muted-foreground">{t('mhp.col.alert_id')}</div>
                                      <div className="font-mono font-medium text-xs">{log.alert_id}</div>
                                    </div>
                                  </div>
                                )}

                                {reason && (
                                  <div className="flex items-start gap-2">
                                    <Info className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                                    <div>
                                      <div className="text-xs text-muted-foreground">{t('mhp.col.reason')}</div>
                                      <div className="font-medium text-xs">{reason}</div>
                                    </div>
                                  </div>
                                )}

                                {log.details?.expires_at && (
                                  <div className="flex items-start gap-2">
                                    <Clock className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                                    <div>
                                      <div className="text-xs text-muted-foreground">{t('mhp.col.expires')}</div>
                                      <div className="font-medium text-xs">
                                        {format(new Date(log.details.expires_at), "P HH:mm", { locale: dateLocale })}
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Raw details (if there are extra fields) */}
                            {log.details && typeof log.details === 'object' && Object.keys(log.details).filter(k => 
                              !['source', 'reason', 'original_reason', 'expires_at'].includes(k)
                            ).length > 0 && (
                              <div className="mt-3 p-2.5 bg-muted/50 rounded text-xs font-mono overflow-x-auto">
                                <div className="text-muted-foreground mb-1 text-[10px] uppercase tracking-wider font-sans">{t('mhp.extra_details')}</div>
                                {Object.entries(log.details)
                                  .filter(([k]) => !['source', 'reason', 'original_reason', 'expires_at'].includes(k))
                                  .map(([key, value]) => (
                                    <div key={key} className="flex gap-2">
                                      <span className="text-muted-foreground">{key}:</span>
                                      <span>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</span>
                                    </div>
                                  ))
                                }
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
