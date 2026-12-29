import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  ArrowRight,
  ArrowsClockwise,
  CalendarBlank,
  CheckCircle,
  CircleDashed,
  Envelope as Mail,
  HourglassMedium,
  Pause,
  PauseCircle,
  Robot,
  MagnifyingGlass as Search,
  DotsSixVertical as GripVertical,
  Users,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { format, formatDistanceToNow } from "date-fns";
import { es, enGB } from "date-fns/locale";
import type { DomainOverview } from "@/hooks/useAutomatedDomainOverview";
import { useDismissedFailedDeliveries } from "@/hooks/useDismissedFailedDeliveries";
import { useDomainCardOrder, applyDomainOrder } from "@/hooks/useDomainCardOrder";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";

interface AutomatedDomainCardsProps {
  data: DomainOverview[];
  isLoading: boolean;
}

type StatusFilter = "all" | "sent" | "partial" | "failed" | "never" | "paused";
type FrequencyFilter = "all" | "weekly" | "monthly" | "quarterly" | "custom";

function getInitials(domain: string): string {
  const cleaned = domain.replace(/^https?:\/\//, "").replace(/^www\./, "");
  const letters = cleaned.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase();
  return letters || "??";
}

export function AutomatedDomainCards({ data, isLoading }: AutomatedDomainCardsProps) {
  const { t, language } = useLanguage();
  const loc = language === "es" ? es : enGB;
  const { dismissedIds, dismiss } = useDismissedFailedDeliveries();
  const { order, move } = useDomainCardOrder();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [frequencyFilter, setFrequencyFilter] = useState<FrequencyFilter>("all");
  const [dragState, setDragState] = useState<{ id: string } | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matching = data.filter((d) => {
      if (q) {
        const haystack = `${d.domain} ${d.site_name}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (statusFilter !== "all") {
        const lastStatus = (d.lastSend?.send_status || "").toLowerCase();
        if (statusFilter === "paused") {
          if (d.hasActiveAutomation) return false;
        } else if (statusFilter === "never") {
          if (d.lastSend) return false;
        } else if (lastStatus !== statusFilter) {
          return false;
        }
      }
      if (frequencyFilter !== "all") {
        const matchesFrequency = d.automations.some((a) => a.frequency === frequencyFilter);
        if (!matchesFrequency) return false;
      }
      return true;
    });
    return applyDomainOrder(matching, order);
  }, [data, search, statusFilter, frequencyFilter, order]);

  const flowStatusIcon = (status: string | undefined | null) => {
    const s = (status || "").toLowerCase();
    if (s === "sent") return <CheckCircle weight="fill" className="h-5 w-5 text-primary shrink-0" />;
    if (s === "partial") return <WarningCircle weight="fill" className="h-5 w-5 text-warning shrink-0" />;
    if (s === "failed") return <XCircle weight="fill" className="h-5 w-5 text-destructive shrink-0" />;
    if (s === "pending") return <HourglassMedium className="h-5 w-5 text-muted-foreground shrink-0" />;
    return <CircleDashed className="h-5 w-5 text-muted-foreground/50 shrink-0" />;
  };

  const statusLabel = (status: string | undefined | null) => {
    const s = (status || "").toLowerCase();
    return ["sent", "partial", "failed", "pending"].includes(s) ? t(`dac.status.${s}`) : s || "—";
  };

  const miniStatusDot = (status: string | undefined | null) => {
    const s = (status || "").toLowerCase();
    const colour =
      s === "sent"
        ? "bg-primary"
        : s === "partial"
          ? "bg-warning"
          : s === "failed"
            ? "bg-destructive"
            : "bg-muted-foreground/40";
    return <span className={cn("inline-block h-2 w-2 rounded-full shrink-0", colour)} aria-hidden />;
  };

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="animate-pulse">
            <CardHeader>
              <div className="h-5 w-32 bg-muted rounded" />
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <div className="h-4 w-3/4 bg-muted rounded" />
                <div className="h-4 w-1/2 bg-muted rounded" />
                <div className="h-4 w-2/3 bg-muted rounded" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-16 text-center">
          <Robot className="h-12 w-12 text-muted-foreground mb-4" />
          <h3 className="text-base font-semibold mb-1">{t("dac.empty_title")}</h3>
          <p className="text-sm text-muted-foreground max-w-sm">{t("dac.empty_desc")}</p>
        </CardContent>
      </Card>
    );
  }

  // Solo automatizaciones activas: una pausada puede conservar next_run en BD
  // pero no va a enviar, mostrarlo sería un dato fantasma.
  const nextRunFor = (overview: DomainOverview): { date: Date | null; frequency: string | null } => {
    const candidates = overview.automations
      .filter((a) => a.enabled)
      .map((a) => (a.next_run ? new Date(a.next_run) : null))
      .filter((d): d is Date => d !== null && Number.isFinite(d.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());
    if (candidates.length === 0) return { date: null, frequency: null };
    const earliest = candidates[0];
    const owningAuto = overview.automations.find(
      (a) => a.enabled && a.next_run && new Date(a.next_run).getTime() === earliest.getTime()
    );
    return { date: earliest, frequency: owningAuto?.frequency ?? null };
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t("dac.search_placeholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-9"
          />
        </div>

        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
          <SelectTrigger className="w-[160px] h-9">
            <SelectValue placeholder={t("dac.filter_status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("dac.all")}</SelectItem>
            <SelectItem value="sent">{t("dac.status.sent")}</SelectItem>
            <SelectItem value="partial">{t("dac.status.partial")}</SelectItem>
            <SelectItem value="failed">{t("dac.status.failed")}</SelectItem>
            <SelectItem value="never">{t("dac.status_never")}</SelectItem>
            <SelectItem value="paused">{t("dac.status_paused")}</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={frequencyFilter}
          onValueChange={(v) => setFrequencyFilter(v as FrequencyFilter)}
        >
          <SelectTrigger className="w-[160px] h-9">
            <SelectValue placeholder={t("dac.filter_frequency")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("dac.all")}</SelectItem>
            <SelectItem value="weekly">{t("dac.frequency.weekly")}</SelectItem>
            <SelectItem value="monthly">{t("dac.frequency.monthly")}</SelectItem>
            <SelectItem value="quarterly">{t("dac.frequency.quarterly")}</SelectItem>
            <SelectItem value="custom">{t("dac.frequency.custom")}</SelectItem>
          </SelectContent>
        </Select>

        <p className="text-sm text-muted-foreground ml-auto">
          {filtered.length} {t("dac.of")} {data.length} {t("dac.domains")}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((d) => {
          const lastStatus = d.lastSend?.send_status || null;
          const lastDate = d.lastSend?.created_at ? new Date(d.lastSend.created_at) : null;
          const { date: nextDate, frequency } = nextRunFor(d);
          const failed30d = d.stats30d.failed + d.stats30d.partial;
          const allPaused = !d.hasActiveAutomation;
          const totalRecipients = d.automations.reduce(
            (n, a) => n + (a.email_enabled ? a.recipients_count : 0),
            0
          );
          const primaryFrequency = frequency ?? d.automations[0]?.frequency ?? null;
          const nextIsOverdue = nextDate ? nextDate.getTime() < Date.now() : false;
          const isFailedAndActive =
            d.hasActiveAutomation &&
            !!d.lastSend &&
            (d.lastSend.send_status || "").toLowerCase() === "failed" &&
            !dismissedIds.has(d.lastSend.id);

          return (
            <Card
              key={d.site_id}
              draggable
              onDragStart={() => setDragState({ id: d.site_id })}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragState && dragState.id !== d.site_id) setDragOverId(d.site_id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragState && dragState.id !== d.site_id) {
                  move(
                    dragState.id,
                    d.site_id,
                    data.map((x) => x.site_id)
                  );
                }
                setDragState(null);
                setDragOverId(null);
              }}
              onDragEnd={() => {
                setDragState(null);
                setDragOverId(null);
              }}
              className={cn(
                "overflow-hidden transition-colors",
                allPaused && "border-warning/40 bg-warning/[0.03]",
                isFailedAndActive && "border-destructive border-2 cursor-pointer hover:bg-destructive/5",
                dragOverId === d.site_id && "ring-2 ring-primary/50",
                dragState?.id === d.site_id && "opacity-40"
              )}
              onClick={isFailedAndActive ? () => dismiss(d.lastSend!.id) : undefined}
              title={isFailedAndActive ? t("dac.dismiss_hint") : undefined}
            >
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base min-w-0">
                    <GripVertical className="h-4 w-4 text-muted-foreground/40 cursor-grab active:cursor-grabbing shrink-0" />
                    <Avatar className="h-6 w-6 shrink-0">
                      <AvatarImage src={d.avatar_url || ""} alt={d.domain} />
                      <AvatarFallback className="text-[10px]">{getInitials(d.domain)}</AvatarFallback>
                    </Avatar>
                    <span className="truncate" title={d.domain}>
                      {d.domain}
                    </span>
                  </CardTitle>
                  <div className="flex items-center gap-1 shrink-0">
                    {allPaused ? (
                      <Badge className="bg-warning/15 text-warning border-warning/30 hover:bg-warning/20 gap-1 text-[10px]">
                        <Pause weight="fill" className="h-3 w-3" /> {t("dac.status_paused")}
                      </Badge>
                    ) : d.pausedCount > 0 ? (
                      <Badge variant="outline" className="text-warning border-warning/30 gap-1 text-[10px]">
                        <Pause className="h-3 w-3" />
                        {t("dac.paused_count").replace("{count}", String(d.pausedCount))}
                      </Badge>
                    ) : null}
                    {d.automations.length > 1 && (
                      <Badge variant="outline" className="text-[10px]">
                        {t("dac.multiple_autos").replace("{count}", String(d.automations.length))}
                      </Badge>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className={cn("space-y-3 pt-0", allPaused && "opacity-70")}>
                <div className="flex items-center gap-3 text-xs text-muted-foreground min-w-0">
                  <span className="flex items-center gap-1.5 min-w-0 flex-1">
                    <Robot className="h-3.5 w-3.5 shrink-0" />
                    <span
                      className="truncate"
                      title={d.automations.map((a) => a.name).join(", ")}
                    >
                      {d.automations.length === 1
                        ? d.automations[0].name
                        : t("dac.multiple_autos").replace("{count}", String(d.automations.length))}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    <Users className="h-3.5 w-3.5" />
                    {totalRecipients > 0 ? totalRecipients : t("dac.no_recipients")}
                  </span>
                  {primaryFrequency && (
                    <span className="flex items-center gap-1 shrink-0">
                      <ArrowsClockwise className="h-3.5 w-3.5" />
                      {t(`dac.frequency.${primaryFrequency}`)}
                    </span>
                  )}
                </div>

                <div className="flex items-stretch rounded-lg border border-border/60 bg-muted/30 overflow-hidden">
                  <div className="flex-1 min-w-0 p-2.5 flex items-center gap-2.5">
                    {flowStatusIcon(lastStatus)}
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        {t("dac.last_send")}
                      </p>
                      {lastDate ? (
                        <p className="text-xs font-medium leading-snug">
                          {format(lastDate, "dd MMM", { locale: loc })}
                          <span className="ml-1 font-normal text-muted-foreground">
                            · {statusLabel(lastStatus)}
                          </span>
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground italic leading-snug">
                          {t("dac.never_sent")}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center px-0.5 text-muted-foreground/50" aria-hidden>
                    <ArrowRight className="h-4 w-4" weight="bold" />
                  </div>

                  <div className="flex-1 min-w-0 p-2.5 flex items-center gap-2.5">
                    {allPaused || !nextDate ? (
                      <>
                        <PauseCircle weight="fill" className="h-5 w-5 text-warning shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            {t("dac.flow_next")}
                          </p>
                          <p className="text-xs text-warning leading-snug">{t("dac.paused_no_next")}</p>
                        </div>
                      </>
                    ) : (
                      <>
                        <CalendarBlank className="h-5 w-5 text-primary shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            {t("dac.flow_next")}
                          </p>
                          <p className="text-xs font-medium leading-snug">
                            {format(nextDate, "dd MMM", { locale: loc })}
                            <span className="ml-1 font-normal text-muted-foreground">
                              ·{" "}
                              {nextIsOverdue
                                ? t("dac.due_now")
                                : formatDistanceToNow(nextDate, { addSuffix: true, locale: loc })}
                            </span>
                          </p>
                        </div>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Mail className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {t("dac.stats_30d")
                      .replace("{total}", String(d.stats30d.total))
                      .replace("{failed}", String(failed30d))}
                    {failed30d > 0 && (
                      <span className="ml-1 text-destructive font-medium">●</span>
                    )}
                  </span>
                </div>

                {d.recentSends.length > 0 && (
                  <div className="pt-2 border-t border-border/60">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">
                      {t("dac.recent_sends")}
                    </p>
                    <ul className="space-y-1.5">
                      {d.recentSends.map((s) => (
                        <li key={s.id} className="flex items-center gap-2 text-xs">
                          {miniStatusDot(s.send_status)}
                          <span className="text-muted-foreground shrink-0 tabular-nums">
                            {s.created_at
                              ? format(new Date(s.created_at), "dd MMM", { locale: loc })
                              : "—"}
                          </span>
                          <span className="truncate" title={s.report_name}>
                            {s.report_name}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export default AutomatedDomainCards;
