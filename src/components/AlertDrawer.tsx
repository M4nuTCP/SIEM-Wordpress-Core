import type { GroupStatus, GroupStatusResult } from '@/utils/groupStatusResult';
import { useState, useEffect } from "react";
import { Alert, AlertState } from "@/types";
import { AlertWithMeta as CanonicalAlertWithMeta } from "@/types/canonical-alerts";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Separator } from "@/components/ui/separator";
import { CaretDown as ChevronDown, Clock, Check, SpeakerSlash as VolumeX, User, Globe, Calendar, Key, Shield, FileText, ChatCircle as MessageSquare, ClockCounterClockwise as History, ArrowSquareOut as ExternalLink, Warning as AlertTriangle, HardDrives as Server, Palette, Database, Pulse as Activity, UserCircle as UserCheck, FloppyDisk as Save, Trash as Trash2, Selection as Ungroup } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { ALERT_CATALOG } from "@/data/alertCatalog";
import { ManualIPBlockDialog } from "@/components/mitigation/ManualIPBlockDialog";
import { CloudflareBadge } from "@/components/mitigation/CloudflareGuard";
import { buildNonTechnicalDescription } from "@/utils/nonTechnicalDescriptionBuilder";
import { isSuspiciousQueryType } from "../../supabase/functions/_shared/suspicious-query-presentation";
import { useLanguage } from "@/contexts/LanguageContext";
import { MitigationService } from "@/services/MitigationService";
interface AlertDrawerProps {
  alert: Alert | CanonicalAlertWithMeta | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStateChange?: (alertId: string, newState: AlertState | 'acknowledged' | 'resolved' | 'open', reason?: string) => void | GroupStatusResult | Promise<void | GroupStatusResult>;
  onDelete?: (alertId: string) => void;
  onUngroup?: (groupId: string) => void | Promise<void>;
  siteId?: string;
  demoAnalysts?: AnalystUser[];
  readonlyMode?: boolean;
  infoMode?: boolean;
}
interface AnalystUser {
  user_id: string;
  email: string | null;
  full_name: string | null;
  username: string | null;
}
type AlertSectionKey = 'general' | 'fileEvidence' | 'technicalDetails' | 'nonTechnical' | 'mitigation' | 'resolutionNote';
type ResolutionDisposition = '' | 'false_positive' | 'malicious' | 'duplicate' | 'benign' | 'needs_monitoring';

const RESOLUTION_DISPOSITIONS: Array<{ value: Exclude<ResolutionDisposition, ''>; en: string; es: string }> = [
  { value: 'malicious', en: 'Malicious', es: 'Malicioso' },
  { value: 'false_positive', en: 'False positive', es: 'Falso positivo' },
  { value: 'duplicate', en: 'Duplicate', es: 'Duplicado' },
  { value: 'benign', en: 'Benign / Expected', es: 'Benigno / Esperado' },
  { value: 'needs_monitoring', en: 'Needs monitoring', es: 'Requiere seguimiento' }
];
// The classification is stored as the first line of the note, in the language of the author.
const RESOLUTION_CLASSIFICATION_PREFIX = { en: 'Classification: ', es: 'Clasificación: ' };

const splitResolutionNote = (note: string | null | undefined): { disposition: ResolutionDisposition; note: string } => {
  const value = (note || '').trim();
  const prefix = Object.values(RESOLUTION_CLASSIFICATION_PREFIX).find((item) => value.startsWith(item));
  if (!prefix) {
    return { disposition: '', note: value };
  }

  const [firstLine, ...rest] = value.split('\n');
  const rawLabel = firstLine.slice(prefix.length).trim().toLowerCase();
  const disposition = RESOLUTION_DISPOSITIONS.find((item) =>
    item.en.toLowerCase() === rawLabel || item.es.toLowerCase() === rawLabel || item.value === rawLabel
  )?.value || '';

  return {
    disposition,
    note: rest.join('\n').trim()
  };
};

const buildResolutionNote = (disposition: ResolutionDisposition, note: string, language: 'en' | 'es'): string | null => {
  const cleanNote = note.trim();
  const label = RESOLUTION_DISPOSITIONS.find((item) => item.value === disposition)?.[language];

  if (!label) return cleanNote || null;
  return cleanNote
    ? RESOLUTION_CLASSIFICATION_PREFIX[language] + label + '\n\n' + cleanNote
    : RESOLUTION_CLASSIFICATION_PREFIX[language] + label;
};

const getSeverityColor = (severity: string) => {
  switch (severity) {
    case 'critical':
      return 'bg-destructive text-destructive-foreground';
    case 'high':
      return 'bg-warning text-warning-foreground';
    case 'medium':
      return 'bg-warning/60 text-warning-foreground';
    case 'low':
      return 'bg-info text-info-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
};
const getStateColor = (state: AlertState | string) => {
  switch (state) {
    case 'open':
      return 'bg-destructive text-destructive-foreground';
    case 'ack':
      return 'bg-warning text-warning-foreground';
    case 'acknowledged':
      return 'bg-warning text-warning-foreground';
    case 'resolved':
      return 'bg-success text-success-foreground';
    case 'muted':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
};
const getAlertTitle = (type: string): string => {
  if (ALERT_CATALOG[type]) {
    return ALERT_CATALOG[type].title;
  }
  // Convertir "bruteforce_login" → "Bruteforce Login"
  return type.split('_').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
};
const getAlertSeverity = (type: string, fallbackSeverity: string): string => {
  if (ALERT_CATALOG[type]) {
    return ALERT_CATALOG[type].severity;
  }
  return fallbackSeverity || 'medium';
};
const getMitigationSteps = (type: string, fallback: string): string => {
  if (ALERT_CATALOG[type]) {
    return ALERT_CATALOG[type].mitigation;
  }
  return fallback;
};
const getAlertDescription = (type: string, fallbackDescription: string): string => {
  if (ALERT_CATALOG[type]) {
    return ALERT_CATALOG[type].description;
  }
  return fallbackDescription;
};

const getStringDetail = (details: unknown, keys: string[]): string | null => {
  if (!details || typeof details !== 'object') return null;
  const record = details as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
};

const getNestedRecord = (details: unknown, key: string): Record<string, unknown> => {
  if (!details || typeof details !== 'object') return {};
  const value = (details as Record<string, unknown>)[key];
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
};

const getNumberDetail = (details: unknown, keys: string[]): number | null => {
  if (!details || typeof details !== 'object') return null;
  const record = details as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
};

const getBooleanDetail = (details: unknown, keys: string[]): boolean | null => {
  if (!details || typeof details !== 'object') return null;
  const record = details as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') return true;
      if (normalized === 'false') return false;
    }
  }
  return null;
};

