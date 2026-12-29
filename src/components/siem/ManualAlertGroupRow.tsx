import { useState } from 'react';
import { TableRow, TableCell } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CaretDown as ChevronDown, CaretRight as ChevronRight, Eye, StackSimple as Layers } from "@phosphor-icons/react";
import { format } from 'date-fns';
import { es, enUS } from 'date-fns/locale';
import { ManualGroup } from '@/hooks/useCanonicalAlerts';
import { AlertWithMeta } from '@/types/canonical-alerts';
import { cn } from '@/lib/utils';
import { useLanguage } from '@/contexts/LanguageContext';


interface ManualAlertGroupRowProps {
  group: ManualGroup;
  selected?: boolean;
  onSelectChange?: (checked: boolean) => void;
  onAcknowledge: (groupId: string) => void;
  onResolve: (groupId: string) => void;
  onReopen: (groupId: string) => void;
  onDelete: (groupId: string) => void;
  onViewAlert: (alert: AlertWithMeta) => void;
  onViewGroup: (group: ManualGroup) => void;
  /** Hides "Dominio" column */
  domainView?: boolean;
  readonlyMode?: boolean;
  selectionMode?: boolean;
}

export function ManualAlertGroupRow({
  group,
  selected,
  onSelectChange,
  onAcknowledge,
  onResolve,
  onReopen,
  onDelete,
  onViewAlert,
  onViewGroup,
  domainView = false,
  readonlyMode = false,
  selectionMode = true
}: ManualAlertGroupRowProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { t, language } = useLanguage();

  const dateLocale = language === 'es' ? es : enUS;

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

  const severityCounts = group.alerts.reduce((acc, alert) => {
    acc[alert.severity] = (acc[alert.severity] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  return (
    <>
      {/* Main group row — no special border/background, matches normal rows */}
      <TableRow 
        className="cursor-pointer hover:bg-muted/50 transition-colors"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        {/* Selection + Expand */}
        <TableCell>
          <div className="flex items-center gap-2">
            {selectionMode && (
              <Checkbox
                checked={selected}
                onCheckedChange={(checked) => onSelectChange?.(checked as boolean)}
                onClick={(e) => e.stopPropagation()}
                aria-label={`${t('magr.select_group')} ${group.name}`}
              />
            )}
            {isExpanded ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        </TableCell>
        
        {/* Date */}
        <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
          {format(new Date(group.created_at), "dd/MM/yyyy HH:mm", { locale: dateLocale })}
        </TableCell>
        
        {/* Domain — only in global SIEM */}
        {!domainView && (
          <TableCell>
            <Badge variant="outline" className="font-mono text-xs">
              {group.alerts[0]?.domain || t('magr.multiple')}
            </Badge>
          </TableCell>
        )}
        
        {/* Type */}
        <TableCell>
          <div className="flex items-center gap-1 flex-wrap">
            {(() => {
              const types = [...new Set(group.alerts.map(a => a.event_type))];
              return types.map((type) => (
                <Badge key={type} variant="outline" className="font-mono text-xs">
                  {type}
                </Badge>
              ));
            })()}
          </div>
        </TableCell>
        
        {/* Severity */}
        <TableCell>
          <div className="flex items-center gap-1 flex-wrap">
            {Object.entries(severityCounts).map(([severity, count]) => (
              <Badge key={severity} className={cn(getSeverityColor(severity), "text-xs")}>
                {count}x {severity}
              </Badge>
            ))}
          </div>
        </TableCell>

        
        {/* Title */}
        <TableCell className="max-w-xs">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary shrink-0" />
            <span className="font-medium truncate">{group.name}</span>
            {(() => {
              const total = group.alerts?.length ?? group.alert_count;
              const open = group.open_count;
              if (typeof open === 'number' && open > 0 && open !== total) {
                return (
                  <Badge className="shrink-0 bg-destructive/10 text-destructive border-destructive/20">
                    {t('magr.open_of_total', { open, total })}
                  </Badge>
                );
              }
              return (
                <Badge variant="secondary" className="shrink-0">
                  {total} {t('magr.alerts')}
                </Badge>
              );
            })()}
          </div>
          {group.description && (
            <div className="text-xs text-muted-foreground truncate mt-1" title={group.description}>
              {group.description}
            </div>
          )}
        </TableCell>

        {/* Status — only in advanced mode */}
        {!readonlyMode && (
          <TableCell onClick={(e) => e.stopPropagation()}>
            <Select
              value={group.status}
              onValueChange={(newStatus) => {
                if (newStatus === group.status) return;
                if (newStatus === 'acknowledged') {
                  onAcknowledge(group.id);
                } else if (newStatus === 'resolved') {
                  onResolve(group.id);
                } else if (newStatus === 'open') {
                  onReopen(group.id);
                }
              }}
            >
              <SelectTrigger
                className={cn(
                  "w-[140px] h-8 text-xs font-medium border-0",
                  group.status === 'open' && "bg-destructive/10 text-destructive hover:bg-destructive/20",
                  group.status === 'acknowledged' && "bg-warning/10 text-warning hover:bg-warning/20",
                  group.status === 'resolved' && "bg-success/10 text-success hover:bg-success/20"
                )}
                aria-label={t('common.status')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-background border shadow-lg z-50">
                <SelectItem value="open">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-destructive" />
                    <span>{t('magr.unresolved')}</span>
                  </div>
                </SelectItem>
                <SelectItem value="acknowledged">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-warning" />
                    <span>{t('magr.in_progress')}</span>
                  </div>
                </SelectItem>
                <SelectItem value="resolved">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-success" />
                    <span>{t('magr.resolved_status')}</span>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </TableCell>
        )}
        
        {/* Actions */}
        <TableCell onClick={(e) => e.stopPropagation()} className="w-[140px]">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onViewGroup(group); }}
              className="group h-9 min-w-[112px] px-3 gap-2 border border-border/40 hover:border-primary/30 hover:bg-primary/5 transition-all duration-200 font-medium"
              title={t('magr.manage')}
            >
              <Eye className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
              <span className="text-foreground/80 group-hover:text-foreground">{t('magr.manage')}</span>
            </Button>
          </div>
        </TableCell>
      </TableRow>

      {/* Expanded alerts */}
      {isExpanded && group.alerts.map((alert) => (
        <TableRow 
          key={alert.event_uuid}
          className="bg-muted/20 hover:bg-muted/40"
        >
          <TableCell className="pl-8">
            <div className="flex items-center justify-center">
              <div className="w-2.5 h-2.5 rounded-full bg-primary" />
            </div>
          </TableCell>
          
          <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
            {format(new Date(alert.created_at), "dd/MM/yyyy HH:mm", { locale: dateLocale })}
          </TableCell>
          
          {!domainView && (
            <TableCell>
              <Badge variant="outline" className="font-mono text-xs">{alert.domain}</Badge>
            </TableCell>
          )}
          
          <TableCell>
            <Badge variant="outline" className="font-mono text-xs">{alert.event_type}</Badge>
          </TableCell>
          
          <TableCell>
            <Badge className={getSeverityColor(alert.severity)}>{t(`acv.${alert.severity}`)}</Badge>
          </TableCell>

          
          <TableCell className="max-w-xs">
            <div className="truncate font-medium" title={alert.summary}>{alert.summary}</div>
            {alert.description && (
              <div className="text-xs text-muted-foreground truncate" title={alert.description}>{alert.description}</div>
            )}
          </TableCell>
          
          {!readonlyMode && (
            <TableCell>
              <Badge className={cn("text-xs",
                alert.status === 'open' && "bg-destructive/10 text-destructive",
                alert.status === 'acknowledged' && "bg-warning/10 text-warning",
                alert.status === 'resolved' && "bg-success/10 text-success"
              )}>
                {alert.status === 'open' ? t('magr.unresolved') : alert.status === 'acknowledged' ? t('magr.in_progress') : t('magr.resolved_status')}
              </Badge>
            </TableCell>
          )}
          
          <TableCell>
            <Button
              size="sm" variant="ghost"
              onClick={(e) => { e.stopPropagation(); onViewAlert(alert); }}
              className="group h-9 px-3 gap-2 border border-border/40 hover:border-primary/30 hover:bg-primary/5 transition-all duration-200 font-medium"
            >
              <Eye className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
              <span className="text-foreground/80 group-hover:text-foreground">{t('magr.view')}</span>
            </Button>
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}
