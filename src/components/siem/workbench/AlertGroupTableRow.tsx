import { ManualAlertGroupRow } from '@/components/siem/ManualAlertGroupRow';
import { ManualGroup } from '@/hooks/useCanonicalAlerts';
import { AlertWithMeta } from '@/types/canonical-alerts';
import { useLanguage } from '@/contexts/LanguageContext';

export interface AlertGroupTableRowProps {
  group: ManualGroup;
  readonlyMode: boolean;
  selectionMode: boolean;
  /** Vista por dominio: ManualAlertGroupRow oculta la columna de dominio. */
  domainView?: boolean;
  /** Selección: si se pasa, el checkbox del grupo selecciona a sus miembros. */
  selectedAlerts?: Set<string>;
  onSelectGroupAlerts?: (alertIds: string[], checked: boolean) => void;
  onAcknowledge: (groupId: string) => void;
  onResolve: (groupId: string) => void;
  onReopen: (groupId: string) => void;
  onDelete: (groupId: string) => void;
  /** Abre el drawer, tanto para un miembro como para el grupo (alert virtual). */
  onOpenDrawer: (alert: AlertWithMeta) => void;
  /** Overrides del alert virtual en la vista por dominio (siteDomain/siteId). */
  siteDomain?: string;
  siteId?: string;
}

// Fila de grupo manual + construcción del "alert virtual" con el que el
// AlertDrawer representa un grupo (event_type manual_group, group_id en
// details).
export function AlertGroupTableRow({
  group,
  readonlyMode,
  selectionMode,
  domainView,
  selectedAlerts,
  onSelectGroupAlerts,
  onAcknowledge,
  onResolve,
  onReopen,
  onDelete,
  onOpenDrawer,
  siteDomain,
  siteId,
}: AlertGroupTableRowProps) {
  const { t } = useLanguage();
  const groupAlerts = group.alerts || [];

  const buildVirtualAlert = (): AlertWithMeta => ({
    schema_version: '1.0',
    event_version: '1.0',
    event_uuid: group.id,
    event_type: 'manual_group',
    severity: groupAlerts[0]?.severity || 'medium',
    summary: group.name,
    // La clave usa llave simple, así que la interpolación va con .replace
    // (el t(key, {count}) de i18next no la sustituye).
    description: group.description || t('siem_p.group_of_alerts').replace('{count}', String(group.alert_count)),
    detected_at: group.created_at,
    occurred_at: group.created_at,
    created_at: group.created_at,
    last_seen_at: group.created_at,
    status: group.status,
    domain: siteDomain ?? (groupAlerts[0]?.domain || ''),
    site_id: siteId ?? (groupAlerts[0]?.site_id || ''),
    dedup_key: group.id,
    remediation: {
      summary: t('siem_p.group_of_alerts').replace('{count}', String(group.alert_count)),
      steps: groupAlerts.map((a) => a.summary),
    },
    details: {
      group_id: group.id,
      alert_count: group.alert_count,
      alerts: groupAlerts,
      color: group.color,
    },
  } as AlertWithMeta);

  const selectable = !!onSelectGroupAlerts && !!selectedAlerts;
  const selected = selectable && groupAlerts.length > 0 && groupAlerts.every(a => selectedAlerts!.has(a.event_uuid));

  return (
    <ManualAlertGroupRow
      key={group.id}
      group={group}
      readonlyMode={readonlyMode}
      selectionMode={selectionMode}
      domainView={domainView}
      selected={selectable ? selected : undefined}
      onSelectChange={selectable ? (checked: boolean) => {
        onSelectGroupAlerts!(groupAlerts.map(a => a.event_uuid), checked);
      } : undefined}
      onAcknowledge={onAcknowledge}
      onResolve={onResolve}
      onReopen={onReopen}
      onDelete={onDelete}
      onViewAlert={(alert) => onOpenDrawer(alert as AlertWithMeta)}
      onViewGroup={() => onOpenDrawer(buildVirtualAlert())}
    />
  );
}
