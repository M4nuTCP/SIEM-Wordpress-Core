import { useState, useEffect } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { MitigationService } from '@/services/MitigationService';
import { WhitelistedIP } from '@/types/mitigation';
import { Plus, Trash as Trash2, Shield, Plug, Monitor, ArrowsClockwise as RefreshCw, FloppyDisk } from "@phosphor-icons/react";
import { useToast } from '@/hooks/use-toast';
import { formatDistanceToNow } from 'date-fns';
import { es, enUS } from 'date-fns/locale';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { useLanguage } from '@/contexts/LanguageContext';
import { normalizeIPAddress } from '@/utils/ipAddress';
import { supabase } from '@/integrations/supabase/client';

interface WhitelistPanelProps {
  siteId?: string;
}

export function WhitelistPanel({ siteId }: WhitelistPanelProps) {
  const [whitelist, setWhitelist] = useState<WhitelistedIP[]>([]);
  const [pluginWhitelist, setPluginWhitelist] = useState<string[]>([]);
  const [pluginLastSync, setPluginLastSync] = useState<string | null>(null);
  const [inherited, setInherited] = useState<{ ip: string; description: string }[]>([]);
  const [inheritanceConfirmed, setInheritanceConfirmed] = useState(false);
  const [inheritanceError, setInheritanceError] = useState(false);
  const [newIP, setNewIP] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [removingIP, setRemovingIP] = useState<string | null>(null);
  const [savingIP, setSavingIP] = useState<string | null>(null);
  const { toast } = useToast();
  const { t, language } = useLanguage();
  const dateLocale = language === 'es' ? es : enUS;

  useEffect(() => {
    loadWhitelist();
  }, [siteId]);

  const loadWhitelist = async () => {
    setLoading(true);
    setInherited([]);
    setInheritanceConfirmed(false);
    setInheritanceError(false);
    // La política de la organización también vive en el plugin, así que una IP
    // heredada no está «solo en WordPress» aunque falte en la lista local.
    const inheritedIPs = new Set<string>();
    try {
      if (siteId) {
        try {
          const site = await supabase.from('sites').select('organization_id').eq('id', siteId).single();
          if (site.error) throw site.error;
          const [policy, ack] = await Promise.all([
            supabase.from('organization_whitelist_policies').select('entries,revision').eq('organization_id', site.data.organization_id).maybeSingle(),
            supabase.from('site_configurations').select('config_value').eq('site_id', siteId).eq('config_key', 'organization_whitelist_ack').maybeSingle(),
          ]);
          if (policy.error || ack.error) throw policy.error || ack.error;
          const value = policy.data as unknown as { entries: { ip: string; description: string }[]; revision: number } | null;
          const receipt = ack.data?.config_value as { organization_id?: string; revision?: number } | null;
          setInherited(value?.entries || []);
          (value?.entries || []).forEach(entry => { const ip = normalizeIPAddress(entry.ip); if (ip) inheritedIPs.add(ip); });
          setInheritanceConfirmed(!!value && receipt?.organization_id === site.data.organization_id && Number(receipt?.revision) === Number(value.revision));
        } catch { setInheritanceError(true); }
        const config = await MitigationService.getMitigationConfigForSite(siteId);
        setWhitelist(config.whitelist.map(w => ({ ...w, ip_address: normalizeIPAddress(w.ip_address) || w.ip_address })));
        // La instantánea del plugin (plugin_whitelist_ips) llega ANTES de que la
        // sincronización le sobrescriba la lista con ip_whitelist. Lo que solo
        // está ahí no lo protege nadie: la próxima sync lo borra de WordPress.
        const siemIPSet = new Set(config.whitelist.map((w: WhitelistedIP) => normalizeIPAddress(w.ip_address) || w.ip_address));
        const dedupedPluginIPs = [...new Set((config.pluginData.whitelist_ips || []).map(ip => normalizeIPAddress(ip) || ip))].filter(
          (ip: string) => !siemIPSet.has(ip) && !inheritedIPs.has(ip)
        );
        setPluginWhitelist(dedupedPluginIPs);
        setPluginLastSync(config.pluginData.last_sync);
      } else {
        setWhitelist(MitigationService.getWhitelist());
        setPluginWhitelist([]);
        setPluginLastSync(null);
      }
    } catch (error) {
      console.error('Error loading whitelist:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleAdd = async () => {
    if (!newIP) {
      toast({ title: t('common.error'), description: t('wlp.ip_enter'), variant: 'destructive' });
      return;
    }
    const normalizedIP = normalizeIPAddress(newIP);
    if (!normalizedIP) {
      toast({ title: t('common.error'), description: t('wlp.ip_invalid'), variant: 'destructive' });
      return;
    }
    try {
      // Una IP que solo está en WordPress no cuenta como duplicada: añadirla
      // aquí es justo lo que la protege.
      if (whitelist.some(w => normalizeIPAddress(w.ip_address) === normalizedIP)) {
        toast({ title: t('common.error'), description: t('wlp.ip_duplicate'), variant: 'destructive' });
        return;
      }
      const newEntry = MitigationService.addToWhitelist(normalizedIP, newDescription || t('wlp.no_desc'));
      if (siteId) {
        const updatedWhitelist = [...whitelist, newEntry];
        await MitigationService.saveWhitelistForSite(siteId, updatedWhitelist);
        await notifyPluginAdd(normalizedIP, newDescription || t('wlp.no_desc'));
      } else {
        toast({ title: t('wlp.added_ok'), description: t('wlp.ip_added_full_desc').replace('{ip}', normalizedIP) });
      }
      setNewIP('');
      setNewDescription('');
      setDialogOpen(false);
      await loadWhitelist();
    } catch (error) {
      toast({ title: t('common.error'), description: t('wlp.add_error'), variant: 'destructive' });
    }
  };

  // El panel ya está guardado; aquí solo avisamos a WordPress. Si no responde,
  // lo decimos en vez de fingir que todo fue bien: lo recibirá en la próxima sync.
  const notifyPluginAdd = async (ip: string, description: string) => {
    if (!siteId) return;
    try {
      await MitigationService.pushToPlugin(siteId, 'push_whitelist_add', { ip, description });
      toast({ title: t('wlp.added_ok'), description: t('wlp.ip_added_full_desc').replace('{ip}', ip) });
    } catch (pushErr) {
      console.error('Push whitelist to plugin failed:', pushErr);
      toast({ title: t('wlp.added_ok'), description: t('wlp.added_push_pending').replace('{ip}', ip) });
    }
    await unblockWhitelisted(ip);
  };

  // Si la IP estaba bloqueada en este sitio, se desbloquea sola.
  const unblockWhitelisted = async (ip: string) => {
    if (!siteId) return;
    try {
      const { unblocked, failed } = await MitigationService.unblockWhitelistedIP(ip, [siteId]);
      if (unblocked) toast({ title: t('wlp.auto_unblocked'), description: t('wlp.auto_unblocked_desc').replace('{ip}', ip) });
      if (failed) throw new Error('unblock');
    } catch (error) {
      console.error('Auto-unblock of whitelisted IP failed:', error);
      toast({ title: t('common.error'), description: t('wlp.auto_unblock_error').replace('{ip}', ip), variant: 'destructive' });
    }
  };

  const handleSaveToPanel = async (ip: string) => {
    if (!siteId) return;
    setSavingIP(ip);
    try {
      // Lectura estricta: si falla, abortamos. getMitigationConfigForSite
      // devuelve una lista de respaldo en caso de error y guardaría sobre ella.
      const currentIPs = await MitigationService.getSiteWhitelistIPs(siteId);
      if (!currentIPs.includes(ip)) {
        // saveWhitelistForSite solo persiste ip_address; el resto es relleno.
        const entries: WhitelistedIP[] = [...currentIPs, ip].map(address => ({
          id: crypto.randomUUID(), ip_address: address, description: '', created_at: new Date().toISOString(),
        }));
        await MitigationService.saveWhitelistForSite(siteId, entries);
      }
      await notifyPluginAdd(ip, t('wlp.wp_only_saved_desc'));
      await loadWhitelist();
    } catch (error) {
      toast({ title: t('common.error'), description: t('wlp.add_error'), variant: 'destructive' });
    } finally {
      setSavingIP(null);
    }
  };

  const handleRemove = async (id: string, ipAddress: string) => {
    setRemovingIP(ipAddress);
    try {
      MitigationService.removeFromWhitelist(id);
      if (siteId) {
        const updatedWhitelist = whitelist.filter(item => item.id !== id);
        await MitigationService.saveWhitelistForSite(siteId, updatedWhitelist);
        try {
          await MitigationService.pushToPlugin(siteId, 'push_whitelist_remove', { ip: ipAddress });
        } catch (pushErr) {
          console.error('Push whitelist removal to plugin failed:', pushErr);
        }
      }
      toast({ title: t('wlp.removed_ok'), description: t('wlp.ip_removed_full_desc').replace('{ip}', ipAddress) });
      await loadWhitelist();
    } catch (error) {
      toast({ title: t('common.error'), description: t('wlp.remove_error'), variant: 'destructive' });
    } finally {
      setRemovingIP(null);
    }
  };

  const handleRemovePluginIP = async (ip: string) => {
    if (!siteId) return;
    setRemovingIP(ip);
    try {
      await MitigationService.pushToPlugin(siteId, 'push_whitelist_remove', { ip });

      const [currentConfig, currentPluginWhitelist] = await Promise.all([
        MitigationService.getMitigationConfigForSite(siteId),
        MitigationService.getPluginWhitelistIPs(siteId),
      ]);

      const updatedWhitelist = currentConfig.whitelist.filter(
        (w: WhitelistedIP) => normalizeIPAddress(w.ip_address) !== normalizeIPAddress(ip)
      );
      const updatedPluginWhitelist = currentPluginWhitelist.filter((pluginIP) => normalizeIPAddress(pluginIP) !== normalizeIPAddress(ip));

      await Promise.all([
        MitigationService.saveWhitelistForSite(siteId, updatedWhitelist),
        MitigationService.savePluginWhitelistForSite(siteId, updatedPluginWhitelist),
      ]);

      toast({ title: t('wlp.removed_ok'), description: t('wlp.ip_removed_full_desc').replace('{ip}', ip) });
      await loadWhitelist();
    } catch (error) {
      toast({ title: t('common.error'), description: t('wlp.remove_plugin_error'), variant: 'destructive' });
    } finally {
      setRemovingIP(null);
    }
  };

  const totalCount = whitelist.length + pluginWhitelist.length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <Card className="p-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Shield className="h-5 w-5 text-green-500" />
              {t('wlp.title')}
            </h3>
            {siteId && pluginLastSync && pluginWhitelist.length > 0 && (
              <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                <Plug className="h-3 w-3" />
                {t('wlp.plugin_sync_info').replace('{count}', String(pluginWhitelist.length)).replace('{time}', formatDistanceToNow(new Date(pluginLastSync), { locale: dateLocale, addSuffix: true }))}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" onClick={loadWhitelist} disabled={loading} title={t('wlp.refresh_tooltip')}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild>
                <Button className="bg-primary hover:bg-primary-hover">
                  <Plus className="h-4 w-4 mr-2" />
                  {t('wlp.add_ip')}
                </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('wlp.add_title')}</DialogTitle>
                <DialogDescription>{t('wlp.add_desc')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label htmlFor="new-ip">{t('wlp.ip_label')}</Label>
                  <Input id="new-ip" placeholder={t('wlp.ip_placeholder')} value={newIP} onChange={(e) => setNewIP(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-description">{t('wlp.desc_label')}</Label>
                  <Textarea id="new-description" placeholder={t('wlp.desc_placeholder')} value={newDescription} onChange={(e) => setNewDescription(e.target.value)} rows={3} />
                </div>
                <Button onClick={handleAdd} className="w-full bg-primary hover:bg-primary-hover">
                  {t('wlp.add_btn')}
                </Button>
              </div>
            </DialogContent>
           </Dialog>
          </div>
        </div>
      </Card>

      {siteId && (inherited.length > 0 || inheritanceError) && (
        <Card className="p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-medium">{language === 'es' ? 'Heredadas de la organización' : 'Inherited from the organization'}</h4>
            {!inheritanceError && <Badge variant={inheritanceConfirmed ? 'default' : 'secondary'}>{inheritanceConfirmed ? (language === 'es' ? 'Confirmada por WordPress' : 'Confirmed by WordPress') : (language === 'es' ? 'Pendiente de confirmación' : 'Awaiting confirmation')}</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">{language === 'es' ? 'Se gestionan una sola vez en la lista blanca de la organización y se aplican automáticamente a este dominio. Las excepciones locales de abajo se conservan por separado.' : 'Managed once in the organization whitelist and applied automatically to this domain. Local exceptions below are kept separately.'}</p>
          {inheritanceError ? <p role="alert" className="text-sm text-destructive">{language === 'es' ? 'No se pudo comprobar la lista heredada.' : 'Could not check the inherited list.'}</p> : inherited.map(entry => <div key={entry.ip} className="flex flex-wrap gap-3 text-sm"><code>{entry.ip}</code><span className="text-muted-foreground">{entry.description}</span></div>)}
        </Card>
      )}

      {/* Whitelist Table */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('bip.ip_address_label')}</TableHead>
              <TableHead>{t('wlp.description_col')}</TableHead>
              <TableHead>{t('wlp.origin_col')}</TableHead>
              <TableHead>{t('wlp.added_col')}</TableHead>
              <TableHead className="text-right">{t('wlp.actions_col')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {totalCount === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-8">
                  <div className="flex flex-col items-center gap-2 text-muted-foreground">
                    <Shield className="h-12 w-12 opacity-50" />
                    <p>{inherited.length ? (language === 'es' ? 'No hay excepciones locales adicionales' : 'No additional local exceptions') : t('wlp.no_ips')}</p>
                    {!inherited.length && <p className="text-sm">{t('wlp.no_ips_desc')}</p>}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              <>
                {/* IPs que solo están en WordPress: la próxima sync las quita */}
                {pluginWhitelist.map((ip) => (
                  <TableRow key={`plugin-${ip}`}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-2 rounded-full bg-warning" />
                        <code className="px-2.5 py-1 rounded-md bg-muted border border-border text-foreground font-mono text-sm font-semibold tracking-wide">
                          {ip}
                        </code>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{t('wlp.wp_only_desc')}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="border-warning/30 text-warning bg-warning/10 gap-1 whitespace-nowrap">
                        <Plug className="h-3 w-3" />
                        {t('wlp.wp_only_badge')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {pluginLastSync ? formatDistanceToNow(new Date(pluginLastSync), { locale: dateLocale, addSuffix: true }) : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button onClick={() => handleSaveToPanel(ip)} variant="outline" size="sm" className="border-primary/30 text-primary" disabled={savingIP === ip || removingIP === ip}>
                          {savingIP === ip ? (
                            <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                          ) : (
                            <FloppyDisk className="h-4 w-4 mr-2" />
                          )}
                          {savingIP === ip ? t('wlp.saving') : t('wlp.save_to_panel')}
                        </Button>
                        <Button onClick={() => handleRemovePluginIP(ip)} variant="ghost" size="sm" disabled={removingIP === ip || savingIP === ip}>
                          {removingIP === ip ? (
                            <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                          ) : (
                            <Trash2 className="h-4 w-4 mr-2" />
                          )}
                          {removingIP === ip ? t('wlp.removing') : t('wlp.remove')}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {/* SIEM whitelist IPs (editable) */}
                {whitelist.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-2 rounded-full bg-success" />
                        <code className="px-2.5 py-1 rounded-md bg-green-500/10 border border-green-500/20 text-green-700 dark:text-green-400 font-mono text-sm font-semibold tracking-wide">
                          {item.ip_address}
                        </code>
                      </div>
                    </TableCell>
                    <TableCell>{item.created_by === 'plugin-pairing' ? t('wlp.pairing_desc') : item.description}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="border-primary/30 text-primary bg-primary/10 gap-1">
                        <Monitor className="h-3 w-3" />
                        SIEM
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatDistanceToNow(new Date(item.created_at), { locale: dateLocale, addSuffix: true })}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button onClick={() => handleRemove(item.id, item.ip_address)} variant="ghost" size="sm" disabled={removingIP === item.ip_address}>
                        {removingIP === item.ip_address ? (
                          <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        ) : (
                          <Trash2 className="h-4 w-4 mr-2" />
                        )}
                        {removingIP === item.ip_address ? t('wlp.removing') : t('wlp.remove')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </>
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
