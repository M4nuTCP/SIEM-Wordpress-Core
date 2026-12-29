import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Globe, User, Pulse as Activity, ArrowsClockwise as RefreshCw, MagnifyingGlass as Search } from "@phosphor-icons/react";
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { adminDataClient } from '@/utils/adminDataClient';
import { format } from 'date-fns';
import { useLanguage } from '@/contexts/LanguageContext';

export default function SIEMCredentialsManager() {
  const { t } = useLanguage();
  const noName = t('adm.orgs.no_name');
  const { data: domains, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['registered-domains-admin'],
    queryFn: async () => {
      const result = await adminDataClient.getRegisteredDomains();
      return result.data || [];
    },
  });

  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [versionFilter, setVersionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const uniqueOwners = useMemo(() => {
    if (!domains) return [];
    const owners = new Set<string>(domains.map((s: any) => s.profiles?.full_name || noName));
    return Array.from(owners).sort();
  }, [domains, noName]);

  const uniqueVersions = useMemo(() => {
    if (!domains) return [];
    const versions = new Set<string>(domains.map((s: any) => s.plugin_version || 'N/A'));
    return Array.from(versions).sort();
  }, [domains]);

  const filteredDomains = useMemo(() => {
    if (!domains) return [];
    return domains.filter((site: any) => {
      const q = search.toLowerCase();
      if (q && !(site.domain?.toLowerCase().includes(q) || site.name?.toLowerCase().includes(q))) return false;
      if (ownerFilter !== 'all' && (site.profiles?.full_name || noName) !== ownerFilter) return false;
      if (versionFilter !== 'all' && (site.plugin_version || 'N/A') !== versionFilter) return false;
      if (statusFilter !== 'all' && site.status !== statusFilter) return false;
      return true;
    });
  }, [domains, search, ownerFilter, versionFilter, statusFilter, noName]);

  const getStatusBadge = (status: string) => {
    const variants: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
      active: { label: t('common.active'), variant: 'default' },
      pending: { label: t('common.pending'), variant: 'secondary' },
      inactive: { label: t('common.inactive'), variant: 'outline' },
    };
    const config = variants[status] || { label: status, variant: 'outline' };
    return <Badge variant={config.variant}>{config.label}</Badge>;
  };

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Globe className="h-5 w-5" />
            {t('adm.dom.title')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="lg:-mx-2 xl:-mx-3">
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <Globe className="h-5 w-5" />
              {t('adm.dom.title')}
            </CardTitle>
            <CardDescription>
              {t('adm.dom.desc')}
            </CardDescription>
          </div>
          <Button 
            onClick={() => refetch()} 
            disabled={isFetching}
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            {t('adm.refresh')}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {/* Filtros */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
          <div className="space-y-1.5">
            <Label htmlFor="admin-search">{t('adm.dom.search')}</Label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="admin-search"
                placeholder={t('adm.dom.search_placeholder')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t('adm.dom.owner')}</Label>
            <Select value={ownerFilter} onValueChange={setOwnerFilter}>
              <SelectTrigger><SelectValue placeholder={t('adm.dom.all_m')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('adm.dom.all_m')}</SelectItem>
                {uniqueOwners.map((o) => (
                  <SelectItem key={o} value={o}>{o}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{t('adm.dom.plugin_version')}</Label>
            <Select value={versionFilter} onValueChange={setVersionFilter}>
              <SelectTrigger><SelectValue placeholder={t('adm.dom.all_f')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('adm.dom.all_f')}</SelectItem>
                {uniqueVersions.map((v) => (
                  <SelectItem key={v} value={v}>{v}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{t('common.status')}</Label>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger><SelectValue placeholder={t('adm.dom.all_m')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('adm.dom.all_m')}</SelectItem>
                <SelectItem value="active">{t('common.active')}</SelectItem>
                <SelectItem value="pending">{t('common.pending')}</SelectItem>
                <SelectItem value="inactive">{t('common.inactive')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="rounded-md border overflow-x-auto lg:-mx-4 lg:overflow-visible xl:-mx-6">
          <Table className="min-w-[1560px] lg:min-w-full lg:table-fixed lg:[&_td]:px-2 lg:[&_th]:px-2 xl:[&_td]:px-3 xl:[&_th]:px-3">
            <colgroup>
              <col className="w-[320px] lg:w-[19%]" />
              <col className="w-[220px] lg:w-[12%]" />
              <col className="w-[240px] lg:w-[12%]" />
              <col className="w-[320px] lg:w-[16%]" />
              <col className="w-[110px] lg:w-[7%]" />
              <col className="w-[100px] lg:w-[8%]" />
              <col className="w-[180px] lg:w-[15%]" />
              <col className="w-[130px] lg:w-[11%]" />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead>{t('adm.dom.domain')}</TableHead>
                <TableHead>{t('adm.dom.site_name')}</TableHead>
                <TableHead>{t('adm.dom.owner')}</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>{t('common.status')}</TableHead>
                <TableHead>{t('adm.dom.plugin_version')}</TableHead>
                <TableHead>{t('adm.dom.last_heartbeat')}</TableHead>
                <TableHead>{t('adm.dom.registered_at')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredDomains.length > 0 ? (
                filteredDomains.map((site: any) => (
                  <TableRow key={site.id}>
                    <TableCell className="max-w-[320px] lg:max-w-none align-top">
                      <div className="flex items-start gap-2 min-w-0">
                        <Globe className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="block font-mono font-medium text-sm leading-tight whitespace-normal break-words lg:[overflow-wrap:anywhere]" title={site.domain}>{site.domain}</span>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[220px] lg:max-w-none align-top">
                      <span className="block font-medium leading-tight whitespace-normal break-words [overflow-wrap:anywhere]" title={site.name || '-'}>{site.name || '-'}</span>
                    </TableCell>
                    <TableCell className="max-w-[240px] lg:max-w-none align-top">
                      <div className="flex items-start gap-2 min-w-0">
                        <User className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="block min-w-0 leading-tight whitespace-normal break-words [overflow-wrap:anywhere]" title={site.profiles?.full_name || noName}>{site.profiles?.full_name || noName}</span>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[320px] lg:max-w-none align-top">
                      <span className="block min-w-0 text-sm leading-tight whitespace-normal break-words [overflow-wrap:anywhere]" title={site.profiles?.email || t('adm.dom.no_email')}>{site.profiles?.email || t('adm.dom.no_email')}</span>
                    </TableCell>
                    <TableCell>{getStatusBadge(site.status)}</TableCell>
                    <TableCell className="whitespace-nowrap lg:whitespace-normal">
                      <div className="flex items-center gap-2 text-sm">
                        <Activity className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="font-mono">{site.plugin_version || 'N/A'}</span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex items-center text-sm text-muted-foreground min-w-0">
                        <span className="min-w-0 whitespace-nowrap leading-tight">
                          {site.last_heartbeat 
                            ? format(new Date(site.last_heartbeat), 'dd/MM/yyyy HH:mm')
                            : t('adm.never')}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap lg:whitespace-normal">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground min-w-0">
                        <span className="min-w-0 break-words leading-tight">{format(new Date(site.created_at), 'dd/MM/yyyy')}</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                    {t('adm.dom.no_match')}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        
        {domains && domains.length > 0 && (
          <div className="mt-4 text-sm text-muted-foreground">
            {filteredDomains.length === domains.length
              ? t('adm.dom.total', { total: domains.length })
              : t('adm.dom.showing', { shown: filteredDomains.length, total: domains.length })
            }
          </div>
        )}
      </CardContent>
    </Card>
  );
}
