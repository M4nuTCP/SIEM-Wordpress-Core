import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Warning as AlertTriangle, Clock, Check, X, Trash as Trash2, StackSimple as Layers } from '@phosphor-icons/react';
import { useLanguage } from '@/contexts/LanguageContext';

export interface AlertsBulkBarProps {
  selectedCount: number;
  readonlyMode: boolean;
  isProcessing: boolean;
  onGroup: () => void;
  onBulkState: (state: 'open' | 'acknowledged' | 'resolved') => void;
  onDeleteSelected: () => void;
  onClear: () => void;
}

// Barra de acciones masivas de la tabla de alertas.
export function AlertsBulkBar({
  selectedCount,
  readonlyMode,
  isProcessing,
  onGroup,
  onBulkState,
  onDeleteSelected,
  onClear,
}: AlertsBulkBarProps) {
  const { t } = useLanguage();
  if (selectedCount === 0) return null;

  return (
    <div className="flex items-center justify-between p-3 bg-primary/10 border border-primary/20 rounded-lg">
      <div className="flex items-center gap-3">
        <Badge variant="secondary" className="font-medium">
          {selectedCount === 1
            ? t('siem_p.selected_count_singular', { count: selectedCount })
            : t('siem_p.selected_count', { count: selectedCount })}
        </Badge>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="default" onClick={onGroup} disabled={isProcessing} className="h-8">
            <Layers className="h-3.5 w-3.5 mr-2" />
            {t('siem_p.group_btn')}
          </Button>
          {!readonlyMode && <>
            <Button size="sm" variant="outline" onClick={() => onBulkState('open')} disabled={isProcessing} className="h-8">
              <AlertTriangle className="h-3.5 w-3.5 mr-2" />
              {t('siem_p.mark_unresolved')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => onBulkState('acknowledged')} disabled={isProcessing} className="h-8">
              <Clock className="h-3.5 w-3.5 mr-2" />
              {t('siem_p.mark_in_progress')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => onBulkState('resolved')} disabled={isProcessing} className="h-8">
              <Check className="h-3.5 w-3.5 mr-2" />
              {t('siem_p.mark_resolved')}
            </Button>
          </>}
          <Button size="sm" variant="destructive" onClick={onDeleteSelected} disabled={isProcessing} className="h-8">
            <Trash2 className="h-3.5 w-3.5 mr-2" />
            {t('common.delete')}
          </Button>
        </div>
      </div>
      <Button size="sm" variant="ghost" onClick={onClear} disabled={isProcessing}>
        <X className="h-4 w-4 mr-1" />
        {t('siem_p.clear')}
      </Button>
    </div>
  );
}
