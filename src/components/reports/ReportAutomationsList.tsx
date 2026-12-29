import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useReportAutomations } from "@/hooks/useReportAutomations";
import { useReportTemplates } from "@/hooks/useReportTemplates";
import { useSites } from "@/hooks/useSites";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { Plus, DotsThreeVertical as MoreVertical, Pencil, Trash as Trash2, Repeat, Clock, Envelope as Mail, Calendar, Pause, Globe, CheckCircle as CheckCircle2, XCircle, FileText, Warning as AlertTriangle, Play } from "@phosphor-icons/react";
import { toast } from "sonner";
import { format } from "date-fns";
import { es, enUS } from "date-fns/locale";
import { Skeleton } from "@/components/ui/skeleton";
import { useLanguage } from "@/contexts/LanguageContext";
import { getDefaultTimezone } from "@/utils/timezone";

export default function ReportAutomationsList() {
  const navigate = useNavigate();
  const { automations, loading, deleteAutomation, toggleAutomation, triggerManualRun, refetch } = useReportAutomations();
  const [manualRunId, setManualRunId] = useState<string | null>(null);
  const { templates } = useReportTemplates();
  const { sites } = useSites();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const { t, language } = useLanguage();
  const loc = language === 'es' ? es : enUS;

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await deleteAutomation(deleteId);
      toast.success(t('ra.deleted'));
    } catch {
      toast.error(t('ra.delete_error'));
    } finally {
      setDeleteId(null);
    }
  };

  const frequencyLabel = (f: string) => {
    switch (f) {
      case 'weekly': return t('ra.freq_weekly');
      case 'monthly': return t('ra.freq_monthly');
      case 'quarterly': return t('ra.freq_quarterly');
      default: return t('ra.freq_custom');
    }
  };

  const getSiteNames = (siteIds: string[]) => {
    if (!siteIds || siteIds.length === 0) return [];
    return siteIds.map(id => {
      const site = sites.find(s => s.id === id);
      return site?.domain || id.slice(0, 8);
    });
  };

  const formatTime = (hour: number) => {
    return `${String(hour).padStart(2, '0')}:00`;
  };

  const formatInTimezone = (isoDate: string, tz: string) => {
    try {
      return new Date(isoDate).toLocaleString(language === 'es' ? 'es-ES' : 'en-GB', {
        timeZone: tz || getDefaultTimezone(),
        day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });
    } catch {
      return new Date(isoDate).toLocaleString(language === 'es' ? 'es-ES' : 'en-GB');
    }
  };

  const handleManualRun = async (id: string) => {
    setManualRunId(id);
    try {
      await triggerManualRun(id);
      toast.success(t('ra.report_sent'));
      refetch();
    } catch (err: any) {
      const msg = err?.message || "Unknown error";
      toast.error(`${t('ra.run_error')}: ${msg}`);
    } finally {
      setManualRunId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-48" />
        {[1, 2].map(i => <Skeleton key={i} className="h-32 w-full" />)}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{t('ra.title')}</h2>
          <p className="text-sm text-muted-foreground">{"\n"}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => navigate("/app/reports/automation/bulk")} size="sm" className="gap-2">
            <Repeat className="h-4 w-4" />
            {t('ra.bulk_create')}
          </Button>
          <Button onClick={() => navigate("/app/reports/automation/new")} size="sm" className="gap-2">
            <Plus className="h-4 w-4" />
            {t('ra.new_automation')}
          </Button>
        </div>
      </div>

      {automations.length === 0 ? (
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <Repeat className="h-10 w-10 text-muted-foreground mb-3" />
          <h3 className="text-sm font-semibold">{t('ra.no_automations')}</h3>
          <p className="text-xs text-muted-foreground max-w-sm mb-4">{"\n"}</p>
          <Button onClick={() => navigate("/app/reports/automation/new")} size="sm" className="gap-2">
            <Plus className="h-4 w-4" />
            {t('ra.create_automation')}
          </Button>
        </Card>
      ) : (
        <div className="space-y-3">
          {automations.map(auto => {
            const tmpl = templates.find(t => t.id === auto.template_id);
            const siteNames = getSiteNames(auto.site_ids || []);
            const recipients = auto.recipients?.filter(r => r.trim()) || [];

            return (
              <Card key={auto.id} className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Switch
                      checked={auto.enabled}
                      onCheckedChange={(v) => toggleAutomation(auto.id, v)}
                    />
                    <h3 className="text-sm font-semibold text-foreground truncate">{auto.name}</h3>
                    {!auto.enabled && (
                      <Badge variant="outline" className="text-[10px] gap-1 shrink-0 bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-400 dark:border-amber-800">
                        <Pause className="h-2.5 w-2.5" />
                        {t('ra.paused')}
                      </Badge>
                    )}
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline" className="text-[10px] gap-1">
                        <Repeat className="h-2.5 w-2.5" />
                        {frequencyLabel(auto.frequency)}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] gap-1">
                        <Calendar className="h-2.5 w-2.5" />
                        {t('ra.day_at')} {auto.day_of_execution} · {formatTime(auto.hour_of_execution)}
                      </Badge>
                      {tmpl && (
                        <Badge variant="secondary" className="text-[10px] gap-1">
                          <FileText className="h-2.5 w-2.5" />
                          {tmpl.name}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => navigate(`/app/reports/automation/${auto.id}`)}>
                        <Pencil className="h-4 w-4 mr-2" /> {t('ra.edit')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => handleManualRun(auto.id)}
                        disabled={manualRunId === auto.id}
                      >
                        <Play className="h-4 w-4 mr-2" />
                        {manualRunId === auto.id ? t('ra.sending') : t('ra.send_now')}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive" onClick={() => setDeleteId(auto.id)}>
                        <Trash2 className="h-4 w-4 mr-2" /> {t('ra.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div className="grid grid-cols-4 gap-4 text-xs pl-[52px]">
                  <div className="flex items-start gap-2 text-muted-foreground min-w-0">
                    <Globe className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-medium text-foreground/60 uppercase tracking-wider mb-0.5">{t('ra.domains')}</p>
                      {siteNames.length > 0
                        ? siteNames.map((name, i) => (
                            <p key={i} className="truncate">{name}</p>
                          ))
                        : <p className="italic">{t('ra.no_domains')}</p>}
                    </div>
                  </div>

                  <div className="flex items-start gap-2 text-muted-foreground min-w-0">
                    <Mail className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-medium text-foreground/60 uppercase tracking-wider mb-0.5">{t('ra.recipients')}</p>
                      {recipients.length > 0
                        ? recipients.map((r, i) => (
                            <p key={i} className="truncate">{r}</p>
                          ))
                        : <p className="italic">{t('ra.no_recipients')}</p>}
                    </div>
                  </div>

                  <div className="flex items-start gap-2 text-muted-foreground min-w-0">
                    {(() => {
                      if (!auto.last_run) {
                        return <Clock className="h-3.5 w-3.5 mt-0.5 shrink-0" />;
                      }
                      const ss = auto.last_send_status;
                      const rs = auto.last_report_status;
                      if (rs === 'failed' || ss === 'failed') {
                        return <XCircle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-destructive" />;
                      }
                      if (ss === 'partial') {
                        return <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-500" />;
                      }
                      if (ss === 'sent') {
                        return <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-500" />;
                      }
                      return <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-500" />;
                    })()}
                    <div>
                      <p className="text-[10px] font-medium text-foreground/60 uppercase tracking-wider mb-0.5">{t('ra.last_send')}</p>
                      {auto.last_run
                        ? <p>{formatInTimezone(auto.last_run, auto.timezone)}</p>
                        : <p className="italic">{t('ra.not_run')}</p>}
                    </div>
                  </div>

                  <div className="flex items-start gap-2 text-muted-foreground min-w-0">
                    <Clock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] font-medium text-foreground/60 uppercase tracking-wider mb-0.5">{t('ra.next_run')}</p>
                      {auto.next_run && auto.enabled
                        ? <p>{formatInTimezone(auto.next_run, auto.timezone)}</p>
                        : <p className="italic">—</p>}
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ra.delete_confirm')}</AlertDialogTitle>
            <AlertDialogDescription>{t('ra.delete_desc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('ra.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{t('ra.delete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}