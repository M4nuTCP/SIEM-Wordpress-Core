import { Button } from '@/components/ui/button';
import { ArrowsClockwise as RefreshCw, ArrowLeft } from '@phosphor-icons/react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '@/contexts/LanguageContext';

/**
 * Fallback compacto para el ErrorBoundary de nivel de contenido (envuelve el
 * <Outlet/> del panel). Un fallo de render de una página queda contenido en el
 * área de contenido: el sidebar sigue vivo, en vez de que
 * el ErrorBoundary raíz reemplace toda la app por una pantalla 500.
 */
export function ContentErrorFallback({ resetError }: { error?: Error; resetError: () => void }) {
  const navigate = useNavigate();
  const { t } = useLanguage();

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-sm space-y-4 text-center">
        <h2 className="text-base font-semibold text-foreground">{t('error.section_title')}</h2>
        <p className="text-sm text-muted-foreground">{t('error.section_desc')}</p>
        <div className="flex justify-center gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={resetError}>
            <RefreshCw className="mr-2 h-4 w-4" />
            {t('error.retry')}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              resetError();
              navigate('/app/domains');
            }}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('error.back')}
          </Button>
        </div>
      </div>
    </div>
  );
}
