import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { DomainConfiguration } from '@/components/domains/DomainConfiguration';
import { DomainAlertsDashboardEnhanced } from '@/components/domains/DomainAlertsDashboardEnhanced';
import { DomainSettings } from '@/components/domains/DomainSettings';
import { HardeningSection } from '@/components/domains/HardeningSection';
import { DomainOverview } from '@/components/domains/DomainOverview';
import { WordPressSiteInfo } from '@/components/siemwp/WordPressSiteInfo';
import { SiteHealthWarnings } from '@/components/domains/SiteHealthWarnings';
import { DelegatedLoginButton } from '@/components/domains/DelegatedLoginButton';
import { useSites } from '@/hooks/useSites';
import { useToast } from '@/hooks/use-toast';
import { cleanDomainDisplay } from '@/utils/domainUtils';
import { cn } from '@/lib/utils';
import { ArrowLeft, Globe, ArrowsClockwise as RefreshCw, Trash as Trash2, Shield, ShieldCheck, HardDrives as Server, Gear as Settings, Gear as Cog, ArrowSquareOut as ExternalLink, SignIn as LogIn } from "@phosphor-icons/react";
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/contexts/LanguageContext';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { openExternal } from "@/lib/openExternal";

// Versión mínima del plugin que soporta el login delegado a wp-admin.
const DELEGATED_LOGIN_MIN_VERSION = '1.4.0';

const versionGte = (version: string | undefined, min: string): boolean => {
  if (!version) return false;
  const toParts = (v: string) => v.split('.').map((n) => parseInt(n, 10) || 0);
  const a = toParts(version);
  const b = toParts(min);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return true;
};

