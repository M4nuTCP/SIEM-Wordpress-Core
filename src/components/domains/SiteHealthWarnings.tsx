import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Warning, ArrowSquareOut } from '@phosphor-icons/react';
import { getActiveHealthWarnings, getWarningDocsUrl, Site, SiteWithHeartbeat } from '@/hooks/useSites';
import { useLanguage } from '@/contexts/LanguageContext';

/**
 * Detalle de los avisos de salud reportados por el plugin en el heartbeat,
 * con enlace a la guía de docs de cada uno. Montado en la pestaña Sistema
 * del detalle de dominio; no renderiza nada si el sitio está sano.
 */
export function SiteHealthWarnings({ site }: { site: SiteWithHeartbeat | Site }) {
  const { t } = useLanguage();
  const warnings = getActiveHealthWarnings(site);
  if (warnings.length === 0) return null;

  return (
    <Card className="border-warning/40">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Warning className="h-5 w-5 text-warning" weight="fill" />
          {t('dom.health_warnings_title')}
        </CardTitle>
        <p className="text-sm text-muted-foreground">{t('dom.health_warnings_desc')}</p>
      </CardHeader>
      <CardContent className="space-y-2">
        {warnings.map((code) => {
          const docUrl = getWarningDocsUrl(code);
          return (
            <div
              key={code}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2"
            >
              <span className="text-sm font-medium text-foreground">{t(`dom.health_warning_${code}`)}</span>
              {docUrl && (
                <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
                  <a href={docUrl} target="_blank" rel="noopener noreferrer">
                    <ArrowSquareOut className="h-3.5 w-3.5" />
                    {t('dom.health_warnings_view_guide')}
                  </a>
                </Button>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
