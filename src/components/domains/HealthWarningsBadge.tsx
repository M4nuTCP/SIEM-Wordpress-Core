import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Warning } from '@phosphor-icons/react';
import { getActiveHealthWarnings, Site, SiteWithHeartbeat } from '@/hooks/useSites';
import { useLanguage } from '@/contexts/LanguageContext';

/**
 * Badge compacto "este sitio tiene N avisos de salud" para las listas de
 * dominios (cards y tabla). El detalle con enlaces a las guías vive en la
 * pestaña Sistema del dominio (SiteHealthWarnings) — los tooltips no son
 * clicables ni funcionan en táctil, así que aquí solo se listan los nombres.
 */
export function HealthWarningsBadge({ site }: { site: SiteWithHeartbeat | Site }) {
  const { t } = useLanguage();
  const warnings = getActiveHealthWarnings(site);
  if (warnings.length === 0) return null;

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="warning" className="shrink-0 cursor-default gap-1 px-1.5" aria-label={t('dom.health_warnings')}>
            <Warning className="h-3 w-3" weight="fill" />
            {warnings.length}
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          <p className="mb-1 font-medium">{t('dom.health_warnings')}</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {warnings.map((code) => (
              <li key={code}>{t(`dom.health_warning_${code}`)}</li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
