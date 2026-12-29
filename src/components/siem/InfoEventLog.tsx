import { useState, useEffect, useCallback } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from '@/components/ui/pagination';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Info, MagnifyingGlass as Search, ArrowsClockwise as RefreshCw, Eye, Shield, Checks as CheckCheck, Envelope as Mail, EnvelopeOpen as MailOpen, Trash as Trash2 } from "@phosphor-icons/react";
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from 'date-fns';
import { AlertDrawer } from '@/components/AlertDrawer';
import { cn } from '@/lib/utils';
import type { AlertWithMeta } from '@/types/canonical-alerts';
import { useLanguage } from '@/contexts/LanguageContext';

interface InfoEventLogProps {
  siteId: string;
}

export function InfoEventLog({ siteId }: InfoEventLogProps) {
  const { t } = useLanguage();
  const [events, setEvents] = useState<AlertWithMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAlert, setSelectedAlert] = useState<AlertWithMeta | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [markingAll, setMarkingAll] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { toast } = useToast();

  const fetchInfoEvents = useCallback(async () => {
    if (!siteId) {
      setEvents([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      let query = supabase.
      from('alerts').
      select('*').
      eq('site_id', siteId).
      eq('severity', 'info').
      neq('event_type', 'auto_ip_block').
      order('occurred_at', { ascending: false }).
      limit(500);

      if (searchTerm) {
        query = query.or(`summary.ilike.%${searchTerm}%,description.ilike.%${searchTerm}%,event_type.ilike.%${searchTerm}%`);
      }

      const { data, error } = await query;
      if (error) throw error;
      setEvents((data || []) as unknown as AlertWithMeta[]);
    } catch (err: any) {
      console.error('Error fetching info events:', err);
      toast({ title: t('common.error'), description: t('giel.load_error'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [siteId, searchTerm]);

  useEffect(() => {
    fetchInfoEvents();

    if (!siteId) return;

    const channel = supabase.
    channel(`info-events-${siteId}`).
    on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'alerts',
      filter: `site_id=eq.${siteId}`
    }, (payload: any) => {
      if (payload.new?.severity === 'info' && payload.new?.event_type !== 'auto_ip_block') {
        setEvents((prev) => [payload.new as AlertWithMeta, ...prev].slice(0, 500));
      }
    }).
    subscribe();

    return () => {supabase.removeChannel(channel);};
  }, [siteId, fetchInfoEvents]);

  const handleOpenDrawer = (alert: AlertWithMeta) => {
    setSelectedAlert(alert);
    setIsDrawerOpen(true);
  };

  const handleStateChange = async (alertId: string, newStatus: 'acknowledged' | 'resolved' | 'open') => {
    try {
      const updateData: any = { status: newStatus };
      if (newStatus === 'acknowledged') updateData.acknowledged_at = new Date().toISOString();
      if (newStatus === 'resolved') updateData.resolved_at = new Date().toISOString();

      const { error } = await supabase.
      from('alerts').
      update(updateData).
      eq('event_uuid', alertId);

      if (error) throw error;

      toast({
        title: t('giel.status_updated'),
        description: newStatus === 'resolved' ? t('giel.status_updated_desc_read') : t('giel.status_updated_desc_unread')
      });
      setIsDrawerOpen(false);
      fetchInfoEvents();
    } catch {
      toast({ title: t('common.error'), description: t('giel.status_update_error'), variant: "destructive" });
    }
  };

  const handleToggleRead = async (alertId: string, currentStatus: string) => {
    const newStatus = currentStatus === 'resolved' ? 'open' : 'resolved';
    await handleStateChange(alertId, newStatus as 'resolved' | 'open');
  };

  const handleMarkAllRead = async () => {
    const unreadEvents = events.filter((e) => e.status !== 'resolved');
    if (unreadEvents.length === 0) {
      toast({ title: t('giel.no_unread'), description: t('giel.all_read_info') });
      return;
    }

    setMarkingAll(true);
    try {
      const unreadIds = unreadEvents.map((e) => e.event_uuid);
      const { error } = await supabase.
      from('alerts').
      update({ status: 'resolved', resolved_at: new Date().toISOString() }).
      in('event_uuid', unreadIds);

      if (error) throw error;

      toast({
        title: t('giel.events_read'),
        description: t('giel.events_read_desc', { count: unreadEvents.length })
      });
      fetchInfoEvents();
    } catch {
      toast({ title: t('common.error'), description: t('giel.mark_read_error'), variant: "destructive" });
    } finally {
      setMarkingAll(false);
    }
  };

  // Selection handlers
  const handleToggleSelect = (eventUuid: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(eventUuid)) next.delete(eventUuid);
      else next.add(eventUuid);
      return next;
    });
  };

  const handleSelectAllPage = (checked: boolean) => {
    if (checked) {
      const pageIds = paginatedEvents.map(e => e.event_uuid);
      setSelectedIds(prev => {
        const next = new Set(prev);
        pageIds.forEach(id => next.add(id));
        return next;
      });
    } else {
      const pageIds = new Set(paginatedEvents.map(e => e.event_uuid));
      setSelectedIds(prev => {
        const next = new Set(prev);
        pageIds.forEach(id => next.delete(id));
        return next;
      });
    }
  };

  const handleDeleteSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    setDeleting(true);
    try {
      const { error } = await supabase
        .from('alerts')
        .delete()
        .in('event_uuid', ids);

      if (error) throw error;

      toast({
        title: t('giel.events_deleted'),
        description: t('giel.events_deleted_desc', { count: ids.length }),
      });
      setSelectedIds(new Set());
      setShowDeleteDialog(false);
      fetchInfoEvents();
    } catch (err: any) {
      toast({ title: t('common.error'), description: `${t('giel.delete_error')}: ${err.message}`, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  // Pagination
  const totalPages = Math.ceil(events.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = Math.min(startIndex + itemsPerPage, events.length);
  const paginatedEvents = events.slice(startIndex, endIndex);
  const unreadCount = events.filter((e) => e.status !== 'resolved').length;
  const allPageSelected = paginatedEvents.length > 0 && paginatedEvents.every(e => selectedIds.has(e.event_uuid));
  const somePageSelected = paginatedEvents.some(e => selectedIds.has(e.event_uuid));

  const handleItemsPerPageChange = (value: string) => {
    setItemsPerPage(value === 'all' ? Number.MAX_SAFE_INTEGER : parseInt(value));
    setCurrentPage(1);
  };

  if (loading) {
    return (
      <Card className="animate-pulse">
        <CardContent className="p-6">
          <div className="h-32 bg-muted rounded"></div>
        </CardContent>
      </Card>);

  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            <Info className="h-5 w-5 text-primary" />
            {t('wsi.tab_event_log')}
            {unreadCount > 0 &&
            <Badge variant="secondary" className="ml-1 text-xs">
                {unreadCount} {t('giel.unread_count')}
              </Badge>
            }
          </h3>
          <p className="text-sm text-muted-foreground">
            {t('giel.site_subtitle', { count: events.length })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {selectedIds.size > 0 && (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setShowDeleteDialog(true)}
            >
              <Trash2 className="h-4 w-4 mr-2" />
              {t('giel.delete_selected', { count: selectedIds.size })}
            </Button>
          )}
          {unreadCount > 0 &&
          <Button variant="outline" size="sm" onClick={handleMarkAllRead} disabled={markingAll}>
              <CheckCheck className={`h-4 w-4 mr-2 ${markingAll ? 'animate-spin' : ''}`} />
              {t('giel.mark_all_read')}
            </Button>
          }
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder={t('giel.site_search_placeholder')}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchInfoEvents()}
          className="pl-10" />
      </div>

      {events.length === 0 ?
      <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Shield className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold text-muted-foreground mb-2">{t('giel.no_events')}</h3>
            <p className="text-sm text-muted-foreground text-center">
              {t('giel.site_no_events_desc')}
            </p>
          </CardContent>
        </Card> :

      <>
          {/* Pagination controls */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div className="flex items-center space-x-2">
              <span className="text-sm text-muted-foreground">{t('giel.show')}</span>
              <Select value={itemsPerPage === Number.MAX_SAFE_INTEGER ? 'all' : itemsPerPage.toString()} onValueChange={handleItemsPerPageChange}>
                <SelectTrigger className="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="10">10</SelectItem>
                  <SelectItem value="25">25</SelectItem>
                  <SelectItem value="50">50</SelectItem>
                  <SelectItem value="100">100</SelectItem>
                  <SelectItem value="all">{t('giel.all')}</SelectItem>
                </SelectContent>
              </Select>
              <span className="text-sm text-muted-foreground">{itemsPerPage === Number.MAX_SAFE_INTEGER ? '' : t('giel.per_page')}</span>
            </div>
            <div className="text-sm text-muted-foreground">
              {itemsPerPage === Number.MAX_SAFE_INTEGER ?
            t('giel.showing_all', { count: events.length }) :
            t('giel.showing_range', { start: startIndex + 1, end: endIndex, total: events.length })}
            </div>
          </div>

          {/* Table */}
          <div className="rounded-md border bg-muted/30">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allPageSelected}
                      onCheckedChange={(checked) => handleSelectAllPage(!!checked)}
                      aria-label={t('giel.select_all_page')}
                      className={somePageSelected && !allPageSelected ? 'opacity-50' : ''}
                    />
                  </TableHead>
                  <TableHead className="w-10"></TableHead>
                  <TableHead>{t('giel.date')}</TableHead>
                  <TableHead>{t('giel.domain')}</TableHead>
                  <TableHead>{t('giel.type')}</TableHead>
                  <TableHead>{t('giel.title_col')}</TableHead>
                  <TableHead>{t('giel.status')}</TableHead>
                  <TableHead>{t('giel.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedEvents.map((alert) => {
                const isRead = alert.status === 'resolved';
                const isSelected = selectedIds.has(alert.event_uuid);
                return (
                  <TableRow
                    key={alert.event_uuid}
                    className={cn(
                      !isRead && 'border-l-[3px] border-l-primary',
                      isSelected && 'bg-primary/5'
                    )}>
                      <TableCell className="w-10">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => handleToggleSelect(alert.event_uuid)}
                          aria-label={`${t('giel.select_event')}: ${alert.summary}`}
                        />
                      </TableCell>
                      <TableCell className="w-10 text-center">
                        {isRead ?
                      <MailOpen className="h-4 w-4 text-muted-foreground mx-auto" /> :
                      <Mail className="h-4 w-4 text-primary mx-auto" />
                      }
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDate(new Date(alert.occurred_at), 'dd/MM/yyyy HH:mm')}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">
                          {alert.domain}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">
                          {alert.event_type}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-xs">
                        <div className="truncate" title={alert.summary}>
                          {alert.summary}
                        </div>
                        {alert.description &&
                      <div className="text-xs text-muted-foreground truncate font-normal" title={alert.description}>
                            {alert.description}
                          </div>
                      }
                      </TableCell>
                      <TableCell>
                        <Badge
                        variant="outline"
                        className={cn(
                          "cursor-pointer select-none transition-colors",
                          isRead ?
                          "bg-muted/50 text-muted-foreground hover:bg-muted" :
                          "bg-primary/10 text-primary border-primary/20 hover:bg-primary/20"
                        )}
                        onClick={() => handleToggleRead(alert.event_uuid, alert.status)}>
                          {isRead ? t('giel.read') : t('giel.unread')}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenDrawer(alert)}
                        className="group h-9 px-3 gap-2 border border-border/40 hover:border-primary/30 hover:bg-primary/5 transition-all duration-200 font-medium">
                          <Eye className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
                          <span className="text-foreground/80 group-hover:text-foreground">{t('siem_p.view')}</span>
                        </Button>
                      </TableCell>
                    </TableRow>);
              })}
              </TableBody>
            </Table>
          </div>

          {/* Pagination */}
          {totalPages > 1 &&
        <div className="flex justify-center">
              <Pagination>
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                  href="#"
                  onClick={(e) => {e.preventDefault();if (currentPage > 1) setCurrentPage(currentPage - 1);}}
                  className={currentPage === 1 ? "pointer-events-none opacity-50" : ""} />
                  </PaginationItem>
                  {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
                let pageNum: number;
                if (totalPages <= 5) {
                  pageNum = i + 1;
                } else if (currentPage <= 3) {
                  pageNum = i + 1;
                } else if (currentPage >= totalPages - 2) {
                  pageNum = totalPages - 4 + i;
                } else {
                  pageNum = currentPage - 2 + i;
                }
                return (
                  <PaginationItem key={pageNum}>
                        <PaginationLink
                      href="#"
                      isActive={currentPage === pageNum}
                      onClick={(e) => {e.preventDefault();setCurrentPage(pageNum);}}>
                          {pageNum}
                        </PaginationLink>
                      </PaginationItem>);
              })}
                  <PaginationItem>
                    <PaginationNext
                  href="#"
                  onClick={(e) => {e.preventDefault();if (currentPage < totalPages) setCurrentPage(currentPage + 1);}}
                  className={currentPage === totalPages ? "pointer-events-none opacity-50" : ""} />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
        }
        </>
      }

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Trash2 className="h-5 w-5 text-destructive" />
              {t('giel.delete_title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('giel.delete_confirm', { count: selectedIds.size })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t('giel.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteSelected}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? t('giel.deleting') : t('giel.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Alert Drawer */}
      <AlertDrawer
        alert={selectedAlert}
        open={isDrawerOpen}
        onOpenChange={setIsDrawerOpen}
        onStateChange={handleStateChange}
        siteId={siteId}
        infoMode />
    </div>);

}
