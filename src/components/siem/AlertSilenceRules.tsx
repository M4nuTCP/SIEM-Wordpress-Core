import { useState, useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Bell, BellSlash as BellOff, MagnifyingGlass as Search, ShieldSlash as ShieldOff, Shield } from "@phosphor-icons/react";
import { ALERT_CATALOG } from "@/data/alertCatalog";
import { supabaseSilenceService } from "@/services/SupabaseSilenceService";
import { toast } from "sonner";
import { MuteRule } from "@/types";
import { useLanguage } from "@/contexts/LanguageContext";
import { isRecoverableFetchError } from "@/utils/recoverableFetchError";

interface AlertSilenceRulesProps {
  siteId?: string;
}

export function AlertSilenceRules({ siteId }: AlertSilenceRulesProps) {
  const { t } = useLanguage();
  const [silences, setSilences] = useState<MuteRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [togglingType, setTogglingType] = useState<string | null>(null);

  useEffect(() => {
    loadSilences();
  }, [siteId]);

  const loadSilences = async () => {
    try {
      setLoading(true);
      const result = await supabaseSilenceService.list({ siteId });
      setSilences(result.silences);
    } catch (error) {
      if (!isRecoverableFetchError(error)) {
        console.error('Error loading silences:', error);
        toast.error(t('common.error'));
      }
      setSilences([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSilenceToggle = async (alertType: string, currentlySilenced: boolean) => {
    setTogglingType(alertType);
    if (currentlySilenced) {
      const silence = silences.find(s => s.alertType === alertType && s.siteId === siteId);
      if (silence) {
        try {
          await supabaseSilenceService.delete(silence.id);
          toast.success(t('asr.reactivated').replace('{name}', ALERT_CATALOG[alertType]?.title || alertType));
          loadSilences();
        } catch (error) {
          toast.error(t('common.error'));
        }
      }
    } else {
      try {
        await supabaseSilenceService.create({
          alertType: alertType as any,
          siteId: siteId,
          reason: t('asr.reason_default'),
          duration: 'indefinite',
        });
        toast.success(t('asr.silenced').replace('{name}', ALERT_CATALOG[alertType]?.title || alertType));
        loadSilences();
      } catch (error) {
        toast.error(t('common.error'));
      }
    }
    setTogglingType(null);
  };

  const SILENCEABLE_ALERT_TYPES = [
    'auth.bruteforce',
    'brute_force_alert',
    'file_security_alert',
    'user_management_alert',
    'file_editor_alert',
    'file.editor_usage',
    'file_editor_used',
    'plugin_change_alert',
    'theme_change_alert',
    'core_update_alert',
    'suspicious_query_alert',
    'scanner_detected_alert',
  ] as const;

  const alertTypes = SILENCEABLE_ALERT_TYPES.filter(type => ALERT_CATALOG[type]);
  const filteredAlertTypes = alertTypes.filter(type =>
    ALERT_CATALOG[type]?.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
    type.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const isAlertSilenced = (alertType: string): boolean => {
    return silences.some(s =>
      s.alertType === alertType &&
      (s.siteId === siteId || s.siteId === null) &&
      (s.expiresAt === null || new Date(s.expiresAt) > new Date())
    );
  };

  const silencedCount = silences.filter(s => s.siteId === siteId || s.siteId === null).length;
  const activeCount = alertTypes.length - silencedCount;

  return (
    <div className="space-y-5">
      {/* Summary bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium text-primary">
          <Shield className="h-4 w-4" />
          {t('asr.active_count').replace('{count}', String(activeCount))}
        </div>
        <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm font-medium text-muted-foreground">
          <ShieldOff className="h-4 w-4" />
          {t('asr.silenced_count').replace('{count}', String(silencedCount))}
        </div>
        <div className="flex-1" />
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t('asr.search_placeholder')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 h-9 w-56"
          />
        </div>
      </div>

      {/* Alert cards grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="rounded-xl border border-border p-4 space-y-3">
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-1/3" />
            </div>
          ))}
        </div>
      ) : filteredAlertTypes.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <BellOff className="h-10 w-10 text-muted-foreground/40 mb-3" />
          <p className="text-sm text-muted-foreground">{t('asr.no_results')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredAlertTypes.map((alertType) => {
            const alert = ALERT_CATALOG[alertType];
            const silenced = isAlertSilenced(alertType);
            const isToggling = togglingType === alertType;

            return (
              <div
                key={alertType}
                className={`group relative rounded-xl border p-4 transition-all duration-200 ${
                  silenced
                    ? 'border-border bg-muted/40 opacity-75 hover:opacity-100'
                    : 'border-border bg-card hover:border-primary/30 hover:shadow-sm'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2">
                      {silenced ? (
                        <BellOff className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                      ) : (
                        <Bell className="h-4 w-4 text-primary flex-shrink-0" />
                      )}
                      <span className={`text-sm font-semibold truncate ${silenced ? 'text-muted-foreground line-through decoration-1' : 'text-foreground'}`}>
                        {alert.title}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2 pl-6">
                      {alert.description}
                    </p>
                    <div className="pl-6">
                      <Badge variant={silenced ? "secondary" : "outline"} className="text-[10px] px-1.5 py-0">
                        {alertType}
                      </Badge>
                    </div>
                  </div>
                  <Switch
                    checked={silenced}
                    onCheckedChange={() => handleSilenceToggle(alertType, silenced)}
                    disabled={isToggling}
                    className="flex-shrink-0 mt-0.5"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
