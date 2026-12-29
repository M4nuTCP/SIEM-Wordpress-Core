import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CheckCircle, Clock, Eye, CaretDown, CaretRight, ArrowElbowDownRight } from "@phosphor-icons/react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious, PaginationEllipsis } from "@/components/ui/pagination";
import { toast } from "sonner";
import { AlertsFiltersBar } from "@/components/siem/AlertsFiltersBar";
import { AlertFilters } from "@/types/canonical-alerts";
import { formatDate } from "date-fns";
import { cn } from "@/lib/utils";
import { AlertDrawer } from "@/components/AlertDrawer";
import { demoAnalysts } from "@/components/demo/DemoData";
import { type DemoCanonicalAlert } from "@/components/demo/demo-canonical-alerts";
import { ALL_EVENT_TYPES } from "@/data/alertCatalog";
import { useLanguage } from "@/contexts/LanguageContext";
import { AlertSignalIcon, VulnerabilityIcon } from "@/components/icons/siemwp-icons";

interface DemoAlertsPanelProps {
  alerts: DemoCanonicalAlert[];
  /** Columna Dominio visible (SIEM global sí, detalle por dominio no). */
  showDomainColumn?: boolean;
  /** Si se pasa, los filtros persisten en localStorage bajo esta clave. */
  filtersStorageKey?: string;
}

