import { useState, useMemo } from "react";
import { useReportDeliveryLog } from "@/hooks/useReportDeliveryLog";
import { ALERT_RETENTION_DAYS } from "@/config/retention";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Download, CircleNotch as Loader2, WarningCircle as AlertCircle, PaperPlaneTilt as Send, MagnifyingGlass as Search, Info, Calendar as CalendarIcon, X } from "@phosphor-icons/react";
import { format, differenceInDays, startOfDay, endOfDay } from "date-fns";
import { cn } from "@/lib/utils";
import { es, enUS } from "date-fns/locale";
import { toast } from "@/hooks/use-toast";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useLanguage } from "@/contexts/LanguageContext";
import { LoadingSpinner } from "@/components/ui/loading-spinner";

export default function ReportDeliveryLog() {
  const { deliveries, isLoading, error, downloadReport } = useReportDeliveryLog();
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState<Date | undefined>();
  const [dateTo, setDateTo] = useState<Date | undefined>();
  const { t, language } = useLanguage();
  const loc = language === 'es' ? es : enUS;

  const allSiteIds = useMemo(() => {
    const ids = new Set<string>();
    deliveries.forEach((d) => (d.sites_filter || []).forEach((id) => ids.add(id)));
    return Array.from(ids);
  }, [deliveries]);

  const sitesQuery = useQuery({
    queryKey: ["site-names-for-deliveries", allSiteIds],
    enabled: allSiteIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase
        .from("sites")
        .select("id, domain")
        .in("id", allSiteIds);
      const map: Record<string, string> = {};
      (data || []).forEach((s: any) => { map[s.id] = s.domain; });
      return map;
    },
  });

  const siteNames = sitesQuery.data || {};

  const uniqueDomains = useMemo(() => {
    const domains: { id: string; name: string }[] = [];
    const seen = new Set<string>();
    allSiteIds.forEach((id) => {
      if (!seen.has(id)) {
        seen.add(id);
        domains.push({ id, name: siteNames[id] || id.slice(0, 8) + "…" });
      }
    });
    return domains.sort((a, b) => a.name.localeCompare(b.name));
  }, [allSiteIds, siteNames]);

  const filtered = useMemo(() => {
    return deliveries.filter((entry) => {
      if (statusFilter !== "all" && entry.send_status !== statusFilter) return false;
      if (domainFilter !== "all") {
        const hasDomain = (entry.sites_filter || []).includes(domainFilter);
        if (!hasDomain) return false;
      }
      if (dateFrom) {
        const entryDate = new Date(entry.created_at);
        if (entryDate < startOfDay(dateFrom)) return false;
      }
      if (dateTo) {
        const entryDate = new Date(entry.created_at);
        if (entryDate > endOfDay(dateTo)) return false;
      }
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const nameMatch = entry.report_name?.toLowerCase().includes(q);
        const domainMatch = (entry.sites_filter || []).some((id) =>
          siteNames[id]?.toLowerCase().includes(q)
        );
        if (!nameMatch && !domainMatch) return false;
      }
      return true;
    });
  }, [deliveries, statusFilter, domainFilter, dateFrom, dateTo, searchQuery, siteNames]);

  const expiringSoon = useMemo(() => {
    return deliveries.filter((d) => {
      const age = differenceInDays(new Date(), new Date(d.created_at));
      return age >= ALERT_RETENTION_DAYS - 7 && age < ALERT_RETENTION_DAYS;
    }).length;
  }, [deliveries]);

  const handleDownload = async (entry: any) => {
    setRegeneratingId(entry.id);
    try {
      await downloadReport(entry);
      toast({ title: t('rdl.pdf_downloaded') });
    } catch (err: any) {
      toast({ title: t('rdl.download_error'), description: err.message, variant: "destructive" });
    } finally {
      setRegeneratingId(null);
    }
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case "sent":
        return <Badge className="bg-primary/10 text-primary border-primary/30 hover:bg-primary/20">{t('rdl.sent')}</Badge>;
      case "partial":
        return <Badge className="bg-accent/50 text-accent-foreground border-accent hover:bg-accent/70">{t('rdl.partial')}</Badge>;
      case "failed":
        return <Badge variant="destructive">{t('rdl.failed')}</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  if (isLoading) {
    return (
      <LoadingSpinner />
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-2 text-muted-foreground">
        <AlertCircle className="h-8 w-8" />
        <p className="text-sm">{t('rdl.load_error')}</p>
      </div>
    );
  }

  if (deliveries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground">
        <Send className="h-10 w-10 opacity-40" />
        <p className="text-sm font-medium">{t('rdl.no_deliveries')}</p>
        <p className="text-xs">{t('rdl.no_deliveries_desc')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-4 py-3">
        <Info className="h-4 w-4 text-muted-foreground shrink-0" />
        <p className="text-xs text-muted-foreground">
          {t('rdl.retention_info')} <span className="font-semibold text-foreground">{ALERT_RETENTION_DAYS} {t('rdl.days')}</span>.
          {expiringSoon > 0 && (
            <span className="ml-1 text-destructive">
              {expiringSoon} {expiringSoon !== 1 ? t('rdl.deliveries') : t('rdl.delivery')} {expiringSoon !== 1 ? t('rdl.expiring_soon_plural') : t('rdl.expiring_soon')}.
            </span>
          )}
        </p>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t('rdl.search_name')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 h-9"
          />
        </div>
        <Select value={domainFilter} onValueChange={setDomainFilter}>
          <SelectTrigger className="w-[180px] h-9">
            <SelectValue placeholder={t('ra.domains')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('rdl.all_domains')}</SelectItem>
            {uniqueDomains.map((d) => (
              <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[130px] h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('rdl.all')}</SelectItem>
            <SelectItem value="sent">{t('rdl.sent')}</SelectItem>
            <SelectItem value="partial">{t('rdl.partial')}</SelectItem>
            <SelectItem value="failed">{t('rdl.failed')}</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1.5">
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className="h-9 w-[145px] justify-start text-left text-xs font-normal text-foreground">
                <CalendarIcon className="mr-1.5 h-3.5 w-3.5" />
                {dateFrom ? format(dateFrom, "dd/MM/yyyy") : t('rdl.from')}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar mode="single" selected={dateFrom} onSelect={setDateFrom} initialFocus className={cn("p-3 pointer-events-auto")} locale={loc} />
            </PopoverContent>
          </Popover>
          <span className="text-xs text-muted-foreground">–</span>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className="h-9 w-[145px] justify-start text-left text-xs font-normal text-foreground">
                <CalendarIcon className="mr-1.5 h-3.5 w-3.5" />
                {dateTo ? format(dateTo, "dd/MM/yyyy") : t('rdl.to')}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar mode="single" selected={dateTo} onSelect={setDateTo} initialFocus className={cn("p-3 pointer-events-auto")} locale={loc} />
            </PopoverContent>
          </Popover>
          {(dateFrom || dateTo) && (
            <Button variant="ghost" size="icon" className="h-9 w-9" onClick={() => { setDateFrom(undefined); setDateTo(undefined); }}>
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground ml-auto">
          {filtered.length} {t('rdl.of')} {deliveries.length} {deliveries.length !== 1 ? t('rdl.deliveries') : t('rdl.delivery')}
        </p>
      </div>

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('rdl.name')}</TableHead>
              <TableHead>{t('rdl.domains_col')}</TableHead>
              <TableHead>{t('rdl.period')}</TableHead>
              <TableHead>{t('rdl.recipients_col')}</TableHead>
              <TableHead>{t('rdl.status')}</TableHead>
              <TableHead>{t('rdl.date')}</TableHead>
              <TableHead className="text-right">{t('rdl.action')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell className="font-medium max-w-[180px] truncate" title={entry.report_name}>
                  {entry.report_name}
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    {(entry.sites_filter || []).slice(0, 2).map((siteId, i) => (
                      <span key={i} className="text-xs text-muted-foreground truncate max-w-[130px]" title={siteNames[siteId] || siteId}>
                        {siteNames[siteId] || siteId.slice(0, 8) + "…"}
                      </span>
                    ))}
                    {(entry.sites_filter || []).length > 2 && (
                      <span className="text-xs text-muted-foreground">
                        +{(entry.sites_filter || []).length - 2} {t('rdl.more')}
                      </span>
                    )}
                    {(!entry.sites_filter || entry.sites_filter.length === 0) && (
                      <span className="text-xs text-muted-foreground">{t('rdl.all_sites')}</span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                  {entry.period_start && entry.period_end
                    ? `${format(new Date(entry.period_start), "dd MMM", { locale: loc })} – ${format(new Date(entry.period_end), "dd MMM yyyy", { locale: loc })}`
                    : "—"}
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    {(entry.recipients || []).slice(0, 2).map((r, i) => (
                      <span key={i} className="text-xs text-muted-foreground truncate max-w-[150px]" title={r}>
                        {r}
                      </span>
                    ))}
                    {(entry.recipients || []).length > 2 && (
                      <span className="text-xs text-muted-foreground">
                        +{entry.recipients.length - 2} {t('rdl.more')}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell>{statusBadge(entry.send_status)}</TableCell>
                <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                  {format(new Date(entry.created_at), "dd/MM/yyyy HH:mm")}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleDownload(entry)}
                    disabled={regeneratingId === entry.id || !entry.generation_params || Object.keys(entry.generation_params).length === 0}
                  >
                    {regeneratingId === entry.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span className="ml-1.5">{t('rdl.download_pdf')}</span>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}