const formatBytes = (bytes: number | null): string | null => {
  if (bytes === null) return null;
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
};

const shortenHash = (hash: string | null): string | null => {
  if (!hash) return null;
  return hash.length > 24 ? hash.slice(0, 16) + '...' + hash.slice(-8) : hash;
};

const buildVirusTotalFileUrl = (sha256: string | null, md5: string | null): string | null => {
  const hash = sha256 || md5;
  return hash ? `https://www.virustotal.com/gui/file/${encodeURIComponent(hash)}` : null;
};
export function AlertDrawer({
  alert,
  open,
  onOpenChange,
  onStateChange,
  onDelete,
  onUngroup,
  siteId,
  demoAnalysts,
  readonlyMode = false,
  infoMode = false
}: AlertDrawerProps) {
  const [stateChangeReason, setStateChangeReason] = useState('');
  const [isPayloadExpanded, setIsPayloadExpanded] = useState(false);
  const [analysts, setAnalysts] = useState<AnalystUser[]>([]);
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const [selectedAnalyst, setSelectedAnalyst] = useState<string>('');
  const [resolutionDisposition, setResolutionDisposition] = useState<ResolutionDisposition>('');
  const [resolutionNote, setResolutionNote] = useState<string>('');
  const [editableSummary, setEditableSummary] = useState<string>('');
  const [isBlockIPDialogOpen, setIsBlockIPDialogOpen] = useState(false);
  const [quarantineAction, setQuarantineAction] = useState<'restore' | 'delete' | null>(null);
  const [pendingQuarantineAction, setPendingQuarantineAction] = useState<'restore' | 'delete' | null>(null);
  const [localQuarantineStatus, setLocalQuarantineStatus] = useState<'restored' | 'deleted' | null>(null);
  const [isUnsavedDialogOpen, setIsUnsavedDialogOpen] = useState(false);
  const [openSections, setOpenSections] = useState<Record<AlertSectionKey, boolean>>({
    general: true,
    fileEvidence: true,
    technicalDetails: true,
    nonTechnical: true,
    mitigation: true,
    resolutionNote: true
  });
  const [initialFormState, setInitialFormState] = useState({
    status: '',
    analyst: '',
    disposition: '' as ResolutionDisposition,
    note: '',
    summary: ''
  });
  const {
    toast
  } = useToast();
  const { t, language } = useLanguage();
  const toggleSection = (section: AlertSectionKey) => {
    setOpenSections((current) => ({ ...current, [section]: !current[section] }));
  };
  const renderSectionToggle = (section: AlertSectionKey, label: string) =>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-8 w-8 shrink-0 p-0"
      aria-label={t(openSections[section] ? 'ad.section_collapse' : 'ad.section_expand', { section: label })}
      aria-expanded={openSections[section]}
      onClick={() => toggleSection(section)}>
      <ChevronDown className={cn("h-4 w-4 transition-transform", openSections[section] && "rotate-180")} />
    </Button>;

  // Load analysts when drawer opens
  useEffect(() => {
    if (open) {
      loadAnalysts();
    }
  }, [open]);

  // Set initial values when alert changes and load from database
  useEffect(() => {
    if (alert) {
      setLocalQuarantineStatus(null);
      const alertState = isCanonicalAlert(alert) ? alert.status : (alert as Alert).state;
      setSelectedStatus(alertState);

      // Load assigned_to and resolution_note from the correct table
      const loadAlertData = async () => {
        let assignedTo = null;
        let resNote = null;
        let summaryValue = isCanonicalAlert(alert) ? alert.summary : (alert as Alert).title;

        if (demoAnalysts || readonlyMode) {
          setEditableSummary(summaryValue || '');
          setSelectedAnalyst('');
          setResolutionDisposition('');
          setResolutionNote('');
          setInitialFormState({ status: alertState, analyst: '', disposition: '', note: '', summary: summaryValue || '' });
          return;
        }

        // Check if it's a manual group
        if ((isCanonicalAlert(alert)) && alert.event_type === 'manual_group') {
          const groupId = alert.details?.group_id as string;

          if (groupId) {
            const { data } = await supabase.
            from('manual_alert_groups').
            select('assigned_to, description, name').
            eq('id', groupId).
            maybeSingle();

            if (data) {
              assignedTo = data.assigned_to;
              resNote = data.description;
              summaryValue = data.name || alert.summary;
            } else {
              summaryValue = alert.summary;
            }
          }
        } else if (isCanonicalAlert(alert)) {
          // For canonical alerts, query the alerts table
          const { data } = await supabase.
          from('alerts').
          select('assigned_to, resolution_note, summary').
          eq('event_uuid', alert.event_uuid).
          maybeSingle();

          if (data) {
            assignedTo = data.assigned_to;
            resNote = data.resolution_note;
            summaryValue = data.summary || alert.summary;
          } else {
            summaryValue = alert.summary;
          }
        } else {
          // For legacy/realtime alerts, also query the alerts table by event_uuid or id
          const alertId = isCanonicalAlert(alert) ? alert.id : (alert as Alert).id;
          const { data } = await supabase.
          from('alerts').
          select('assigned_to, resolution_note, summary').
          eq('event_uuid', alertId).
          maybeSingle();

          if (data) {
            assignedTo = data.assigned_to;
            resNote = data.resolution_note;
            summaryValue = data.summary || alert.summary;
          } else {
            summaryValue = alert.summary;
          }
        }

        const analystValue = assignedTo || '';
        const parsedResolution = splitResolutionNote(resNote);
        const noteValue = parsedResolution.note;
        setEditableSummary(summaryValue || '');
        setSelectedAnalyst(analystValue);
        setResolutionDisposition(parsedResolution.disposition);
        setResolutionNote(noteValue);
        setInitialFormState({
          status: alertState,
          analyst: analystValue,
          disposition: parsedResolution.disposition,
          note: noteValue,
          summary: summaryValue || ''
        });
      };

      loadAlertData();
    }
  }, [alert, demoAnalysts, readonlyMode]);
  const loadAnalysts = async () => {
    // If demo analysts are provided, use them instead of querying
    if (demoAnalysts) {
      setAnalysts(demoAnalysts);
      return;
    }

    // Get current user's organization
    const {
      data: currentProfile
    } = await supabase.from('profiles').select('organization_id').eq('user_id', (await supabase.auth.getUser()).data.user?.id).single();
    if (!currentProfile?.organization_id) {
      return;
    }

    // Get all users in the same organization (both email users and SIEM users)
    const {
      data,
      error
    } = await supabase.from('profiles').select('user_id, email, full_name, username').eq('organization_id', currentProfile.organization_id).eq('is_active', true).order('full_name');
    if (!error && data) {
      setAnalysts(data);
    }
  };
  const handleStatusChange = (newStatus: string) => {
    if (!alert) return;
    setSelectedStatus(newStatus);
    // No persistimos ni movemos aquí, solo al guardar
  };
  const handleAnalystAssignment = (analystId: string) => {
    if (!alert) return;
    setSelectedAnalyst(analystId);
    // No persistimos aquí, solo al guardar
  };

  const hasUnsavedChanges = !readonlyMode && !infoMode && Boolean(alert) && (
    selectedStatus !== initialFormState.status ||
    (selectedAnalyst || '') !== initialFormState.analyst ||
    resolutionDisposition !== initialFormState.disposition ||
    (resolutionNote || '') !== initialFormState.note ||
    (editableSummary || '') !== initialFormState.summary
  );

  const handleDrawerOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && hasUnsavedChanges) {
      setIsUnsavedDialogOpen(true);
      return;
    }
    onOpenChange(nextOpen);
  };

  const handleDiscardUnsavedChanges = () => {
    setIsUnsavedDialogOpen(false);
    onOpenChange(false);
  };

  const handleSaveChanges = async (closeAfterSave = true): Promise<boolean> => {
    if (!alert) return false;
    const savedResolutionNote = buildResolutionNote(resolutionDisposition, resolutionNote, language);

    // Check if it's a manual group (only canonical alerts can be manual_group)
    if ((isCanonicalAlert(alert)) && alert.event_type === 'manual_group') {
      const groupId = alert.details?.group_id as string;

      if (!groupId) {
        toast({
          title: t('common.error'),
          description: t('ad.toast.group_id_not_found'),
          variant: "destructive"
        });
        return false;
      }

      // El estado del grupo NO se escribe aquí: es propiedad exclusiva del RPC
      // set_manual_alert_group_status, que lo aplica en cascada a los miembros
      // y que invoca el padre vía onStateChange.
      const { error } = await supabase.
      from('manual_alert_groups').
      update({
        name: editableSummary || null,
        description: savedResolutionNote,
        assigned_to: selectedAnalyst === 'unassigned' ? null : selectedAnalyst || null,
        updated_at: new Date().toISOString()
      }).
      eq('id', groupId);

      if (error) {
        console.error('Error saving group changes:', error);
        toast({
          title: t('common.error'),
          description: t('ad.toast.save_group_error'),
          variant: "destructive"
        });
        return false;
      }

      const statusChanged = selectedStatus !== initialFormState.status;
      let effectiveStatus = selectedStatus;
      if (statusChanged) {
        // The parent reports the effective state; automatic groups can retain
        // individual resolutions when a reopen request changes no members.
        const result = await onStateChange?.(groupId, selectedStatus as GroupStatus);
        if (!result) {
          toast({ title: t('common.error'), description: t('ad.toast.save_group_error'), variant: 'destructive' });
          return false;
        }
        if (!result.success) return false;
        effectiveStatus = result.status;
        setSelectedStatus(effectiveStatus);
      } else {
        toast({
          title: t('ad.toast.changes_saved'),
          description: t('ad.toast.group_saved_desc')
        });
      }

      setInitialFormState({
        status: effectiveStatus,
        analyst: selectedAnalyst || '',
        disposition: resolutionDisposition,
        note: resolutionNote || '',
        summary: editableSummary || ''
      });
      if (closeAfterSave) onOpenChange(false);

      return true;
    }

    const updateData = {
      assigned_to: selectedAnalyst === 'unassigned' ? null : selectedAnalyst || null,
      resolution_note: savedResolutionNote
    };

    let error = null;
    let alertId = '';

    if (isCanonicalAlert(alert)) {
      // For canonical alerts, update the alerts table (summary is in alerts)
      alertId = alert.event_uuid;
      const result = await supabase.
      from('alerts').
      update({
        ...updateData,
        summary: editableSummary || null,
        status: selectedStatus
      }).
      eq('event_uuid', alertId).
      select().
      single();

      error = result.error;
    } else {
      // For legacy/realtime alerts, also update the alerts table
      alertId = isCanonicalAlert(alert) ? alert.id : (alert as Alert).id;
      const result = await supabase.
      from('alerts').
      update({
        ...updateData,
        summary: editableSummary || null,
        status: selectedStatus
      }).
      eq('event_uuid', alertId).
      select().
      single();

      error = result.error;
    }

    if (error) {
      console.error('Error saving changes:', error);
      toast({
        title: t('common.error'),
        description: t('ad.toast.save_error'),
        variant: "destructive"
      });
      return false;
    } else {
      // Movemos la alerta de tabla solo después de guardar exitosamente
      onStateChange?.(alertId, selectedStatus as any);
      toast({
        title: t('ad.toast.changes_saved'),
        description: t('ad.toast.saved_desc')
      });
      setInitialFormState({
        status: selectedStatus,
        analyst: selectedAnalyst || '',
        disposition: resolutionDisposition,
        note: resolutionNote || '',
        summary: editableSummary || ''
      });
      if (closeAfterSave) onOpenChange(false);
      return true;
    }
  };

  const handleBlockIP = () => {
    // For groups with multiple IPs, just open the dialog (IPs are already extracted)
    if (ipAddresses.length > 0 || ipAddress) {
      setIsBlockIPDialogOpen(true);
      return;
    }

    toast({
      title: t('common.error'),
      description: t('ad.toast.no_ip_available'),
      variant: "destructive"
    });
  };
  const handleUngroup = async () => {
    if (!isCanonicalAlert(alert) || alert.event_type !== 'manual_group' || !onUngroup) return;
    const groupId = alert.details?.group_id as string | undefined;

    if (!groupId) {
      toast({
        title: t('common.error'),
        description: t('ad.toast.group_id_not_found'),
        variant: "destructive"
      });
      return;
    }

    await onUngroup(groupId);
    onOpenChange(false);
  };

  const handleQuarantineAction = async (kind: 'restore' | 'delete') => {
    if (!alert || readonlyMode || infoMode) return;
    if (!isCanonicalAlert(alert)) {
      toast({
        title: t('common.error'),
        description: t('ad.toast.quarantine_missing_context'),
        variant: "destructive"
      });
      return;
    }

    const targetSiteId = siteId || alert.site_id;
    if (!targetSiteId || !alert.event_uuid) {
      toast({
        title: t('common.error'),
        description: t('ad.toast.quarantine_missing_context'),
        variant: "destructive"
      });
      return;
    }

    setQuarantineAction(kind);
    try {
      await MitigationService.pushToPlugin(
        targetSiteId,
        kind === 'restore' ? 'quarantine_restore_file' : 'quarantine_delete_file',
        { event_uuid: alert.event_uuid }
      );

      toast({
        title: kind === 'restore' ? t('ad.toast.quarantine_restored') : t('ad.toast.quarantine_deleted'),
        description: kind === 'restore' ? t('ad.toast.quarantine_restored_desc') : t('ad.toast.quarantine_deleted_desc')
      });

      setLocalQuarantineStatus(kind === 'restore' ? 'restored' : 'deleted');
    } catch (error) {
      const message = error instanceof Error ? error.message : t('ad.toast.quarantine_action_error');
      toast({
        title: t('common.error'),
        description: message,
        variant: "destructive"
      });
    } finally {
      setQuarantineAction(null);
      setPendingQuarantineAction(null);
    }
  };

  if (!alert) return null;

  // Helper function to check if alert is CanonicalAlertWithMeta (covers both old realtime and canonical formats)
  const isCanonicalAlert = (alert: Alert | CanonicalAlertWithMeta): alert is CanonicalAlertWithMeta => {
    return 'event_uuid' in alert || 'raw_metadata' in alert;
  };

  // Raw metadata from alerts.details as sent by the plugin
  const rawPluginPayload = isCanonicalAlert(alert) ? (alert.details as any)?.original_payload || alert.details || {} : {
    // For legacy alerts, create a basic payload structure
    alert_type: (alert as Alert).alert_type,
    severity: alert.severity,
    timestamp: (alert as Alert).ts,
    site_id: (alert as Alert).site,
    actor: (alert as Alert).actor,
    object: (alert as Alert).object,
    details: alert.details,
    dedupe_key: (alert as Alert).dedupe_key
  };

  // Get values based on alert type
  const alertType = isCanonicalAlert(alert) ? alert.event_type : (alert as Alert).alert_type;
  const alertState = isCanonicalAlert(alert) ? alert.status : (alert as Alert).state;
  const alertSite = isCanonicalAlert(alert) ? alert.site_name || alert.site_id : (alert as Alert).site;
  const alertTimestamp = isCanonicalAlert(alert) ? alert.created_at : (alert as Alert).ts;
  const alertSummary = isCanonicalAlert(alert) ? alert.summary : (alert as Alert).summary;
  const alertDescription = isCanonicalAlert(alert) ? alert.description : alertSummary;
  const alertId = isCanonicalAlert(alert) ? (alert.event_uuid || alert.id) : alert.id;
  const fileEvidence = isCanonicalAlert(alert) && alertType === 'php_file_uploaded' ? {
    quarantinePath: getStringDetail(getNestedRecord(alert.details, 'mitigation'), ['quarantine_path']) || getStringDetail(alert.details, ['quarantine_path']),
    filename: getStringDetail(alert.details, ['filename', 'file_name']),
    path: getStringDetail(alert.details, ['file_path', 'absolute_path', 'full_path']),
    relativePath: getStringDetail(alert.details, ['relative_path', 'upload_relative_path']),
    sha256: getStringDetail(alert.details, ['file_sha256', 'sha256', 'hash']),
    md5: getStringDetail(alert.details, ['file_md5', 'md5']),
    hashStatus: getStringDetail(alert.details, ['hash_status']),
    hashError: getStringDetail(alert.details, ['hash_error']),
    mitigationStatus: getStringDetail(alert.details, ['mitigation_status']),
    mitigationAction: getStringDetail(alert.details, ['mitigation_action']),
    mitigationReason: getStringDetail(alert.details, ['mitigation_reason']),
    uploadIp: getStringDetail(alert.details, ['ip_address', 'user_ip', 'ip']),
    fileExists: getBooleanDetail(alert.details, ['file_exists']),
    fileReadable: getBooleanDetail(alert.details, ['file_readable']),
    mime: getStringDetail(alert.details, ['file_mime_type', 'mime_type']),
    size: formatBytes(getNumberDetail(alert.details, ['file_size', 'size'])),
    url: getStringDetail(alert.details, ['file_url', 'url'])
  } : null;
  const canManageQuarantine = Boolean(
    fileEvidence &&
    !readonlyMode &&
    !infoMode &&
    isCanonicalAlert(alert) &&
    !localQuarantineStatus &&
    fileEvidence.mitigationStatus === 'quarantined' &&
    fileEvidence.quarantinePath
  );
  const virusTotalUrl = fileEvidence ? buildVirusTotalFileUrl(fileEvidence.sha256, fileEvidence.md5) : null;

  // Extract IP address more robustly - prioritize details.ip_address, fallback to source.ip, then details.ip
  let ipAddress: string | null = null;
  let ipAddresses: string[] = []; // For manual groups with multiple IPs

  if (isCanonicalAlert(alert)) {
    // Special handling for manual groups - extract IPs from all alerts in the group
    if (alert.event_type === 'manual_group' && alert.details?.alerts && Array.isArray(alert.details.alerts)) {
      const uniqueIPs = new Set<string>();

      alert.details.alerts.forEach((groupAlert: any) => {
        let ip: string | null = null;

        // Check details.ip_address first
        if (groupAlert.details?.ip_address && typeof groupAlert.details.ip_address === 'string' && groupAlert.details.ip_address.trim()) {
          ip = groupAlert.details.ip_address.trim();
        }
        // Fallback to source.ip
        else if (groupAlert.source?.ip && typeof groupAlert.source.ip === 'string' && groupAlert.source.ip.trim()) {
          ip = groupAlert.source.ip.trim();
        }
        // Try to extract from details object
        else if (groupAlert.details && typeof groupAlert.details === 'object') {
          const detailsObj = groupAlert.details as any;
          if (detailsObj.ip && typeof detailsObj.ip === 'string' && detailsObj.ip.trim()) {
            ip = detailsObj.ip.trim();
          }
        }

        if (ip) uniqueIPs.add(ip);
      });

      ipAddresses = Array.from(uniqueIPs);
      ipAddress = ipAddresses.length > 0 ? ipAddresses[0] : null;
    } else {
      // Standard IP extraction for individual alerts
      // Check details.ip_address first
      if (alert.details?.ip_address && typeof alert.details.ip_address === 'string' && alert.details.ip_address.trim()) {
        ipAddress = alert.details.ip_address.trim();
      }
      // Fallback to source.ip
      else if (alert.source?.ip && typeof alert.source.ip === 'string' && alert.source.ip.trim()) {
        ipAddress = alert.source.ip.trim();
      }
      // Try to extract from details object if it's there
      else if (alert.details && typeof alert.details === 'object') {
        const detailsObj = alert.details as any;
        if (detailsObj.ip && typeof detailsObj.ip === 'string' && detailsObj.ip.trim()) {
          ipAddress = detailsObj.ip.trim();
        }
      }
    }
  }
  // A connection notice has no attacker IP, even when legacy payloads use "System".
  if (alertType === 'heartbeat_lost') {
    ipAddress = null;
    ipAddresses = [];
  }
  const mitigationText = getMitigationSteps(alertType, t('ad.mitigation_fallback'));
  const showMitigationText = mitigationText !== t('ad.mitigation_fallback');
  const canUngroupManualGroup = Boolean(
    onUngroup &&
    !readonlyMode &&
    !infoMode &&
    isCanonicalAlert(alert) &&
    alert.event_type === 'manual_group' &&
    alert.details?.group_id
  );
  const hasMitigationContent = showMitigationText || Boolean(ipAddress || ipAddresses.length > 0 || canManageQuarantine || canUngroupManualGroup);
  return <Dialog open={open} onOpenChange={handleDrawerOpenChange}>
      <DialogContent className="w-[min(96vw,1120px)] max-w-none max-h-[92vh] overflow-hidden p-0 gap-0">
        <DialogHeader className="px-6 py-4 border-b border-border">
          <DialogTitle className="text-left">{readonlyMode ? t('ad.detail_title') : t('ad.management_title')}</DialogTitle>
        </DialogHeader>
        
        <div className="max-h-[calc(92vh-73px)] px-6 py-6 space-y-6 overflow-y-auto select-text">
          {/* Header Information */}
          <div className="flex items-center justify-between">
            <Badge variant="outline" className={getSeverityColor(alert.severity)}>
              {t(`acv.${alert.severity}`)}
            </Badge>
            <Badge variant="outline" className={getStateColor(alertState)}>
              {alertState}
            </Badge>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-lg">{alertType}</h3>
            <p className="text-sm text-muted-foreground">
              {alertDescription}
            </p>
          </div>

          {/* SOC Analyst Action Controls */}
          {!readonlyMode && !infoMode && <div className="bg-muted/30 p-4 rounded-lg border border-border space-y-4">
            <div className="space-y-3">
              {/* Editable Alert Title */}
              <div className="space-y-2">
                <label className="text-sm font-medium flex items-center gap-2">
                  <FileText className="h-4 w-4" />
                  {t('ad.alert_title_label')}
                </label>
                <input
                type="text"
                value={editableSummary}
                onChange={(e) => setEditableSummary(e.target.value)}
                placeholder={t('ad.alert_title_placeholder')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50" />
              </div>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Status Selector */}
              <div className="space-y-2">
                <label className="text-sm font-medium flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4" />
                  {t('ad.alert_status')}
                </label>
                <Select value={selectedStatus} onValueChange={handleStatusChange}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t('ad.status_placeholder')} />
                  </SelectTrigger>
                  <SelectContent className="bg-background">
                    <SelectItem value="open">
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-destructive" />
                        {t('ad.status_open')}
                      </div>
                    </SelectItem>
                    <SelectItem value="acknowledged">
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-warning" />
                        {t('ad.status_acknowledged')}
                      </div>
                    </SelectItem>
                    <SelectItem value="resolved">
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-success" />
                        {t('ad.status_resolved')}
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Analyst Assignment */}
              <div className="space-y-2">
                <label className="text-sm font-medium flex items-center gap-2">
                  <UserCheck className="h-4 w-4" />
                  {t('ad.assign_analyst')}
                </label>
                <Select value={selectedAnalyst || "unassigned"} onValueChange={handleAnalystAssignment}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t('ad.unassigned')} />
                  </SelectTrigger>
                  <SelectContent className="bg-background">
                    <SelectItem value="unassigned">
                      <span className="text-muted-foreground">{t('ad.unassigned')}</span>
                    </SelectItem>
                    {analysts.map((analyst) => <SelectItem key={analyst.user_id} value={analyst.user_id}>
                        {analyst.full_name || analyst.username || analyst.email}
                      </SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>}

          <Separator />

          {/* INFORMACIÓN GENERAL */}
          <div className="space-y-4">
            <h3 className="font-semibold text-lg flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <Database className="h-5 w-5" />
                {t('ad.general_info')}
              </span>
              {renderSectionToggle('general', t('ad.general_info'))}
            </h3>

            {/* Payload Visual - Tarjetas */}
            {openSections.general && <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Domain */}
              <div className="bg-muted/30 p-3 rounded-lg border border-border">
                <div className="flex items-center gap-2 mb-1">
                  <Globe className="h-4 w-4 text-primary" />
                  <span className="text-xs font-medium text-muted-foreground">{t('ad.domain')}</span>
                </div>
                <p className="text-sm font-medium">{isCanonicalAlert(alert) ? alert.domain : alertSite}</p>
              </div>

              {/* IP del Atacante */}
              {alertType !== 'heartbeat_lost' && <div className="bg-muted/30 p-3 rounded-lg border border-border">
                <div className="flex items-center gap-2 mb-1">
                  <Shield className="h-4 w-4 text-destructive" />
                  <span className="text-xs font-medium text-muted-foreground">
                    {isSuspiciousQueryType(alertType)
                      ? (ipAddresses.length > 1 ? t('ad.source_ips') : t('ad.source_ip'))
                      : (ipAddresses.length > 1 ? t('ad.attackers_ips') : t('ad.attacker_ip'))}
                  </span>
                </div>
                {ipAddresses.length > 1 ?
              <div className="space-y-1">
                    {ipAddresses.map((ip, index) =>
                <p key={index} className="text-sm font-mono font-semibold flex items-center gap-2">
                        {ip}
                        <CloudflareBadge ip={ip} />
                      </p>
                )}
                  </div> :

              <p className="text-sm font-mono font-semibold flex items-center gap-2">
                    {ipAddress || t('ad.ip_unavailable')}
                    <CloudflareBadge ip={ipAddress} />
                  </p>
              }
              </div>}

              {/* User if available */}
              {(isCanonicalAlert(alert)) && alert.source?.username && <div className="bg-muted/30 p-3 rounded-lg border border-border">
                  <div className="flex items-center gap-2 mb-1">
                    <User className="h-4 w-4 text-primary" />
                    <span className="text-xs font-medium text-muted-foreground">{t('ad.user')}</span>
                  </div>
                  <p className="text-sm">{alert.source.username}</p>
                </div>}
            </div>}

            {fileEvidence && (fileEvidence.filename || fileEvidence.path || fileEvidence.sha256) && <div className="bg-destructive/5 border border-destructive/20 p-4 rounded-lg space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-destructive" />
                    <h4 className="text-sm font-semibold">{t('ad.file_evidence')}</h4>
                  </div>
                  {renderSectionToggle('fileEvidence', t('ad.file_evidence'))}
                </div>
                {openSections.fileEvidence && <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                  {fileEvidence.filename && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_name')}</span>
                      <p className="font-medium break-words">{fileEvidence.filename}</p>
                    </div>}
                  {fileEvidence.uploadIp && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_upload_ip')}</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.uploadIp}</p>
                    </div>}
                  {fileEvidence.relativePath && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_relative_path')}</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.relativePath}</p>
                    </div>}
                  {fileEvidence.path && <div className="space-y-1 md:col-span-2">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_full_path')}</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.path}</p>
                    </div>}
                  {fileEvidence.quarantinePath && <div className="space-y-1 md:col-span-2">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.quarantine_path')}</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.quarantinePath}</p>
                    </div>}
                  {fileEvidence.sha256 && <div className="space-y-1 md:col-span-2">
                      <span className="text-xs font-medium text-muted-foreground">SHA-256</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.sha256}</p>
                    </div>}
                  {virusTotalUrl && <div className="space-y-1">
                      <div className="text-xs font-medium text-muted-foreground">VirusTotal</div>
                      <a
                        href={virusTotalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary">
                        {t('ad.virustotal_link')}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>}
                  {fileEvidence.md5 && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">MD5</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.md5}</p>
                    </div>}
                  {fileEvidence.hashStatus && fileEvidence.hashStatus !== 'available' && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.hash_status')}</span>
                      <p className="font-mono text-xs break-all">
                        {fileEvidence.hashStatus}
                        {fileEvidence.hashError ? ' · ' + fileEvidence.hashError : ''}
                      </p>
                    </div>}
                  {fileEvidence.fileExists === false && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_state')}</span>
                      <p className="font-mono text-xs break-all">{t('ad.file_missing')}</p>
                    </div>}
                  {fileEvidence.fileExists === true && fileEvidence.fileReadable === false && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_state')}</span>
                      <p className="font-mono text-xs break-all">{t('ad.file_not_readable')}</p>
                    </div>}
                  {fileEvidence.mitigationStatus && <div className="space-y-1 md:col-span-2">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.applied_response')}</span>
                      <p className="font-mono text-xs break-all">
                        {localQuarantineStatus
                          ? (localQuarantineStatus === 'restored' ? 'restore_file · restored' : 'delete_file · deleted')
                          : `${fileEvidence.mitigationAction || 'none'} · ${fileEvidence.mitigationStatus}`}
                        {fileEvidence.mitigationReason ? ' · ' + fileEvidence.mitigationReason : ''}
                      </p>
                    </div>}
                  {fileEvidence.mime && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_mime')}</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.mime}</p>
                    </div>}
                  {fileEvidence.size && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">{t('ad.file_size')}</span>
                      <p>{fileEvidence.size}</p>
                    </div>}
                  {fileEvidence.url && <div className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">URL</span>
                      <p className="font-mono text-xs break-all">{fileEvidence.url}</p>
                    </div>}
                </div>}
              </div>}

            {/* Details if available */}
            {(isCanonicalAlert(alert)) && alert.details && Object.keys(alert.details).length > 0 && <div className="bg-muted/30 p-3 rounded-lg border border-border">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h4 className="text-sm font-medium">{t('ad.technical_details')}</h4>
                  {renderSectionToggle('technicalDetails', t('ad.technical_details'))}
                </div>
                
                {/* If it's a manual group, show alerts in accordion */}
                {openSections.technicalDetails && (alert.event_type === 'manual_group' && alert.details.alerts && Array.isArray(alert.details.alerts) ?
            <Accordion type="single" collapsible className="w-full">
                    {alert.details.alerts.map((groupAlert: any, index: number) =>
              <AccordionItem key={groupAlert.id || index} value={`alert-${index}`}>
                        <AccordionTrigger className="text-sm hover:no-underline py-2">
                          <div className="flex items-center gap-2 flex-1 text-left">
                            <Badge variant="outline" className={cn(
                      "text-xs",
                      groupAlert.severity === 'critical' && "bg-red-500/10 text-red-600 border-red-500/20",
                      groupAlert.severity === 'high' && "bg-orange-500/10 text-orange-600 border-orange-500/20",
                      groupAlert.severity === 'medium' && "bg-yellow-500/10 text-yellow-600 border-yellow-500/20",
                      groupAlert.severity === 'low' && "bg-blue-500/10 text-blue-600 border-blue-500/20"
                    )}>
                              {groupAlert.severity}
                            </Badge>
                            <span className="truncate flex-1">{groupAlert.summary || groupAlert.event_type}</span>
                            <span className="text-xs text-muted-foreground">
                              {new Date(groupAlert.created_at).toLocaleDateString(language)}
                            </span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent className="pt-2">
                          <div className="space-y-2 text-sm">
                            <div className="flex justify-between">
                              <span className="font-medium text-muted-foreground">{t('ad.type_label')}</span>
                              <span>{groupAlert.event_type}</span>
                            </div>
                            {groupAlert.description &&
                    <div className="flex flex-col gap-1">
                                <span className="font-medium text-muted-foreground">{t('ad.desc_label')}</span>
                                <span className="text-sm">{groupAlert.description}</span>
                              </div>
                    }
                            {groupAlert.source?.ip &&
                    <div className="flex justify-between">
                                <span className="font-medium text-muted-foreground">{t('ad.ip_label')}</span>
                                <span>{groupAlert.source.ip}</span>
                              </div>
                    }
                            <Collapsible>
                              <CollapsibleTrigger asChild>
                                <Button variant="ghost" size="sm" className="w-full mt-2">
                                  <FileText className="h-3 w-3 mr-2" />
                                  {t('ad.view_full_details')}
                                </Button>
                              </CollapsibleTrigger>
                              <CollapsibleContent className="mt-2">
                                <pre className="text-xs bg-muted/50 p-3 rounded-lg overflow-auto max-h-48 font-mono border border-border">
                                  {JSON.stringify(groupAlert, null, 2)}
                                </pre>
                              </CollapsibleContent>
                            </Collapsible>
                          </div>
                        </AccordionContent>
                      </AccordionItem>
              )}
                  </Accordion> :

            <div className="grid gap-2 text-sm">
                    {Object.entries(alert.details).filter(([key]) => !['alerts', 'filename'].includes(key)).map(([key, value]) => <div key={key} className="flex justify-between items-start gap-2">
                        <span className="font-medium text-muted-foreground capitalize">
                          {key.replace(/_/g, ' ')}:
                        </span>
                        <span className="text-right max-w-[60%] break-words">
                          {typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)}
                        </span>
                      </div>)}
                  </div>
            )}
              </div>}

            {/* Raw JSON Payload */}
            <Collapsible open={isPayloadExpanded} onOpenChange={setIsPayloadExpanded}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between">
                  <span className="flex items-center gap-2">
                    <FileText className="h-4 w-4" />
                    {t('ad.view_full_payload')}
                  </span>
                  <ChevronDown className={cn("h-4 w-4 transition-transform", isPayloadExpanded && "rotate-180")} />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-3">
                <pre className="text-xs bg-muted/50 p-4 rounded-lg overflow-auto max-h-96 font-mono border border-border">
                  {JSON.stringify(alert, null, 2)}
                </pre>
              </CollapsibleContent>
            </Collapsible>

            {/* Descripción no Técnica */}
            <div className="bg-primary/5 border border-primary/20 p-4 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-sm font-semibold flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-primary" />
                  {t('ad.non_technical_desc')}
                </h4>
                {renderSectionToggle('nonTechnical', t('ad.non_technical_desc'))}
              </div>
              {openSections.nonTechnical && <div className="text-sm text-muted-foreground leading-relaxed whitespace-pre-line">
                {buildNonTechnicalDescription(alertType, alert as any, { infoMode }).split('**').map((part, i) =>
              i % 2 === 1 ? <strong key={i} className="text-foreground">{part}</strong> : <span key={i}>{part}</span>
              )}
              </div>}
            </div>
          </div>

          <Separator />

          {/* MITIGACIÓN */}
          <div className="space-y-3">
            <h3 className="font-semibold text-lg flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <Shield className="h-5 w-5" />
                {t('ad.mitigation')}
              </span>
              {renderSectionToggle('mitigation', t('ad.mitigation'))}
            </h3>
            {openSections.mitigation && hasMitigationContent && <div className="bg-muted/30 border border-border p-4 rounded-lg space-y-3">
              {showMitigationText && <p className="text-sm leading-relaxed whitespace-pre-line">{mitigationText}</p>}

              {(ipAddress || ipAddresses.length > 0) && <Button
              variant="destructive"
              className="w-full"
              onClick={handleBlockIP}>

                <Shield className="h-4 w-4 mr-2" />
                {ipAddresses.length > 1 ?
              t('ad.block_ips_multiple').replace('{count}', String(ipAddresses.length)) :
              t('ad.block_ip')}
              </Button>}
              {canManageQuarantine && <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => setPendingQuarantineAction('restore')}
                    disabled={Boolean(quarantineAction)}>
                    <History className="h-4 w-4 mr-2" />
                    {quarantineAction === 'restore' ? t('ad.quarantine_restoring') : t('ad.quarantine_restore')}
                  </Button>
                  <Button
                    variant="destructive"
                    className="w-full"
                    onClick={() => setPendingQuarantineAction('delete')}
                    disabled={Boolean(quarantineAction)}>
                    <Trash2 className="h-4 w-4 mr-2" />
                    {quarantineAction === 'delete' ? t('ad.quarantine_deleting') : t('ad.quarantine_delete')}
                  </Button>
                </div>}
              {canUngroupManualGroup && <Button
                variant="outline"
                className="w-full border-orange-500/30 text-orange-700 hover:bg-orange-500/10 hover:text-orange-800"
                onClick={() => void handleUngroup()}>
                <Ungroup className="h-4 w-4 mr-2" />
                {t('ad.ungroup')}
              </Button>}
            </div>}
          </div>

          {!readonlyMode && <>
          <Separator />

          {/* NOTA DE RESOLUCIÓN */}
          <div className="space-y-3">
            <h3 className="font-semibold text-lg flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5" />
                {t('ad.resolution_note')}
              </span>
              {renderSectionToggle('resolutionNote', t('ad.resolution_note'))}
            </h3>
            {openSections.resolutionNote && <div className="space-y-3">
              <div className="space-y-2">
                <label className="text-sm font-medium">{t('ad.classification')}</label>
                <Select value={resolutionDisposition || "unclassified"} onValueChange={(value) => setResolutionDisposition(value === "unclassified" ? '' : value as ResolutionDisposition)}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t('ad.unclassified')} />
                  </SelectTrigger>
                  <SelectContent className="bg-background">
                    <SelectItem value="unclassified">
                      <span className="text-muted-foreground">{t('ad.unclassified')}</span>
                    </SelectItem>
                    {RESOLUTION_DISPOSITIONS.map((item) =>
                      <SelectItem key={item.value} value={item.value}>
                        {item[language]}
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <Textarea
              placeholder={t('ad.resolution_placeholder')}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              className="min-h-[120px]" />
            </div>}
          </div>

          {/* Botones de acción - Abajo */}
          <div className="flex justify-between items-center pt-4 gap-3">
            {onDelete &&
          <Button
            onClick={() => {
              const alertId = isCanonicalAlert(alert) ? alert.event_uuid : alert?.id;
              if (alertId) {
                onDelete(alertId);
                onOpenChange(false);
              }
            }}
            variant="destructive"
            size="lg"
            className="shadow-lg hover:shadow-xl transition-all">
                <Trash2 className="h-5 w-5 mr-2" />
                {t('ad.delete_alert')}
              </Button>
          }
            <Button
            onClick={() => void handleSaveChanges()}
            size="lg"
            className="bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg hover:shadow-xl transition-all ml-auto">
              <Save className="h-5 w-5 mr-2" />
              {t('ad.save_changes')}
            </Button>
          </div>
          </>}
        </div>
      </DialogContent>

      {/* Manual IP Block Dialog */}
      <ManualIPBlockDialog
      open={isBlockIPDialogOpen}
      onOpenChange={setIsBlockIPDialogOpen}
      onSuccess={() => {
        setIsBlockIPDialogOpen(false);
        toast({
          title: t('ad.toast.ip_blocked'),
          description: t('ad.toast.ip_blocked_desc')
        });
      }}
      prefilledIP={ipAddress || undefined}
      prefilledIPs={ipAddresses.length > 1 ? ipAddresses : undefined} />

      <AlertDialog
        open={Boolean(pendingQuarantineAction)}
        onOpenChange={(isOpen) => {
          if (!isOpen && !quarantineAction) setPendingQuarantineAction(null);
        }}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingQuarantineAction === 'restore' ? t('ad.quarantine_restore_title') : t('ad.quarantine_delete_title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingQuarantineAction === 'restore' ? t('ad.quarantine_restore_confirm') : t('ad.quarantine_delete_confirm')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {fileEvidence?.filename && <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
              <p className="font-medium break-words">{fileEvidence.filename}</p>
              {fileEvidence.quarantinePath && <p className="mt-1 font-mono text-xs text-muted-foreground break-all">{fileEvidence.quarantinePath}</p>}
            </div>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(quarantineAction)}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={Boolean(quarantineAction) || !pendingQuarantineAction}
              onClick={(event) => {
                event.preventDefault();
                if (pendingQuarantineAction) {
                  void handleQuarantineAction(pendingQuarantineAction);
                }
              }}
              className={pendingQuarantineAction === 'delete' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''}>
              {pendingQuarantineAction === 'restore'
                ? (quarantineAction === 'restore' ? t('ad.quarantine_restoring') : t('ad.quarantine_restore'))
                : (quarantineAction === 'delete' ? t('ad.quarantine_deleting') : t('ad.quarantine_delete'))}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={isUnsavedDialogOpen} onOpenChange={setIsUnsavedDialogOpen}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ad.unsaved_title')}</AlertDialogTitle>
            <AlertDialogDescription>{t('ad.unsaved_desc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('ad.unsaved_back')}</AlertDialogCancel>
            <Button variant="outline" onClick={handleDiscardUnsavedChanges}>
              {t('ad.unsaved_discard')}
            </Button>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void handleSaveChanges(true).then((saved) => {
                  if (saved) setIsUnsavedDialogOpen(false);
                });
              }}>
              {t('ad.unsaved_save')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    
    </Dialog>;
}
