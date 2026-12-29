import { useLocation, Link } from "react-router-dom";
import { useEffect } from "react";
import { Shield, House as Home, ArrowLeft, MagnifyingGlassMinus as SearchX } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";

const NotFound = () => {
  const location = useLocation();
  const { t } = useLanguage();

  useEffect(() => {
    console.error(
      "404 Error: User attempted to access non-existent route:",
      location.pathname
    );
  }, [location.pathname]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <div className="text-center max-w-lg space-y-8">
        {/* Icon */}
        <div className="flex justify-center">
          <div className="relative">
            <div className="w-28 h-28 rounded-full bg-primary/10 flex items-center justify-center">
              <SearchX className="w-14 h-14 text-primary" />
            </div>
            <div className="absolute -bottom-1 -right-1 w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center border-4 border-background">
              <Shield className="w-5 h-5 text-destructive" />
            </div>
          </div>
        </div>

        {/* Error code */}
        <div>
          <h1 className="text-8xl font-black text-primary/20 leading-none select-none">404</h1>
          <h2 className="text-2xl font-bold text-foreground mt-2">{t('errpage.not_found')}</h2>
          <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
            {t('errpage.not_found_desc')} <code className="px-2 py-0.5 bg-muted rounded text-xs font-mono">{location.pathname}</code>
          </p>
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Button asChild variant="default" size="lg">
            <Link to="/">
              <Home className="w-4 h-4 mr-2" />
              {t('errpage.home')}
            </Link>
          </Button>
          <Button variant="outline" size="lg" onClick={() => window.history.back()}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            {t('errpage.go_back')}
          </Button>
        </div>

        {/* Footer hint */}
        <p className="text-xs text-muted-foreground/60">
          SIEM WordPress — {t('errpage.not_found_hint')}
        </p>
      </div>
    </div>
  );
};

export default NotFound;
