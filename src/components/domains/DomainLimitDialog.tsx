import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';

interface DomainLimitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Límite de dominios configurado, si se conoce. */
  maxDomains?: number;
}

/** Aviso cuando la organización llega al límite de dominios configurado en el servidor. */
export function DomainLimitDialog({ open, onOpenChange, maxDomains }: DomainLimitDialogProps) {
  const { t } = useLanguage();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t('dom.limit_dialog_title')}</DialogTitle>
          <DialogDescription>
            {maxDomains
              ? t('dom.limit_dialog_desc', { max: maxDomains })
              : t('dom.limit_dialog_desc_generic')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2 gap-2 sm:gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('dom.limit_dialog_dismiss')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