// Bloque de alertas de la demo (filtros, métricas, distribución de severidad,
// tabs por estado con tabla paginada y drawer). Extraído de DemoSIEM para
// compartirlo con el detalle por dominio; misma UI que el SIEM real.
export function DemoAlertsPanel({ alerts, showDomainColumn = true, filtersStorageKey }: DemoAlertsPanelProps) {
  const { t } = useLanguage();

  const [filters, setFilters] = useState<AlertFilters>(() => {
    if (!filtersStorageKey) return {};
    const saved = localStorage.getItem(filtersStorageKey);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return {};
      }
    }
    return {};
  });
  const [unresolvedPage, setUnresolvedPage] = useState(1);
  const [inProgressPage, setInProgressPage] = useState(1);
  const [resolvedPage, setResolvedPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);

  // Estado para el drawer de alertas
  const [selectedAlert, setSelectedAlert] = useState<any>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const [statusTab, setStatusTab] = useState<'unresolved' | 'inProgress' | 'resolved'>('unresolved');
  // Grupos que el usuario ha desplegado o plegado.
  const [groupOpenOverrides, setGroupOpenOverrides] = useState<Record<string, boolean>>({});

  // Filter canonical alerts
  const filteredAlerts = useMemo(() => {
    let filtered = [...alerts];
    if (filters.search) {
      const search = filters.search.toLowerCase();
      filtered = filtered.filter(alert => alert.summary.toLowerCase().includes(search) || String(alert.description || '').toLowerCase().includes(search) || alert.domain.toLowerCase().includes(search) || alert.event_type.toLowerCase().includes(search));
    }
    if (filters.severity && filters.severity.length > 0) {
      filtered = filtered.filter(alert => filters.severity!.includes(alert.severity));
    }
    if (filters.status && filters.status.length > 0) {
      filtered = filtered.filter(alert => filters.status!.includes(alert.status as any));
    }
    if (filters.event_type && filters.event_type.length > 0) {
      filtered = filtered.filter(alert => filters.event_type!.includes(alert.event_type));
    }
    return filtered;
  }, [alerts, filters]);

  // Calculate metrics from filtered alerts
  const metrics = useMemo(() => ({
    totalAlerts: filteredAlerts.length,
    criticalAlerts: filteredAlerts.filter(a => a.severity === 'critical').length,
    highAlerts: filteredAlerts.filter(a => a.severity === 'high').length,
    mediumAlerts: filteredAlerts.filter(a => a.severity === 'medium').length,
    lowAlerts: filteredAlerts.filter(a => a.severity === 'low').length,
    infoAlerts: filteredAlerts.filter(a => a.severity === 'info').length,
    openAlerts: filteredAlerts.filter(a => a.status === 'open').length,
    resolvedAlerts: filteredAlerts.filter(a => a.status === 'resolved').length,
    alertsLast24h: filteredAlerts.filter(a => {
      const alertDate = new Date(a.created_at);
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      return alertDate >= yesterday;
    }).length
  }), [filteredAlerts]);
  const unresolvedAlerts = useMemo(() => filteredAlerts.filter(alert => alert.status === 'open'), [filteredAlerts]);
  const inProgressAlerts = useMemo(() => filteredAlerts.filter(alert => alert.status === 'acknowledged'), [filteredAlerts]);
  const resolvedAlerts = useMemo(() => filteredAlerts.filter(alert => alert.status === 'resolved'), [filteredAlerts]);
  // Use all possible event types from catalog instead of just the ones in demo data
  const eventTypes = useMemo(() => ALL_EVENT_TYPES as unknown as string[], []);
  const handleFiltersChange = (newFilters: AlertFilters) => {
    setFilters(newFilters);
    if (filtersStorageKey) {
      localStorage.setItem(filtersStorageKey, JSON.stringify(newFilters));
    }
    setUnresolvedPage(1);
    setInProgressPage(1);
    setResolvedPage(1);
  };
  const handleResetFilters = () => {
    setFilters({});
    if (filtersStorageKey) {
      localStorage.removeItem(filtersStorageKey);
    }
  };
  const handleDemoAction = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), {
      description: t('demo.toast.disabled', { action })
    });
  };
  const getPaginatedData = (data: any[], page: number) => {
    if (itemsPerPage === Number.MAX_SAFE_INTEGER) {
      return data; // Return all data when "Todos" is selected
    }
    const startIndex = (page - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return data.slice(startIndex, endIndex);
  };
  const getTotalPages = (totalItems: number) => {
    if (itemsPerPage === Number.MAX_SAFE_INTEGER) {
      return 1; // Only one page when showing all
    }
    return Math.ceil(totalItems / itemsPerPage);
  };
  const handleItemsPerPageChange = (value: string) => {
    setItemsPerPage(value === 'all' ? Number.MAX_SAFE_INTEGER : parseInt(value));
    setUnresolvedPage(1);
    setInProgressPage(1);
    setResolvedPage(1);
  };
  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical':
        return 'bg-slate-800/10 text-slate-800 border-slate-800/20 dark:bg-white/10 dark:text-white dark:border-white/20';
      case 'high':
        return 'bg-red-600/10 text-red-600 border-red-600/20';
      case 'medium':
        return 'bg-orange-500/10 text-orange-600 border-orange-500/20';
      case 'low':
        return 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  };
  const renderAlertTable = (alertsList: any[], tabType: 'unresolved' | 'inProgress' | 'resolved') => {
    // Agrupación por dedup_key solo en Resueltas; el resto se listan sueltas.
    const shouldGroup = tabType === 'resolved';
    const keyCounts = new Map<string, number>();
    if (shouldGroup) {
      for (const a of alertsList) {
        if (a.dedup_key) keyCounts.set(a.dedup_key, (keyCounts.get(a.dedup_key) || 0) + 1);
      }
    }
    type DisplayItem = { kind: 'single'; alert: any } | { kind: 'group'; key: string; alerts: any[] };
    const displayItems: DisplayItem[] = [];
    const seenGroups = new Set<string>();
    for (const a of alertsList) {
      const k = a.dedup_key;
      if (shouldGroup && k && (keyCounts.get(k) || 0) > 1) {
        if (!seenGroups.has(k)) {
          seenGroups.add(k);
          displayItems.push({ kind: 'group', key: k, alerts: alertsList.filter(x => x.dedup_key === k) });
        }
      } else {
        displayItems.push({ kind: 'single', alert: a });
      }
    }
    // La clave incluye la pestaña: plegar en una no afecta a las otras.
    const isGroupOpen = (key: string) => groupOpenOverrides[`${tabType}:${key}`] ?? false;
    const toggleGroup = (key: string) =>
      setGroupOpenOverrides(prev => ({ ...prev, [`${tabType}:${key}`]: !isGroupOpen(key) }));

    const currentPage = tabType === 'unresolved' ? unresolvedPage : tabType === 'inProgress' ? inProgressPage : resolvedPage;
    const setCurrentPage = tabType === 'unresolved' ? setUnresolvedPage : tabType === 'inProgress' ? setInProgressPage : setResolvedPage;
    const totalPages = getTotalPages(displayItems.length);
    const paginatedData = getPaginatedData(displayItems, currentPage);
    const startIndex = (currentPage - 1) * itemsPerPage + 1;
    const endIndex = Math.min(currentPage * itemsPerPage, displayItems.length);
    const handlePageChange = (page: number) => {
      if (page >= 1 && page <= totalPages) {
        setCurrentPage(page);
      }
    };
    const renderPaginationNumbers = () => {
      const pages = [];
      const maxVisiblePages = 5;
      if (totalPages <= maxVisiblePages) {
        for (let i = 1; i <= totalPages; i++) {
          pages.push(<PaginationItem key={i}>
              <PaginationLink href="#" onClick={e => {
              e.preventDefault();
              handlePageChange(i);
            }} isActive={currentPage === i}>
                {i}
              </PaginationLink>
            </PaginationItem>);
        }
      } else {
        pages.push(<PaginationItem key={1}>
            <PaginationLink href="#" onClick={e => {
            e.preventDefault();
            handlePageChange(1);
          }} isActive={currentPage === 1}>
              1
            </PaginationLink>
          </PaginationItem>);
        if (currentPage > 3) {
          pages.push(<PaginationItem key="ellipsis1">
              <PaginationEllipsis />
            </PaginationItem>);
        }
        const start = Math.max(2, currentPage - 1);
        const end = Math.min(totalPages - 1, currentPage + 1);
        for (let i = start; i <= end; i++) {
          pages.push(<PaginationItem key={i}>
              <PaginationLink href="#" onClick={e => {
              e.preventDefault();
              handlePageChange(i);
            }} isActive={currentPage === i}>
                {i}
              </PaginationLink>
            </PaginationItem>);
        }
        if (currentPage < totalPages - 2) {
          pages.push(<PaginationItem key="ellipsis2">
              <PaginationEllipsis />
            </PaginationItem>);
        }
        if (totalPages > 1) {
          pages.push(<PaginationItem key={totalPages}>
              <PaginationLink href="#" onClick={e => {
              e.preventDefault();
              handlePageChange(totalPages);
            }} isActive={currentPage === totalPages}>
                {totalPages}
              </PaginationLink>
            </PaginationItem>);
        }
      }
      return pages;
    };
    return <div className="space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs sm:text-sm text-muted-foreground">{t('demo.siem.alerts.table.show')}</span>
            <Select value={itemsPerPage === Number.MAX_SAFE_INTEGER ? 'all' : itemsPerPage.toString()} onValueChange={handleItemsPerPageChange}>
              <SelectTrigger className="w-16 sm:w-20 h-8 text-xs sm:text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10</SelectItem>
                <SelectItem value="25">25</SelectItem>
                <SelectItem value="50">50</SelectItem>
                <SelectItem value="100">100</SelectItem>
                <SelectItem value="all">{t('demo.siem.alerts.table.all')}</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs sm:text-sm text-muted-foreground">{itemsPerPage === Number.MAX_SAFE_INTEGER ? '' : t('demo.siem.alerts.table.per_page')}</span>
          </div>

          <div className="text-xs sm:text-sm text-muted-foreground">
            {itemsPerPage === Number.MAX_SAFE_INTEGER ? t('demo.siem.alerts.table.showing_all', { count: displayItems.length }) : `${startIndex}-${endIndex} / ${displayItems.length}`}
          </div>
        </div>

        <div className="rounded-md border overflow-x-auto">
          <Table className={showDomainColumn ? "min-w-[800px]" : "min-w-[720px]"}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">{t('demo.siem.alerts.table.head_date')}</TableHead>
                {showDomainColumn && <TableHead className="text-xs">{t('demo.siem.alerts.table.head_domain')}</TableHead>}
                <TableHead className="text-xs">{t('demo.siem.alerts.table.head_type')}</TableHead>
                <TableHead className="text-xs">{t('demo.siem.alerts.table.head_severity')}</TableHead>
                <TableHead className="text-xs">{t('demo.siem.alerts.table.head_title')}</TableHead>
                <TableHead className="text-xs">{t('demo.siem.alerts.table.head_status')}</TableHead>
                <TableHead className="text-xs">{t('demo.siem.alerts.table.head_actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedData.map((item: any) => {
                if (item.kind === 'group') {
                  const open = isGroupOpen(item.key);
                  const newest = item.alerts[0];
                  const sevOrder = ['critical', 'high', 'medium', 'low', 'info'];
                  const maxSev = sevOrder.find(s => item.alerts.some((a: any) => a.severity === s)) || newest.severity;
                  return [
                    <TableRow
                      key={`g-${item.key}`}
                      onClick={() => toggleGroup(item.key)}
                      className="cursor-pointer"
                    >
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDate(new Date(newest.created_at), 'dd/MM/yyyy HH:mm')}
                      </TableCell>
                      {showDomainColumn && <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">{newest.domain}</Badge>
                      </TableCell>}
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">{newest.event_type}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge className={getSeverityColor(maxSev)}>{t(`acv.${maxSev}`)}</Badge>
                      </TableCell>
                      <TableCell className="max-w-xs">
                        <div className="flex items-center gap-1.5 font-medium">
                          {open ? <CaretDown weight="bold" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <CaretRight weight="bold" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                          <span className="truncate" title={newest.summary}>{newest.summary}</span>
                          <Badge variant="secondary" className="shrink-0 text-[10px]">
                            {t('demo.siem.alerts.group_count', { count: item.alerts.length })}
                          </Badge>
                        </div>
                        <div className="pl-5 text-xs text-muted-foreground truncate">
                          {t('demo.siem.alerts.group_desc')}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge className={cn("text-xs font-medium", newest.status === 'resolved' ? "bg-success/10 text-success border-success/20" : newest.status === 'acknowledged' ? "bg-warning/10 text-warning border-warning/20" : "bg-destructive/10 text-destructive border-destructive/20")}>
                          {newest.status === 'resolved' ? t('demo.siem.alerts.table.status.resolved') : newest.status === 'acknowledged' ? t('demo.siem.alerts.table.status.in_progress') : t('demo.siem.alerts.table.status.unresolved')}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); toggleGroup(item.key); }}
                          className="h-9 px-3 gap-2 border border-border/40 font-medium"
                        >
                          {open ? <CaretDown weight="bold" className="h-3.5 w-3.5" /> : <CaretRight weight="bold" className="h-3.5 w-3.5" />}
                          <span className="text-foreground/80">{item.alerts.length}</span>
                        </Button>
                      </TableCell>
                    </TableRow>,
                    ...(open ? item.alerts.map((alert: any) => renderAlertRow(alert, true)) : []),
                  ];
                }
                return renderAlertRow(item.alert, false);
              })}
            </TableBody>
          </Table>
        </div>

        {itemsPerPage !== Number.MAX_SAFE_INTEGER && totalPages > 1 && <div className="flex justify-center">
            <Pagination>
              <PaginationContent>
                <PaginationItem>
                  <PaginationPrevious href="#" onClick={e => {
                e.preventDefault();
                handlePageChange(currentPage - 1);
              }} className={currentPage === 1 ? "pointer-events-none opacity-50" : ""} />
                </PaginationItem>

                {renderPaginationNumbers()}

                <PaginationItem>
                  <PaginationNext href="#" onClick={e => {
                e.preventDefault();
                handlePageChange(currentPage + 1);
              }} className={currentPage === totalPages ? "pointer-events-none opacity-50" : ""} />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>}
      </div>;
  };

  const renderAlertRow = (alert: any, member: boolean) => (
    <TableRow key={alert.id} className={cn(member && "bg-muted/40 border-l-2 border-l-primary/30")}>
                  <TableCell className="text-sm text-muted-foreground">
                    <span className={cn("flex items-center gap-1.5", member && "pl-6")}>
                      {member && <ArrowElbowDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />}
                      {formatDate(new Date(alert.created_at), 'dd/MM/yyyy HH:mm')}
                    </span>
                  </TableCell>
                  {showDomainColumn && <TableCell>
                    <Badge variant="outline" className="font-mono text-xs">
                      {alert.domain}
                    </Badge>
                  </TableCell>}
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-xs">
                      {alert.event_type}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge className={getSeverityColor(alert.severity)}>
                      {t(`acv.${alert.severity}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xs">
                    <div className="truncate font-medium" title={alert.summary}>
                      {alert.summary}
                    </div>
                    {alert.description && <div className="text-xs text-muted-foreground truncate" title={alert.description}>
                        {alert.description}
                      </div>}
                  </TableCell>
                  <TableCell>
                    <Select value={alert.status} onValueChange={() => handleDemoAction(t('demo.action.state_change'))}>
                      <SelectTrigger className={cn("w-[140px] h-8 text-xs font-medium border-0", alert.status === 'open' && "bg-destructive/10 text-destructive hover:bg-destructive/20", alert.status === 'acknowledged' && "bg-warning/10 text-warning hover:bg-warning/20", alert.status === 'resolved' && "bg-success/10 text-success hover:bg-success/20")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-background border shadow-lg z-50">
                        <SelectItem value="open">
                          <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full bg-destructive" />
                            <span>{t('demo.siem.alerts.table.status.unresolved')}</span>
                          </div>
                        </SelectItem>
                        <SelectItem value="acknowledged">
                          <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full bg-warning" />
                            <span>{t('demo.siem.alerts.table.status.in_progress')}</span>
                          </div>
                        </SelectItem>
                        <SelectItem value="resolved">
                          <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full bg-success" />
                            <span>{t('demo.siem.alerts.table.status.resolved')}</span>
                          </div>
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="sm" onClick={() => {
                  setSelectedAlert(alert);
                  setIsDrawerOpen(true);
                }} className="group h-9 px-3 gap-2 border border-border/40 hover:border-primary/30 hover:bg-primary/5 transition-all duration-200 font-medium">
                      <Eye className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
                      <span className="text-foreground/80 group-hover:text-foreground">{t('demo.siem.alerts.table.manage')}</span>
                    </Button>
                  </TableCell>
                </TableRow>
  );

  return (<>
    <div className="space-y-6 sm:space-y-8">
      {/* Filters Bar */}
      <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
        <AlertsFiltersBar filters={filters} onFiltersChange={handleFiltersChange} onReset={handleResetFilters} eventTypes={eventTypes} />
      </div>

      {/* Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        <Card className="border-l-4 border-l-destructive">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t('demo.siem.alerts.metric.critical')}</CardTitle>
            <VulnerabilityIcon className="h-5 w-5 text-destructive" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-destructive">
              {metrics.criticalAlerts}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('demo.siem.alerts.metric.critical_desc')}
            </p>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-warning">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t('demo.siem.alerts.metric.unresolved')}</CardTitle>
            <Clock className="h-4 w-4 text-warning" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-warning">
              {metrics.openAlerts}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('demo.siem.alerts.metric.unresolved_desc')}
            </p>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-primary">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t('demo.siem.alerts.metric.last_24h')}</CardTitle>
            <AlertSignalIcon className="h-5 w-5 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {metrics.alertsLast24h}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('demo.siem.alerts.metric.last_24h_desc')}
            </p>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-success">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t('demo.siem.alerts.metric.resolved')}</CardTitle>
            <CheckCircle className="h-4 w-4 text-success" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-success">
              {metrics.resolvedAlerts}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('demo.siem.alerts.metric.resolved_desc')}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Severity Distribution */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base sm:text-lg">{t('demo.siem.alerts.severity_dist.title')}</CardTitle>
          <CardDescription className="text-xs sm:text-sm">{t('demo.siem.alerts.severity_dist.desc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-muted-foreground">{t('demo.siem.alerts.severity.critical')}</span>
                <Badge className="bg-slate-800/10 text-slate-800 border-slate-800/20 dark:bg-white/10 dark:text-white dark:border-white/20">
                  {metrics.criticalAlerts}
                </Badge>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-slate-800 dark:bg-white transition-all duration-500" style={{
                width: `${metrics.totalAlerts > 0 ? metrics.criticalAlerts / metrics.totalAlerts * 100 : 0}%`
              }} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-muted-foreground">{t('demo.siem.alerts.severity.high')}</span>
                <Badge className="bg-red-600/10 text-red-600 border-red-600/20">
                  {metrics.highAlerts}
                </Badge>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-red-600 transition-all duration-500" style={{
                width: `${metrics.totalAlerts > 0 ? metrics.highAlerts / metrics.totalAlerts * 100 : 0}%`
              }} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-muted-foreground">{t('demo.siem.alerts.severity.medium')}</span>
                <Badge className="bg-orange-500/10 text-orange-600 border-orange-500/20">
                  {metrics.mediumAlerts}
                </Badge>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-orange-600 transition-all duration-500" style={{
                width: `${metrics.totalAlerts > 0 ? metrics.mediumAlerts / metrics.totalAlerts * 100 : 0}%`
              }} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-muted-foreground">{t('demo.siem.alerts.severity.low')}</span>
                <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">
                  {metrics.lowAlerts}
                </Badge>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-yellow-600 transition-all duration-500" style={{
                width: `${metrics.totalAlerts > 0 ? metrics.lowAlerts / metrics.totalAlerts * 100 : 0}%`
              }} />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Alert Management Panel */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base sm:text-lg">{t('demo.siem.alerts.management.title')}</CardTitle>
          <CardDescription className="text-xs sm:text-sm">{t('demo.siem.alerts.management.desc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs value={statusTab} onValueChange={(v) => setStatusTab(v as 'unresolved' | 'inProgress' | 'resolved')}>
            <TabsList className="grid w-full grid-cols-3 h-auto gap-1">
              <TabsTrigger value="unresolved" className="relative flex-col sm:flex-row gap-1 py-2 text-xs sm:text-sm">
                <span className="hidden sm:inline">{t('demo.siem.alerts.tab.unresolved')}</span>
                <span className="sm:hidden">{t('demo.siem.alerts.tab.unresolved')}</span>
                <Badge variant="secondary" className="bg-destructive/10 text-destructive text-[10px] sm:text-xs px-1.5 py-0">
                  {unresolvedAlerts.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="inProgress" className="relative flex-col sm:flex-row gap-1 py-2 text-xs sm:text-sm">
                <span className="hidden sm:inline">{t('demo.siem.alerts.tab.in_progress')}</span>
                <span className="sm:hidden">{t('demo.siem.alerts.tab.in_progress_short')}</span>
                <Badge variant="secondary" className="bg-warning/10 text-warning text-[10px] sm:text-xs px-1.5 py-0">
                  {inProgressAlerts.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="resolved" className="relative flex-col sm:flex-row gap-1 py-2 text-xs sm:text-sm">
                {t('demo.siem.alerts.tab.resolved')}
                <Badge variant="secondary" className="bg-success/10 text-success text-[10px] sm:text-xs px-1.5 py-0">
                  {resolvedAlerts.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="unresolved" className="mt-6">
              {renderAlertTable(unresolvedAlerts, 'unresolved')}
            </TabsContent>

            <TabsContent value="inProgress" className="mt-6">
              {renderAlertTable(inProgressAlerts, 'inProgress')}
            </TabsContent>

            <TabsContent value="resolved" className="mt-6">
              {renderAlertTable(resolvedAlerts, 'resolved')}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>

    <AlertDrawer alert={selectedAlert} open={isDrawerOpen} onOpenChange={open => {
      setIsDrawerOpen(open);
      if (!open) setSelectedAlert(null);
    }} onStateChange={() => {
      toast.info(t('demo.toast.demo_mode'), {
        description: t('demo.toast.alert_state_real')
      });
    }} demoAnalysts={demoAnalysts} />
  </>);
}

export default DemoAlertsPanel;