const DomainDetail = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'alerts';
  const navigate = useNavigate();
  const { sites, loading, deleteSite, fetchSites } = useSites();
  const { toast } = useToast();
  const { t } = useLanguage();
  const [showDomainNotFoundDialog, setShowDomainNotFoundDialog] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [loginSlug, setLoginSlug] = useState<string | null>(null);
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(new Set([activeTab]));

  const handleTabChange = useCallback((value: string) => {
    setMountedTabs(prev => {
      if (prev.has(value)) return prev;
      return new Set(prev).add(value);
    });
    setSearchParams({ tab: value }, { replace: true });
  }, [setSearchParams]);

  // Montar el contenido de la pestaña activa aunque el cambio de ?tab= venga de
  // fuera (deep-link), no solo del clic en el TabsTrigger.
  useEffect(() => {
    setMountedTabs(prev => (prev.has(activeTab) ? prev : new Set(prev).add(activeTab)));
  }, [activeTab]);

  const site = sites.find(s => s.id === id || s.domain === id || s.name.replace(/\s+/g, '-') === id || s.name === id);

  useEffect(() => {
    if (!site?.id) return;
    const fetchHardening = async () => {
      const { data } = await supabase
        .from('site_configurations')
        .select('config_value')
        .eq('site_id', site.id)
        .eq('config_key', 'hardening_state')
        .maybeSingle();
      if (data?.config_value) {
        const config = data.config_value as any;
        if (config.rename_login_enabled && config.rename_login_slug) {
          setLoginSlug(config.rename_login_slug);
        }
      }
    };
    fetchHardening();
  }, [site?.id]);

  useEffect(() => {
    if (!loading && !site && id) {
      setShowDomainNotFoundDialog(true);
    }
    if (!loading && site && site.status === 'inactive') {
      toast({
        title: t('domain.deactivated'),
        description: t('domain.deactivated_desc'),
        variant: "destructive"
      });
      navigate('/app/domains');
    }
  }, [loading, site, id, navigate, toast, t]);

  const handleDeleteDomain = async () => {
    if (!id) return;
    try {
      setDeleting(true);
      const result = await deleteSite(id);
      toast({
        title: t('domain.deleted'),
        // Mensaje honesto cuando no hemos podido avisar al plugin.
        description: result?.pushConfirmed ? t('domain.deleted_desc') : result?.message
      });
      navigate('/app/domains');
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('domain.delete_error'),
        variant: "destructive"
      });
    } finally {
      setDeleting(false);
      setShowDomainNotFoundDialog(false);
    }
  };

  if (loading || !site) {
    return (
      <div className="p-6">
        <LoadingSpinner message={t('domain.loading_info')} />
      </div>
    );
  }

  return <>
    <div className="p-6 space-y-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="outline" onClick={() => navigate('/app/domains')} className="flex items-center gap-2">
            <ArrowLeft className="h-4 w-4" />
            {t('common.back')}
          </Button>
          <div className="flex items-center gap-3">
            <Avatar className="h-9 w-9">
              <AvatarImage src={site.avatar_url || ""} alt={site.name} />
              <AvatarFallback className="text-sm">
                {site.name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)}
              </AvatarFallback>
            </Avatar>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{cleanDomainDisplay(site.domain)}</h1>
              <p className="text-sm text-muted-foreground">{site.name}</p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              const cleanDomain = site.domain.replace(/\/+$/, '').replace(/^https?:\/\//, '');
              openExternal(`https://${cleanDomain}/wp-admin/admin.php?page=siem-wordpress`);
            }}
            className="flex items-center gap-2 min-w-[180px] justify-center"
          >
            <ExternalLink className="h-4 w-4" />
            {t('domain.go_to_plugin')}
          </Button>
          {versionGte(site.plugin_version, DELEGATED_LOGIN_MIN_VERSION) ? (
            <DelegatedLoginButton siteId={site.id} />
          ) : (
            <Button
              variant="outline"
              onClick={() => {
                const cleanDomain = site.domain.replace(/\/+$/, '').replace(/^https?:\/\//, '');
                const loginPath = loginSlug ? `/${loginSlug}` : '/wp-admin';
                openExternal(`https://${cleanDomain}${loginPath}`);
              }}
              className="flex items-center gap-2 min-w-[180px] justify-center"
            >
              <LogIn className="h-4 w-4" />
              {t('domain.go_to_wp_login')}
            </Button>
          )}
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="w-full grid grid-cols-6 relative transition-all duration-300">
          <TabsTrigger value="alerts" className="transition-all duration-300">{t('domain.alerts_tab')}</TabsTrigger>
          <TabsTrigger value="wordpress" className="transition-all duration-300">{t('domain.system_tab')}</TabsTrigger>
          <TabsTrigger value="config" className="transition-all duration-300">{t('domain.mitigation_tab')}</TabsTrigger>
          <TabsTrigger value="hardening" className="transition-all duration-300">{t('domain.hardening_tab')}</TabsTrigger>
          <TabsTrigger value="overview" className="transition-all duration-300">{t('domain.overview_tab')}</TabsTrigger>
          <TabsTrigger value="rules" className="transition-all duration-300">{t('domain.settings_tab')}</TabsTrigger>
        </TabsList>

        <TabsContent value="alerts" forceMount className={cn("mt-6", activeTab !== "alerts" && "hidden")}>
          {mountedTabs.has("alerts") && <DomainAlertsDashboardEnhanced siteId={site.id} siteDomain={cleanDomainDisplay(site.domain)} />}
        </TabsContent>
        <TabsContent value="wordpress" forceMount className={cn("mt-6", activeTab !== "wordpress" && "hidden")}>
          {mountedTabs.has("wordpress") && (
            <div className="space-y-6">
              <SiteHealthWarnings site={site} />
              <WordPressSiteInfo site={site} />
            </div>
          )}
        </TabsContent>
        <TabsContent value="config" forceMount className={cn("mt-6", activeTab !== "config" && "hidden")}>
          {mountedTabs.has("config") && <DomainConfiguration site={site} />}
        </TabsContent>
        <TabsContent value="hardening" forceMount className={cn("mt-6", activeTab !== "hardening" && "hidden")}>
          {mountedTabs.has("hardening") && <HardeningSection siteId={site.id} siteDomain={cleanDomainDisplay(site.domain)} />}
        </TabsContent>
        <TabsContent value="overview" forceMount className={cn("mt-6", activeTab !== "overview" && "hidden")}>
          {mountedTabs.has("overview") && <DomainOverview siteId={site.id} siteDomain={cleanDomainDisplay(site.domain)} />}
        </TabsContent>
        <TabsContent value="rules" forceMount className={cn("mt-6", activeTab !== "rules" && "hidden")}>
          {mountedTabs.has("rules") && <DomainSettings site={site} onUpdate={fetchSites} />}
        </TabsContent>
      </Tabs>
    </div>

    <AlertDialog open={showDomainNotFoundDialog} onOpenChange={setShowDomainNotFoundDialog}>
      <AlertDialogContent className="bg-card border border-border">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-foreground flex items-center gap-2">
            <Globe className="h-5 w-5" />
            {t('domain.not_found')}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-muted-foreground">
            "{id}" {t('domain.not_found_desc')}
            <br /><br />
            <strong>{t('domain.retention_warning')}</strong> <strong>{t('domain.retention_days')}</strong>. {t('domain.retention_restore')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => navigate('/app/domains')}>
            {t('domain.back_to_domains')}
          </AlertDialogCancel>
          <AlertDialogAction onClick={handleDeleteDomain} className="bg-red-600 hover:bg-red-700" disabled={deleting}>
            {deleting ? <>
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              {t('common.deleting')}
            </> : <>
              <Trash2 className="h-4 w-4 mr-2" />
              {t('domain.delete_domain')}
            </>}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
};
export default DomainDetail;
