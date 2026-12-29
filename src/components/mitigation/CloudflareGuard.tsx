import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Cloud } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';
import { targetOverlapsCloudflare } from '@/utils/cloudflareRanges';

/** Marks an address or range that overlaps Cloudflare's edge network. Renders nothing otherwise. */
export function CloudflareBadge({ ip, className }: { ip: string | null | undefined; className?: string }) {
  const { t } = useLanguage();
  if (!ip || !targetOverlapsCloudflare(ip)) return null;
  return (
    <TooltipProvider>
      <Tooltip>
        {/* Badge is not a forwardRef component: the span carries the trigger ref. */}
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <Badge variant="outline" className={`border-amber-500/30 text-amber-700 dark:text-amber-400 bg-amber-500/10 gap-1 font-sans ${className ?? ''}`}>
              <Cloud className="h-3 w-3" />
              {t('mc.cf_badge')}
            </Badge>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">{t('mc.cf_badge_tooltip')}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Explicit confirmation before a person blocks Cloudflare addresses (backend answers 409 without it). */
export function CloudflareConfirmDialog({ open, targets, onConfirm, onCancel }: {
  open: boolean;
  targets: string[];
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  return (
    <AlertDialog open={open} onOpenChange={next => { if (!next) onCancel(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('mc.cf_confirm_title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('mc.cf_confirm_desc')}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="space-y-1">
          {targets.map(target => (
            <li key={target} className="font-mono text-sm text-foreground">{target}</li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>{t('mc.cf_confirm_cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
            {t('mc.cf_confirm_action')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
