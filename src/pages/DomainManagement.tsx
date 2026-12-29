import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Plus, BookOpen, WarningCircle, StackPlus, SquaresFour, List } from "@phosphor-icons/react";
import { DomainsTable } from '@/components/domains/DomainsTable';
import { DomainCards } from '@/components/domains/DomainCards';
import { DomainFilters } from '@/components/domains/DomainFilters';
import { DomainOnboardingFlow } from '@/components/siemwp/DomainOnboardingFlow';
import { InactiveDomainsAlert } from '@/components/domains/InactiveDomainsAlert';
import { DomainReactivationModal } from '@/components/domains/DomainReactivationModal';
import { BulkPairingDialog } from '@/components/domains/BulkPairingDialog';
import { useSites, SiteWithHeartbeat } from '@/hooks/useSites';
import { useToast } from '@/hooks/use-toast';
import { useLanguage } from '@/contexts/LanguageContext';
import { usePluginUpdateNotice } from '@/hooks/usePluginUpdateNotice';
import { openExternal } from "@/lib/openExternal";
import { docsPage } from "@/lib/links";

export function DomainManagement() {
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showReactivationModal, setShowReactivationModal] = useState(false);
  const [showBulkPairing, setShowBulkPairing] = useState(false);
  const [showPluginUpdatePendingOnly, setShowPluginUpdatePendingOnly] = useState(false);
  const [selectedSiteForReactivation, setSelectedSiteForReactivation] = useState<SiteWithHeartbeat | null>(null);
  const [filters, setFilters] = useState({
    search: '',
    status: 'all',
    pluginVersion: 'all'
  });
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('cards');
  const {
    sites,
    sitesWithHeartbeat,
    loading,
    fetchSites,
    deleteSite,
    reactivateDomain,
    downloadPlugin
  } = useSites();
  const {
    toast
  } = useToast();
  const {
    t,
    language
  } = useLanguage();
  const isSpanish = language === 'es';
  const {
    latestPluginVersion,
    pluginUpdateMessage,
    outdatedPluginSites,
    outdatedPluginSiteIds,
  } = usePluginUpdateNotice(sitesWithHeartbeat);
  const handleAddDomain = () => {
    setShowOnboarding(true);
  };

  const handleReactivateDomain = async (siteId: string) => {
    const site = sitesWithHeartbeat.find(s => s.id === siteId);
    if (!site) return;

    // Try the remote path first. If the plugin reactivates itself, the operator
    // never has to open the WordPress admin and we skip the manual modal.
    try {
      const result = await reactivateDomain(siteId);
      if (result.mode === 'remote') {
        toast({
          title: t('domain.reactivated'),
          description: t('domain.reactivated_desc'),
        });
        await fetchSites();
        return;
      }
      if (result.mode === 'remote-pending') {
        toast({
          title: t('dom.reconnect_pending'),
          description: result.data?.error || t('dom.reconnect_manual_required_desc'),
          variant: 'destructive',
        });
        await fetchSites();
        return;
      }
      // Fallback: the remote tunnel didn't work — likely the plugin in the
      // WordPress lost its credentials (uninstall + reinstall, manual
      // delete-and-reinstall on an old plugin version, etc). Warn explicitly
      // so the operator doesn't think nothing happened, then open the modal
      // with the freshly generated pair_code.
      toast({
        title: t('dom.reconnect_manual_required'),
        description: t('dom.reconnect_manual_required_desc'),
        variant: 'destructive',
      });
      setSelectedSiteForReactivation({ ...site, pair_code: result.data?.pair_code ?? site.pair_code });
      setShowReactivationModal(true);
    } catch (error) {
      // El motivo real viaja en el mensaje del error: se enseña tal cual para
      // que el operador sepa por qué ha fallado la reactivación.
      toast({
        title: t('common.error'),
        description: error instanceof Error && error.name === 'SITE_SECRETS_FORBIDDEN'
          ? t('dom.pair_code_admin_only')
          : error instanceof Error && error.message ? error.message : t('domain.reactivate_error'),
        variant: 'destructive',
      });
    }
  };

  const handleReactivationConfirm = async (siteId: string) => {
    // Manual flow only: the modal asked the operator to re-pair from the WP side.
    // The pair_code is already in the DB (set by the manual fallback above);
    // here we just close the modal and refresh.
    setShowReactivationModal(false);
    await fetchSites();
  };

  const handleDownloadFromModal = async (siteId: string) => {
    try {
      await downloadPlugin(siteId);
      toast({
        title: t('domain.download_started'),
        description: t('domain.downloading')
      });
    } catch (error) {
      toast({
        title: t('common.error'),
        description: t('domain.download_error'),
        variant: 'destructive'
      });
    }
  };
  const filteredSites = sitesWithHeartbeat.filter(site => {
    const matchesSearch = site.domain.toLowerCase().includes(filters.search.toLowerCase()) || site.name.toLowerCase().includes(filters.search.toLowerCase());
    const matchesStatus = filters.status === 'all' || site.status === filters.status;
    const matchesVersion = filters.pluginVersion === 'all' || site.plugin_version === filters.pluginVersion;
    const matchesPluginUpdate = !showPluginUpdatePendingOnly || outdatedPluginSiteIds.has(site.id);
    return matchesSearch && matchesStatus && matchesVersion && matchesPluginUpdate;
  });

  const availableVersions = [...new Set(sitesWithHeartbeat.map(s => s.plugin_version).filter(Boolean) as string[])].sort();

  const inactiveDomains = sitesWithHeartbeat.filter(
    site => site.heartbeatStatus === 'disconnected' || site.heartbeatStatus === 'critical' || site.heartbeatStatus === 'never'
  );

  const stats = {
    total: sites.length,
    active: sites.filter(s => s.status === 'active').length,
    pending: sites.filter(s => s.status === 'pending').length,
    inactive: sites.filter(s => s.status === 'inactive').length
  };

  return <div className="space-y-8 w-full px-4 sm:px-6 lg:px-8 xl:px-10 max-w-[1700px] mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="sr-only">{t('domains.title')}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              {stats.active} {t('common.active').toLowerCase()}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-warning" />
              {stats.pending} {t('common.pending').toLowerCase()}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
              {stats.inactive} {t('common.inactive').toLowerCase()}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openExternal(docsPage('get-started/connect-a-site', language))}
          >
            <BookOpen className="h-4 w-4 mr-2" />
            {t('domain.docs_add')}
          </Button>
          {!showOnboarding && !showBulkPairing && (
            <>
              <Button variant="outline" size="sm" onClick={() => setShowBulkPairing(true)}>
                <StackPlus className="h-4 w-4 mr-2" />
                {t('dom.bulk_add')}
              </Button>
              <Button size="sm" onClick={handleAddDomain} className="bg-primary hover:bg-primary-hover text-white">
                <Plus className="h-4 w-4 mr-2" />
                {t('domains.add_domain')}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Inline Onboarding Flow */}
      <DomainOnboardingFlow open={showOnboarding} onOpenChange={setShowOnboarding} onComplete={() => {
        setShowOnboarding(false);
        fetchSites();
      }} />

      <BulkPairingDialog
        open={showBulkPairing}
        onOpenChange={setShowBulkPairing}
      />

      {/* Rest of page content - hidden while onboarding is active */}
      {!showOnboarding && !showBulkPairing && (
        <>
          {/* Inactive Domains Alert */}
          <InactiveDomainsAlert 
            inactiveDomains={inactiveDomains}
            onReactivate={handleReactivateDomain}
            onDelete={async (siteId: string) => {
              try {
                const result = await deleteSite(siteId);
                toast({
                  title: t('domain.deleted'),
                  // Si no hemos podido avisar al plugin, decirlo en vez de
                  // afirmar que todo fue bien.
                  description: result?.pushConfirmed ? t('domain.deleted_desc') : result?.message,
                });
                fetchSites();
              } catch (error) {
                toast({
                  title: t('common.error'),
                  description: error instanceof Error ? error.message : t('domain.delete_error'),
                  variant: "destructive",
                });
              }
            }}
          />


          {latestPluginVersion && outdatedPluginSites.length > 0 && (
            <Card className="border-amber-300 bg-amber-50/70 dark:border-amber-500/40 dark:bg-amber-500/10">
              <CardContent className="p-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <div className="flex gap-3">
                    <WarningCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold text-amber-900 dark:text-amber-100">
                        {isSpanish ? 'Nueva versión del plugin disponible' : 'New plugin version available'}: v{latestPluginVersion}
                      </p>
                      <p className="text-sm text-amber-800/90 dark:text-amber-100/80">
                        {isSpanish
                          ? `Webs con una versión anterior del plugin SIEM WordPress: ${outdatedPluginSites.length}.`
                          : `Sites with an older version of the SIEM WordPress plugin: ${outdatedPluginSites.length}.`}
                      </p>
                      {pluginUpdateMessage && (
                        <p className="text-sm text-amber-800/90 dark:text-amber-100/80 mt-2">
                          {pluginUpdateMessage}
                        </p>
                      )}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-amber-300 bg-background/80 hover:bg-background"
                    onClick={() => setShowPluginUpdatePendingOnly(prev => !prev)}
                  >
                    {showPluginUpdatePendingOnly
                      ? (isSpanish ? 'Mostrar todas' : 'Show all')
                      : (isSpanish ? 'Filtrar pendientes' : 'Show pending only')}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Toolbar + listado, planos sobre el fondo de página */}
          <div className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 flex-1">
                <DomainFilters filters={filters} onFiltersChange={setFilters} availableVersions={availableVersions} />
              </div>
              <div className="flex items-center justify-between gap-3 lg:justify-end">
                <span className="text-sm tabular-nums text-muted-foreground">
                  {filteredSites.length}{' '}
                  {(filteredSites.length === 1 ? t('dom.domain') : t('nav.domains')).toLowerCase()}
                </span>
                <div className="inline-flex items-center rounded-md border border-border bg-muted p-0.5">
                  <Button
                    variant={viewMode === 'cards' ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => setViewMode('cards')}
                    aria-pressed={viewMode === 'cards'}
                    aria-label={t('dom.view_cards')}
                    className="h-8 px-2"
                  >
                    <SquaresFour className="h-4 w-4" />
                  </Button>
                  <Button
                    variant={viewMode === 'list' ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => setViewMode('list')}
                    aria-pressed={viewMode === 'list'}
                    aria-label={t('dom.view_list')}
                    className="h-8 px-2"
                  >
                    <List className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
            {viewMode === 'cards' ? (
              <DomainCards
                sites={filteredSites}
                loading={loading}
                onReactivate={handleReactivateDomain}
                latestPluginVersion={latestPluginVersion}
              />
            ) : (
              <DomainsTable
                sites={filteredSites}
                loading={loading}
                onRefresh={fetchSites}
                onReactivate={handleReactivateDomain}
                latestPluginVersion={latestPluginVersion}
              />
            )}
          </div>
        </>
      )}

      {/* Reactivation Modal */}
      <DomainReactivationModal
        open={showReactivationModal}
        onOpenChange={setShowReactivationModal}
        site={selectedSiteForReactivation}
        onReactivate={handleReactivationConfirm}
        onDownloadPlugin={handleDownloadFromModal}
      />
    </div>;
}
