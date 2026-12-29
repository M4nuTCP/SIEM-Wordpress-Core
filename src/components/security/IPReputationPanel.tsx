import React, { useState, useMemo } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useIPReputation, IPReputationEntry } from '@/hooks/useIPReputation';
import { IPReputationDetailDialog } from './IPReputationDetailDialog';
import { MagnifyingGlass as Search, ArrowsClockwise as RefreshCw, Warning as AlertTriangle, Globe, Clock, Pulse as Activity, TrendUp as TrendingUp, Shield, Eye } from "@phosphor-icons/react";
import { cn } from '@/lib/utils';
import { useLanguage } from '@/contexts/LanguageContext';

function getThreatLevel(entry: IPReputationEntry): { level: 'critical' | 'high' | 'medium' | 'low'; color: string } {
  const score = entry.alerts_critical * 25 + entry.alerts_high * 10 + entry.alerts_medium * 3 + entry.alerts_low;
  if (score >= 100 || entry.sites_affected >= 5) return { level: 'critical', color: 'text-destructive' };
  if (score >= 40 || entry.sites_affected >= 3) return { level: 'high', color: 'text-warning' };
  if (score >= 15) return { level: 'medium', color: 'text-amber-500' };
  return { level: 'low', color: 'text-success' };
}

function formatEventType(type: string): string {
  return type
    .replace(/_/g, ' ')
    .replace(/\b\w/g, l => l.toUpperCase());
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function IPReputationPanel() {
  const { entries, loading, refetch } = useIPReputation();
  const [searchTerm, setSearchTerm] = useState('');
  const { t } = useLanguage();
  const [sortBy, setSortBy] = useState<'alerts' | 'sites' | 'recent'>('alerts');
  const [selectedIP, setSelectedIP] = useState<IPReputationEntry | null>(null);

  const filtered = useMemo(() => {
    let result = entries;
    
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      result = result.filter(e => 
        e.ip_address.includes(term) || 
        e.domains.some(d => d.toLowerCase().includes(term)) ||
        e.event_types.some(t => t.toLowerCase().includes(term))
      );
    }

    result = [...result].sort((a, b) => {
      if (sortBy === 'sites') return b.sites_affected - a.sites_affected;
      if (sortBy === 'recent') return new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime();
      return b.total_alerts - a.total_alerts;
    });

    return result;
  }, [entries, searchTerm, sortBy]);

  const totalIPs = entries.length;
  const criticalIPs = entries.filter(e => getThreatLevel(e).level === 'critical').length;
  const multiSiteIPs = entries.filter(e => e.sites_affected > 1).length;

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-24" />)}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-border">
          <CardContent className="pt-5 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10">
                <Activity className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t('ipr.tracked')}</p>
                <p className="text-2xl font-bold">{totalIPs}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="pt-5 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-destructive/10">
                <AlertTriangle className="h-5 w-5 text-destructive" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t('ipr.critical_ips')}</p>
                <p className="text-2xl font-bold">{criticalIPs}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardContent className="pt-5 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-warning/10">
                <Globe className="h-5 w-5 text-warning" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t('ipr.multi_site')}</p>
                <p className="text-2xl font-bold">{multiSiteIPs}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t('ipr.search_placeholder')}
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={sortBy} onValueChange={(v: any) => setSortBy(v)}>
          <SelectTrigger className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="alerts">{t('ipr.most_alerts')}</SelectItem>
            <SelectItem value="sites">{t('ipr.most_sites')}</SelectItem>
            <SelectItem value="recent">{t('ipr.most_recent')}</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" size="icon" onClick={refetch}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <Card className="border-border">
          <CardContent className="py-12 text-center">
            <Shield className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">
              {searchTerm ? t('ipr.no_results') : t('ipr.no_data')}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {t('ipr.auto_generated')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-border">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>{t('ipr.ip_col')}</TableHead>
                  <TableHead className="text-center">{t('ipr.alerts_col')}</TableHead>
                  <TableHead className="text-center">{t('ipr.sites_col')}</TableHead>
                  <TableHead>{t('ipr.severity_col')}</TableHead>
                  <TableHead>{t('ipr.attack_types')}</TableHead>
                  <TableHead>{t('ipr.threat_col')}</TableHead>
                  <TableHead className="text-center">{t('ipr.last_seen')}</TableHead>
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.slice(0, 100).map((entry, idx) => {
                  const threat = getThreatLevel(entry);
                  return (
                    <TableRow
                      key={entry.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setSelectedIP(entry)}
                    >
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {idx + 1}
                      </TableCell>
                      <TableCell>
                        <span className="font-mono text-sm font-medium">{entry.ip_address}</span>
                      </TableCell>
                      <TableCell className="text-center">
                        <span className="font-bold">{entry.total_alerts}</span>
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-1">
                          <Globe className="h-3 w-3 text-muted-foreground" />
                          <span className="font-medium">{entry.sites_affected}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {entry.alerts_critical > 0 && (
                            <Badge variant="outline" className="text-[10px] px-1 text-destructive border-destructive/30">
                              C:{entry.alerts_critical}
                            </Badge>
                          )}
                          {entry.alerts_high > 0 && (
                            <Badge variant="outline" className="text-[10px] px-1 text-warning border-warning/30">
                              H:{entry.alerts_high}
                            </Badge>
                          )}
                          {entry.alerts_medium > 0 && (
                            <Badge variant="outline" className="text-[10px] px-1 text-amber-500 border-amber-500/30">
                              M:{entry.alerts_medium}
                            </Badge>
                          )}
                          {entry.alerts_low > 0 && (
                            <Badge variant="outline" className="text-[10px] px-1 text-success border-success/30">
                              L:{entry.alerts_low}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1 max-w-[200px]">
                          {entry.event_types.slice(0, 3).map(t => (
                            <Badge key={t} variant="secondary" className="text-[10px]">
                              {formatEventType(t)}
                            </Badge>
                          ))}
                          {entry.event_types.length > 3 && (
                            <Badge variant="secondary" className="text-[10px]">
                              +{entry.event_types.length - 3}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn("text-xs", threat.color)}>
                          {t(`ipr.level_${threat.level}`)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          {timeAgo(entry.last_seen_at)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" className="h-7 w-7">
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {filtered.length > 100 && (
            <div className="p-3 text-center text-xs text-muted-foreground border-t border-border">
              {t('ipr.showing')} 100 {t('ipr.of_ips')} {filtered.length} {t('ipr.ips_suffix')}
            </div>
          )}
        </Card>
      )}

      {/* Detail dialog */}
      {selectedIP && (
        <IPReputationDetailDialog
          entry={selectedIP}
          open={!!selectedIP}
          onClose={() => setSelectedIP(null)}
        />
      )}
    </div>
  );
}
