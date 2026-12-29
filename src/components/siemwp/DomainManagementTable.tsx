import { useState, useEffect } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { DotsThree as MoreHorizontal, ArrowSquareOut as ExternalLink, Download, Trash as Trash2, ArrowCounterClockwise as RotateCcw, Pulse as Activity, Warning as AlertTriangle, CheckCircle, Clock, XCircle } from "@phosphor-icons/react";import { useSites, Site, SiteMetrics } from '@/hooks/useSites'
import { useToast } from '@/hooks/use-toast'
import { useLanguage } from '@/contexts/LanguageContext'
import { formatDistanceToNow } from 'date-fns'
import { es, enUS } from 'date-fns/locale'
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { openExternal } from "@/lib/openExternal";

export function DomainManagementTable() {
  const { sites, loading, deleteSite, downloadPlugin, getSitesMetricsBulk } = useSites()
  const [siteMetrics, setSiteMetrics] = useState<Record<string, SiteMetrics>>({})
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [siteToDelete, setSiteToDelete] = useState<Site | null>(null)
  const { toast } = useToast()
  const { t, language } = useLanguage();

  useEffect(() => {
    const loadMetrics = async () => {
      // One aggregated RPC for all sites instead of one alerts query per site.
      const metricsMap = await getSitesMetricsBulk(sites.map(site => site.id))
      setSiteMetrics(metricsMap)
    }

    if (sites.length > 0) {
      loadMetrics()
    }
  }, [sites, getSitesMetricsBulk])

  const handleDeleteSite = async () => {
    if (!siteToDelete) return

    try {
      const result = await deleteSite(siteToDelete.id)
      toast({
        title: t('dmt.domain_deleted'),
        // Mensaje honesto cuando no hemos podido avisar al plugin.
        description: result?.pushConfirmed
          ? `${siteToDelete.domain} ${t('dmt.domain_deleted_desc')}`
          : result?.message
      })
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('dmt.error_delete'),
        variant: "destructive"
      })
    } finally {
      setDeleteDialogOpen(false)
      setSiteToDelete(null)
    }
  }

  const handleDownloadPlugin = async (site: Site) => {
    try {
      await downloadPlugin(site.id)
      toast({
        title: t('dmt.download_started'),
        description: t('dmt.download_desc')
      })
    } catch (error) {
      toast({
        title: t('common.error'),
        description: t('dmt.error_download'),
        variant: "destructive"
      })
    }
  }

  const getStatusIcon = (status: string, lastHeartbeat?: string) => {
    const isRecent = lastHeartbeat && 
      new Date(lastHeartbeat).getTime() > Date.now() - 10 * 60 * 1000 // 10 minutes

    switch (status) {
      case 'active':
        return isRecent ? (
          <CheckCircle className="h-4 w-4 text-green-500" />
        ) : (
          <Clock className="h-4 w-4 text-yellow-500" />
        )
      case 'pending':
        return <Clock className="h-4 w-4 text-yellow-500" />
      case 'error':
        return <AlertTriangle className="h-4 w-4 text-red-500" />
      case 'inactive':
        return <XCircle className="h-4 w-4 text-muted-foreground" />
      default:
        return <Clock className="h-4 w-4 text-yellow-500" />
    }
  }

  const getStatusBadge = (status: string, lastHeartbeat?: string) => {
    const isRecent = lastHeartbeat && 
      new Date(lastHeartbeat).getTime() > Date.now() - 10 * 60 * 1000

    if (status === 'active' && isRecent) {
      return <Badge variant="default" className="bg-green-500">{t('dmt.online')}</Badge>
    } else if (status === 'active') {
      return <Badge variant="secondary">{t('dmt.disconnected')}</Badge>
    } else if (status === 'pending') {
      return <Badge variant="outline">{t('dm.pending')}</Badge>
    } else if (status === 'error') {
      return <Badge variant="destructive">{t('common.error')}</Badge>
    } else {
      return <Badge variant="secondary">{t('dmt.inactive')}</Badge>
    }
  }

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('dmt.registered_domains')}</CardTitle>
        </CardHeader>
        <CardContent>
          <LoadingSpinner />
        </CardContent>
      </Card>
    )
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5" />
            {t('dmt.registered_domains')} ({sites.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {sites.length === 0 ? (
            <div className="text-center py-12">
              <Activity className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-muted-foreground mb-2">
                {t('dmt.no_domains')}
              </h3>
              <p className="text-muted-foreground">
                {t('dmt.add_first')}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('dmt.status')}</TableHead>
                    <TableHead>{t('dmt.domain')}</TableHead>
                    <TableHead>{t('dmt.name')}</TableHead>
                    <TableHead>{t('dmt.alerts')}</TableHead>
                    <TableHead>{t('dmt.last_hb')}</TableHead>
                    <TableHead>{t('dmt.client')}</TableHead>
                    <TableHead className="w-[70px]">{t('dmt.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sites.map((site) => {
                    const metrics = siteMetrics[site.id] || { openAlerts: 0, criticalAlerts: 0, totalAlerts: 0 }
                    
                    return (
                      <TableRow key={site.id}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {getStatusIcon(site.status, site.last_heartbeat)}
                            {getStatusBadge(site.status, site.last_heartbeat)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{site.domain}</span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openExternal(`https://${site.domain}`)}
                              className="h-6 w-6 p-0"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell>{site.name}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {metrics.criticalAlerts > 0 && (
                              <Badge variant="destructive" className="text-xs">
                                {metrics.criticalAlerts} {t('dmt.critical')}
                              </Badge>
                            )}
                            {metrics.openAlerts > 0 && (
                              <Badge variant="secondary" className="text-xs">
                                {metrics.openAlerts} {t('dmt.open')}
                              </Badge>
                            )}
                            {metrics.totalAlerts === 0 && (
                              <span className="text-sm text-muted-foreground">{t('dmt.no_alerts')}</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {site.last_heartbeat ? (
                            <span className="text-sm text-muted-foreground">
                              {formatDistanceToNow(new Date(site.last_heartbeat), { 
                                addSuffix: true, 
                                locale: language === 'es' ? es : enUS
                              })}
                            </span>
                          ) : (
                            <span className="text-sm text-muted-foreground">{t('dmt.never')}</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {site.client ? (
                            <span className="text-sm">{site.client}</span>
                          ) : (
                            <span className="text-sm text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" className="h-8 w-8 p-0">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onClick={() => handleDownloadPlugin(site)}
                              >
                                <Download className="h-4 w-4 mr-2" />
                                {t('dmt.download_plugin')}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => {
                                  setSiteToDelete(site)
                                  setDeleteDialogOpen(true)
                                }}
                                className="text-red-600"
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                {t('common.delete')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('dmt.confirm_delete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('dmt.delete_desc_prefix')} "<strong>{siteToDelete?.domain}</strong>" {t('dmt.delete_desc_suffix')}
              <br /><br />
              <strong>{t('dmt.retention_title')}</strong> {t('dmt.delete_retention')} <strong>{t('dmt.delete_retention_days')}</strong>. {t('dmt.delete_restore')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteSite}
              className="bg-red-600 hover:bg-red-700"
            >
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}