import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Shield, Plus, ArrowSquareOut as ExternalLink, Globe, Pulse as Activity } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { useSites } from "@/hooks/useSites";
import { useLanguage } from "@/contexts/LanguageContext";

const Dashboard = () => {
  const navigate = useNavigate();
  const { sites } = useSites();
  const { t, language } = useLanguage();

  const totalDomains = sites.length;

  return (
    <div className="mx-auto max-w-[1500px] space-y-8">
      <div className="command-card flex flex-col gap-5 rounded-md px-5 py-5 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">{t('dashboard.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('dashboard.subtitle')}</p>
        </div>
        <Button onClick={() => navigate('/app/domains')} className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white">
          <Plus className="h-4 w-4" />
          {t('dashboard.add_domain')}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="metric-panel">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-muted-foreground">{t('dashboard.monitored_domains')}</p>
            <Shield className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-4 text-3xl font-semibold text-foreground">{totalDomains}</div>
          <p className="mt-1 text-xs text-muted-foreground">{t('dashboard.sites_under_watch')}</p>
        </div>
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold text-foreground">{t('dashboard.wordpress_sites')}</h2>
        </div>
        
        {sites.length === 0 ? (
          <Card className="command-card">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Globe className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold mb-2">{t('dashboard.no_domains')}</h3>
              <p className="text-muted-foreground text-center mb-6">
                {t('dashboard.register_first')}
              </p>
              <Button onClick={() => navigate('/app/domains')} className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white">
                <Plus className="h-4 w-4" />
                {t('dashboard.register_first_domain')}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3">
            {sites.map((site) => (
              <Card key={site.id} className="command-card transition-colors hover:bg-muted/20">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-md border border-primary/15 bg-primary/8">
                        <Shield className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <CardTitle className="text-lg">{site.name}</CardTitle>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-sm text-muted-foreground">{site.domain}</span>
                          <ExternalLink className="h-3 w-3 text-muted-foreground" />
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate(`/app/domain/${site.id}`)}
                    >
                      {t('dashboard.view_details')}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-6">
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-muted-foreground">{t('dashboard.status_label')}</span>
                        <Badge 
                          variant="secondary" 
                          className={
                            site.status === 'active' 
                              ? "bg-success/10 text-success border-success/20"
                              : site.status === 'pending'
                              ? "bg-warning/10 text-warning border-warning/20"
                              : "bg-muted/10 text-muted-foreground border-muted/20"
                          }
                        >
                          {site.status === 'active' ? t('dashboard.status_active') : site.status === 'pending' ? t('dashboard.status_pending') : t('dashboard.status_disconnected')}
                        </Badge>
                      </div>
                    </div>
                    {site.last_heartbeat && (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Activity className="h-3.5 w-3.5" />
                        {t('dashboard.last_heartbeat')}: {new Date(site.last_heartbeat).toLocaleDateString(language)}
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default Dashboard;
