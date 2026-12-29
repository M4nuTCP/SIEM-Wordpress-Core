import { TableCell, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Eye } from '@phosphor-icons/react';
import { formatDate } from 'date-fns';
import { cn } from '@/lib/utils';
import { AlertWithMeta } from '@/types/canonical-alerts';
import { useLanguage } from '@/contexts/LanguageContext';
import { getSeverityColor } from './alert-colors';

export interface AlertTableRowProps {
  alert: AlertWithMeta;
  readonlyMode: boolean;
  selectionMode: boolean;
  selected: boolean;
  /** Columna de dominio (vista SIEM global multi-sitio). */
  showDomainColumn?: boolean;
  /** Columna de acciones (botón Ver/Gestionar). */
  showActions?: boolean;
  onSelectChange: (alertId: string, checked: boolean) => void;
  onStateChange: (alertId: string, status: 'open' | 'acknowledged' | 'resolved') => void;
  onOpenDrawer: (alert: AlertWithMeta) => void;
  /** Modo solo-lectura: clic/Enter sobre la fila marca la alerta como vista. */
  onToggleSeen: (alertId: string) => void;
}

// Fila de alerta individual de la tabla del SIEM, con manejo de teclado
// accesible. Los textos están en el namespace siem_p.*.
export function AlertTableRow({
  alert,
  readonlyMode,
  selectionMode,
  selected,
  showDomainColumn = false,
  showActions = true,
  onSelectChange,
  onStateChange,
  onOpenDrawer,
  onToggleSeen,
}: AlertTableRowProps) {
  const { t } = useLanguage();
  const isRead = !!alert.read_at;

  return (
    <TableRow
      key={alert.id || alert.event_uuid}
      className={cn(
        readonlyMode && 'cursor-pointer transition-colors',
        !isRead && 'border-l-[3px] border-l-primary'
      )}
      tabIndex={readonlyMode ? 0 : undefined}
      aria-label={readonlyMode ? alert.summary : undefined}
      onClick={readonlyMode ? (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button') || target.closest('[role="checkbox"]')) return;
        onToggleSeen(alert.event_uuid);
      } : undefined}
      onKeyDown={readonlyMode ? (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const target = e.target as HTMLElement;
        if (target.closest('button') || target.closest('[role="checkbox"]')) return;
        e.preventDefault();
        onToggleSeen(alert.event_uuid);
      } : undefined}
    >
      <TableCell onClick={(e) => e.stopPropagation()}>
        {selectionMode && (
          <Checkbox checked={selected} onCheckedChange={checked => onSelectChange(alert.event_uuid, checked as boolean)} aria-label={alert.summary} />
        )}
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {formatDate(new Date(alert.created_at), 'dd/MM/yyyy HH:mm')}
      </TableCell>
      {showDomainColumn && (
        <TableCell>
          <Badge variant="outline" className="font-mono text-xs">
            {alert.domain}
          </Badge>
        </TableCell>
      )}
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
        {alert.count && alert.count > 1 && <Badge variant="outline" className="text-xs mt-1">
            {alert.count}x {t('siem_p.events')}
          </Badge>}
      </TableCell>
      {!readonlyMode && <TableCell>
        <Select value={alert.status} onValueChange={newStatus => onStateChange(alert.event_uuid, newStatus as 'open' | 'acknowledged' | 'resolved')}>
          <SelectTrigger className={cn("w-[140px] h-8 text-xs font-medium border-0", alert.status === 'open' && "bg-destructive/10 text-destructive hover:bg-destructive/20", alert.status === 'acknowledged' && "bg-warning/10 text-warning hover:bg-warning/20", alert.status === 'resolved' && "bg-success/10 text-success hover:bg-success/20")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-background border shadow-lg z-50">
            <SelectItem value="open">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-destructive" />
                <span>{t('siem_p.unresolved')}</span>
              </div>
            </SelectItem>
            <SelectItem value="acknowledged">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-warning" />
                <span>{t('siem_p.in_progress')}</span>
              </div>
            </SelectItem>
            <SelectItem value="resolved">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-success" />
                <span>{t('siem_p.resolved')}</span>
              </div>
            </SelectItem>
          </SelectContent>
        </Select>
      </TableCell>}
      {showActions && <TableCell onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => onOpenDrawer(alert)} className="group h-9 px-3 gap-2 border border-border/40 hover:border-primary/30 hover:bg-primary/5 transition-all duration-200 font-medium">
            <Eye className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
            <span className="text-foreground/80 group-hover:text-foreground">{readonlyMode ? t('siem_p.view') : t('siem_p.manage')}</span>
          </Button>
        </div>
      </TableCell>}
    </TableRow>
  );
}
