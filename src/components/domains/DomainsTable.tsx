import { useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getConnectionCause, Site, SiteWithHeartbeat, useSites } from '@/hooks/useSites';
import { useToast } from '@/hooks/use-toast';
import { cleanDomainDisplay } from '@/utils/domainUtils';
import { DotsThree as MoreHorizontal, ArrowsClockwise as RefreshCw, Trash as Trash2, Copy, Eye, Globe, Key, Pulse as Activity } from "@phosphor-icons/react";
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '@/contexts/LanguageContext';
import { compareVersions } from '@/utils/versionComparison';
import { HealthWarningsBadge } from './HealthWarningsBadge';
import { getSitePairCode, SiteSecretsForbiddenError } from "@/lib/siteSecrets";
interface DomainsTableProps {
  sites: SiteWithHeartbeat[];
  loading: boolean;
  onRefresh: () => void;
  onReactivate?: (siteId: string) => void;
  latestPluginVersion?: string;
}
export function DomainsTable({
  sites,
  loading,
  onRefresh,
  onReactivate,
  latestPluginVersion
}: DomainsTableProps) {
  const { t, language } = useLanguage();
  const {
    deleteSite,
    disconnectSite
  } = useSites();
  const {
    toast
  } = useToast();
  const navigate = useNavigate();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [keysDialogOpen, setKeysDialogOpen] = useState(false);
  const [selectedSite, setSelectedSite] = useState<Site | null>(null);
  // El pair_code no viene con el listado: se pide al abrir el diálogo (solo admins).
  const [pairCode, setPairCode] = useState<{ status: 'loading' | 'ok' | 'forbidden' | 'error'; value: string }>({ status: 'loading', value: '' });
  const getStatusBadge = (status: string) => {
    const variants: Record<string, {
      variant: "default" | "secondary" | "destructive" | "outline" | "success" | "warning";
    }> = {
      active:   { variant: "success" },     // verde
      pending:  { variant: "warning" },     // naranja
      inactive: { variant: "destructive" }, // rojo
      error:    { variant: "destructive" }, // rojo
      disconnected: { variant: "destructive" },
    };
    const labelKeys: Record<string, string> = {
      active: 'dom.active',
      pending: 'dom.pending',
      inactive: 'dom.inactive',
      error: 'dom.error',
      disconnected: 'dom.disconnected',
    };
    const config = variants[status] || { variant: "outline" as const };
    return <Badge variant={config.variant}>
        {labelKeys[status] ? t(labelKeys[status]) : status}
      </Badge>;
  };

  const getHeartbeatIndicator = (site: SiteWithHeartbeat) => {
    const cause = getConnectionCause(site);
    const causeLabels = {
      plugin_deactivated_by_user: language === 'es' ? 'Desactivado en WordPress' : 'Disabled in WordPress',
      plugin_disconnected: language === 'es' ? 'Desconectado manualmente' : 'Manually disconnected',
      token_invalidated: language === 'es' ? 'Vinculación inválida' : 'Invalid pairing',
      scheduled_heartbeat_missing: t('dom.cause_scheduled_heartbeat_missing'),
      plugin_signal_lost: language === 'es' ? 'Sin señal del plugin' : 'Plugin signal lost',
      no_heartbeat_yet: t('dom.hb_never'),
      healthy: t('dom.hb_active'),
    };

    const indicators = {
      active: { dotClass: 'bg-success', text: t('dom.hb_active'), tooltip: '' },
      warning: { dotClass: 'bg-warning', text: t('dom.hb_warning'), tooltip: '' },
      critical: { dotClass: 'bg-destructive', text: t('dom.hb_critical'), tooltip: '' },
      disconnected: { dotClass: 'bg-muted-foreground', text: causeLabels[cause], tooltip: '' },
      never: { dotClass: 'bg-foreground/40', text: t('dom.hb_never'), tooltip: '' }
    };
    const indicator = indicators[site.heartbeatStatus as keyof typeof indicators] || indicators.never;
    return (
      <div className="flex items-center gap-2" title={indicator.tooltip}>
        <span className={`status-dot ${indicator.dotClass}`} />
        <span className="text-xs font-medium text-muted-foreground">{indicator.text}</span>
      </div>
    );
  };
  const handleViewKeys = (site: Site) => {
    setSelectedSite(site);
    setPairCode({ status: 'loading', value: '' });
    setKeysDialogOpen(true);
    getSitePairCode(site.id)
      .then((value) => setPairCode({ status: 'ok', value }))
      .catch((error) => setPairCode({ status: error instanceof SiteSecretsForbiddenError ? 'forbidden' : 'error', value: '' }));
  };

  const handleCopyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: t('dom.copied'),
        description: `${label} ${t('dom.copied_to_clipboard')}`
      });
    } catch (error) {
      toast({
        title: t('common.error'),
        description: t('dom.copy_error'),
        variant: "destructive"
      });
    }
  };
  const handleDeleteSite = async (siteId: string, domain: string) => {
    try {
      setDeletingId(siteId);
      const result = await deleteSite(siteId);
      // Si no se pudo avisar al WordPress, se dice: el plugin puede seguir
      // conectado en esa web.
      toast({
        title: t('dom.domain_deleted'),
        description: result?.pushConfirmed
          ? `${domain} ${t('dom.domain_deleted_ok')}`
          : result?.message,
        variant: result?.pushConfirmed ? undefined : 'default'
      });
      onRefresh();
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('dom.delete_error'),
        variant: "destructive"
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleDisconnectSite = async (siteId: string, domain: string) => {
    try {
      setDeletingId(siteId);
      const result = await disconnectSite(siteId);
      toast({
        title: result?.pushConfirmed ? t('dom.disconnected_title') : t('dom.disconnect_pending_title'),
        description: result?.message
      });
      onRefresh();
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('dom.disconnect_error'),
        variant: "destructive"
      });
    } finally {
      setDeletingId(null);
    }
  };
  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString(language, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };
  const hasPluginUpdate = (pluginVersion?: string | null) => {
    if (!pluginVersion || !latestPluginVersion) return false;
    return compareVersions(pluginVersion, latestPluginVersion) < 0;
  };
  if (loading) {
    return <div className="flex items-center justify-center p-8">
        <div className="flex items-center space-x-2">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>{t('dom.loading_domains')}</span>
        </div>
      </div>;
  }
  if (sites.length === 0) {
    return <div className="flex flex-col items-center justify-center p-8 text-center">
        <Globe className="h-12 w-12 text-muted-foreground mb-4" />
        <h3 className="text-lg font-semibold text-foreground mb-2">{t('dom.no_domains')}</h3>
        <p className="text-muted-foreground mb-4">
          {t('dom.start_adding')}
        </p>
      </div>;
  }
  return <div className="overflow-hidden rounded-lg border border-border/80 bg-card shadow-soft">
      <Table>
        <TableHeader className="bg-muted/45">
          <TableRow className="hover:bg-muted/45">
             <TableHead>{t('dom.domain')}</TableHead>
            <TableHead>{t('dom.name')}</TableHead>
            <TableHead>{t('dom.status')}</TableHead>
            <TableHead>{t('dom.plugin')}</TableHead>
            <TableHead>{t('dom.client')}</TableHead>
            <TableHead>{t('dom.creation_date')}</TableHead>
            <TableHead>{t('dom.last_heartbeat')}</TableHead>
            <TableHead>{t('dom.heartbeat')}</TableHead>
            <TableHead className="w-12">{t('dom.actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sites.map(site => {
            const isDisconnected = site.heartbeatStatus === 'disconnected';
            const visibleTags = (site.tags || []).filter(tag => tag !== 'bulk-pairing');
            return (
            <TableRow
              key={site.id}
              className={isDisconnected ? 'bg-destructive/[0.035] ring-1 ring-inset ring-destructive/15 hover:bg-destructive/[0.055]' : 'hover:bg-muted/30'}
            >
              <TableCell>
                <div className="flex items-center space-x-2">
                  <div className="font-semibold text-foreground">{cleanDomainDisplay(site.domain)}</div>
                  {visibleTags.length > 0 && <div className="flex gap-1">
                      {visibleTags.slice(0, 2).map(tag => <Badge key={tag} variant="outline" className="text-xs">
                          {tag}
                        </Badge>)}
                      {visibleTags.length > 2 && <Badge variant="outline" className="text-xs">
                          +{visibleTags.length - 2}
                        </Badge>}
                    </div>}
                </div>
              </TableCell>
              <TableCell>{site.name}</TableCell>
              <TableCell>{getStatusBadge(isDisconnected ? 'disconnected' : site.status)}</TableCell>
              <TableCell>
                {site.plugin_version ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="font-mono text-xs">v{site.plugin_version}</Badge>
                    {hasPluginUpdate(site.plugin_version) && (
                      <Badge variant="warning" className="text-xs">{t('wsi.toast.update_available')}</Badge>
                    )}
                  </div>
                ) : (
                  <span className="text-muted-foreground text-xs">-</span>
                )}
              </TableCell>
              <TableCell>
                {site.client ? <Badge variant="outline">{site.client}</Badge> : <span className="text-muted-foreground">-</span>}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {formatDate(site.created_at)}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {site.last_heartbeat ? formatDate(site.last_heartbeat) : <span className="text-muted-foreground">{t('dom.no_heartbeat')}</span>}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  {getHeartbeatIndicator(site)}
                  <HealthWarningsBadge site={site} />
                </div>
              </TableCell>
              <TableCell>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="h-8 w-8 p-0">
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48 bg-popover border border-border shadow-lg z-50">
                    <DropdownMenuItem onClick={() => handleViewKeys(site)}>
                      <Key className="h-4 w-4 mr-2" />
                      {t('dom.view_keys')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate(`/app/domain/${site.id}`)}>
                      <Eye className="h-4 w-4 mr-2" />
                      {t('dom.view_siem')}
                    </DropdownMenuItem>
                    {onReactivate && (
                      site.status === 'pending' ||
                      site.status === 'inactive' ||
                      site.heartbeatStatus === 'critical' ||
                      site.heartbeatStatus === 'disconnected' ||
                      site.heartbeatStatus === 'never'
                    ) && (
                      <DropdownMenuItem onClick={() => onReactivate(site.id)}>
                        <Activity className="h-4 w-4 mr-2" />
                        {t('dom.reconnect_domain')}
                      </DropdownMenuItem>
                    )}
                    
                    {/* Desconectar: corta la vinculación conservando dominio,
                        historial y alertas. Antes la única salida era eliminar. */}
                    {site.status !== 'inactive' && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <DropdownMenuItem onSelect={e => e.preventDefault()}>
                            <Activity className="h-4 w-4 mr-2" />
                            {t('dom.disconnect')}
                          </DropdownMenuItem>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="bg-card border border-border">
                          <AlertDialogHeader>
                            <AlertDialogTitle className="text-foreground">{t('dom.disconnect_domain_q')}</AlertDialogTitle>
                            <AlertDialogDescription className="text-muted-foreground">
                              {t('dom.disconnect_domain_desc')} <strong>{site.domain}</strong>. {t('dom.disconnect_domain_desc2')}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t('dom.cancel')}</AlertDialogCancel>
                            <AlertDialogAction onClick={() => handleDisconnectSite(site.id, site.domain)} disabled={deletingId === site.id}>
                              {deletingId === site.id ? <RefreshCw className="h-4 w-4 animate-spin mr-2" /> : null}
                              {t('dom.disconnect')}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}

                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <DropdownMenuItem onSelect={e => e.preventDefault()}>
                          <Trash2 className="h-4 w-4 mr-2" />
                          {t('dom.delete')}
                        </DropdownMenuItem>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="bg-card border border-border">
                        <AlertDialogHeader>
                          <AlertDialogTitle className="text-foreground">{t('dom.delete_domain_q')}</AlertDialogTitle>
                          <AlertDialogDescription className="text-muted-foreground">
                            {t('dom.delete_domain_desc')} <strong>{site.domain}</strong> {t('dom.delete_domain_desc2')}
                            <br /><br />
                            <strong>⚠️ {t('dom.alert_retention')}:</strong> {t('dom.alert_retention_desc')} <strong>{t('dom.two_days')}</strong>. {t('dom.alert_retention_desc2')}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t('dom.cancel')}</AlertDialogCancel>
                          <AlertDialogAction onClick={() => handleDeleteSite(site.id, site.domain)} className="bg-red-600 hover:bg-red-700" disabled={deletingId === site.id}>
                            {deletingId === site.id ? <RefreshCw className="h-4 w-4 animate-spin mr-2" /> : null}
                            {t('dom.delete')}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
            );
          })}
        </TableBody>
      </Table>
      
      <Dialog open={keysDialogOpen} onOpenChange={setKeysDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('dom.site_keys')}</DialogTitle>
            <DialogDescription>
              {t('dom.site_keys_desc')} {selectedSite?.domain}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="site-id">Site ID</Label>
              <div className="flex">
                <Input
                  id="site-id"
                  value={selectedSite?.id || ''}
                  readOnly
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="ml-2"
                  onClick={() => handleCopyToClipboard(selectedSite?.id || '', 'Site ID')}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pair-code">Pair Code</Label>
              <div className="flex">
                <Input
                  id="pair-code"
                  value={pairCode.status === 'ok' ? pairCode.value : pairCode.status === 'loading' ? t('dom.loading') : ''}
                  placeholder={pairCode.status === 'forbidden' ? t('dom.pair_code_admin_only') : pairCode.status === 'error' ? t('dom.pair_code_error') : undefined}
                  readOnly
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="ml-2"
                  disabled={pairCode.status !== 'ok'}
                  onClick={() => handleCopyToClipboard(pairCode.value, 'Pair Code')}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>;
}
