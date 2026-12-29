import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Warning as AlertTriangle, PlugCharging as PlugZap } from "@phosphor-icons/react";
import { HardeningConflictEntry, HARDENING_TOGGLE_LABELS } from '@/data/hardeningConflicts';
import { useLanguage } from '@/contexts/LanguageContext';

export interface ConflictGroup {
  toggleKey: string;
  conflicts: HardeningConflictEntry[];
}

interface HardeningConflictDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conflictGroups: ConflictGroup[];
  templateName?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function HardeningConflictDialog({
  open,
  onOpenChange,
  conflictGroups,
  templateName,
  onCancel,
  onConfirm,
}: HardeningConflictDialogProps) {
  const { t, language } = useLanguage();
  const isSingleToggle = conflictGroups.length === 1 && !templateName;
  const singleLabel = HARDENING_TOGGLE_LABELS[conflictGroups[0]?.toggleKey] || conflictGroups[0]?.toggleKey || '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-full bg-orange-100 dark:bg-orange-900/30">
              <AlertTriangle className="h-5 w-5 text-orange-500" />
            </div>
            <DialogTitle className="text-lg">
              {t('hc.title')}
            </DialogTitle>
          </div>
          <DialogDescription className="pt-2">
            {templateName
              ? t('hc.template_desc').replace('{name}', templateName)
              : isSingleToggle
                ? t('hc.single_desc').replace('{name}', singleLabel)
                : t('hc.multi_desc')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 max-h-72 overflow-y-auto py-2">
          {conflictGroups.map((group) => (
            <div key={group.toggleKey}>
              {!isSingleToggle && (
                <p className="text-sm font-medium text-foreground mb-2">
                  {HARDENING_TOGGLE_LABELS[group.toggleKey] || group.toggleKey}
                </p>
              )}
              <div className="space-y-2">
                {group.conflicts.map((c) => (
                  <div
                    key={`${group.toggleKey}-${c.slug}`}
                    className="flex items-start gap-2.5 p-2.5 rounded-md border bg-muted/40"
                  >
                    <PlugZap className="h-4 w-4 text-orange-500 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{c.name}</p>
                      <p className="text-xs text-muted-foreground leading-relaxed">{c.reason[language]}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onCancel}>
            {t('hc.cancel')}
          </Button>
          <Button
            variant="default"
            className="bg-orange-500 hover:bg-orange-600 text-white"
            onClick={onConfirm}
          >
            {t('hc.enable_anyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
