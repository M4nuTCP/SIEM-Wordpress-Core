import { useState, useEffect, useRef } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Shield, List, Warning as AlertTriangle, ClockCounterClockwise as History, FloppyDisk as Save, CircleNotch as Loader2, PaperPlaneTilt as Send } from "@phosphor-icons/react";
import { Separator } from '@/components/ui/separator';
import { MitigationRulesList } from './MitigationRulesList';
import { BlockedIPsPanel } from './BlockedIPsPanel';
import { WhitelistPanel } from './WhitelistPanel';
import { MitigationHistoryPanel } from './MitigationHistoryPanel';
import { RuleTemplatesSelector } from './RuleTemplatesSelector';
import { MitigationService } from '@/services/MitigationService';
import { MitigationConfig, ALERT_TYPE_INFO } from '@/types/mitigation';
import { useToast } from '@/hooks/use-toast';
import { useLanguage } from '@/contexts/LanguageContext';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { formatDistanceToNow } from 'date-fns';
import { es, enUS } from 'date-fns/locale';
import { IpTrustCard } from './IpTrustCard';
import { parseProxyList, supportsIpTrust } from '@/utils/cloudflareRanges';
import type { IpTrustSetting, IpTrustState, LastRulesPush } from '@/types/mitigation';

interface MitigationConfigurationProps {
  siteId?: string;
  pluginVersion?: string | null;
}

const ipTrustSnapshot = (mode: IpTrustSetting['cloudflare'], proxiesText: string) => {
  const parsed = parseProxyList(proxiesText);
  return JSON.stringify({ mode, proxies: 'proxies' in parsed ? parsed.proxies : proxiesText });
};

function LastPushLine({ lastPush }: { lastPush: LastRulesPush | null }) {
  const { t, language } = useLanguage();
  if (!lastPush?.pushed_at || !Number.isFinite(Date.parse(lastPush.pushed_at))) return null;
  const time = formatDistanceToNow(new Date(lastPush.pushed_at), { addSuffix: true, locale: language === 'es' ? es : enUS });
  const parts = [t(lastPush.success ? 'mc.last_push_ok' : 'mc.last_push_failed').replace('{time}', time)];
  if (lastPush.plugin_version) parts.push(t('mc.last_push_plugin').replace('{version}', lastPush.plugin_version));
  if (lastPush.success && lastPush.ip_trust_status === 'applied') parts.push(t('mc.last_push_ip_trust_applied'));
  else if (lastPush.success && lastPush.ip_trust_status === 'unchanged') parts.push(t('mc.last_push_ip_trust_unchanged'));
  else if (lastPush.ip_trust_status) parts.push(t('mc.last_push_ip_trust_issue').replace('{status}', lastPush.ip_trust_status));
  return (
    <span className={`text-xs ${lastPush.success ? 'text-muted-foreground' : 'text-destructive'}`} title={new Date(lastPush.pushed_at).toLocaleString(language)}>
      {parts.join(' · ')}
    </span>
  );
}

export function MitigationConfiguration({ siteId, pluginVersion }: MitigationConfigurationProps) {
  const [activeTab, setActiveTab] = useState('blocked');
  const [configs, setConfigs] = useState<MitigationConfig[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const savedConfigsRef = useRef<string>('');
  const [ipTrustState, setIpTrustState] = useState<IpTrustState | null>(null);
  const [ipMode, setIpMode] = useState<IpTrustSetting['cloudflare']>('auto');
  const [proxiesText, setProxiesText] = useState('');
  const [savedIpTrust, setSavedIpTrust] = useState(() => ipTrustSnapshot('auto', ''));
  const [lastPush, setLastPush] = useState<LastRulesPush | null>(null);
  const { toast } = useToast();
  const { t } = useLanguage();

  useEffect(() => {
    const loadConfigs = async () => {
      if (!siteId) return;
      try {
        setLoading(true);
        const siteConfig = await MitigationService.getMitigationConfigForSite(siteId);
        if (siteConfig.mitigationRules.length > 0) {
          const validConfigs = siteConfig.mitigationRules.filter((config) =>
            Object.prototype.hasOwnProperty.call(ALERT_TYPE_INFO, config.alertType)
          );
          if (validConfigs.length !== siteConfig.mitigationRules.length) {
            await MitigationService.initializeSiteConfiguration(siteId);
            const newConfig = await MitigationService.getMitigationConfigForSite(siteId);
            setConfigs(newConfig.mitigationRules);
            savedConfigsRef.current = JSON.stringify(newConfig.mitigationRules);
          } else {
            setConfigs(validConfigs);
            savedConfigsRef.current = JSON.stringify(validConfigs);
          }
        } else {
          await MitigationService.initializeSiteConfiguration(siteId);
          const newConfig = await MitigationService.getMitigationConfigForSite(siteId);
          setConfigs(newConfig.mitigationRules);
          savedConfigsRef.current = JSON.stringify(newConfig.mitigationRules);
        }
      } catch (error) {
        console.error('[MitigationConfiguration] Error loading configs:', error);
        toast({ title: t('common.error'), description: t('mc.load_error'), variant: "destructive" });
        const defaultConfigs = MitigationService.getDefaultConfigs();
        setConfigs(defaultConfigs);
      } finally {
        setLoading(false);
      }
    };
    loadConfigs();
  }, [siteId, toast]);

  // Best-effort: the rules editor works even if this read fails.
  useEffect(() => {
    if (!siteId) return;
    let cancelled = false;
    MitigationService.getIpTrustState(siteId).then(state => {
      if (cancelled) return;
      const setting = state.setting ?? { cloudflare: 'auto' as const, proxies: [] };
      const text = setting.proxies.join('\n');
      setIpTrustState(state);
      setIpMode(setting.cloudflare);
      setProxiesText(text);
      setSavedIpTrust(ipTrustSnapshot(setting.cloudflare, text));
      setLastPush(state.lastPush);
    }).catch(error => console.error('[MitigationConfiguration] Error loading ip_trust:', error));
    return () => { cancelled = true; };
  }, [siteId]);

  const ipTrustSupported = supportsIpTrust(pluginVersion);
  const ipTrustDirty = ipTrustSupported && ipTrustSnapshot(ipMode, proxiesText) !== savedIpTrust;
  const anyUnsaved = hasUnsavedChanges || ipTrustDirty;

  // Writes explicit values only when the person changed them, so an untouched
  // setting keeps its revision and the plugin answers "unchanged".
  const saveIpTrustIfDirty = async (): Promise<boolean> => {
    if (!siteId || !ipTrustDirty) return true;
    const parsed = parseProxyList(proxiesText);
    if (!('proxies' in parsed)) {
      toast({ title: t('common.error'), description: t('mc.ip_trust_invalid_toast'), variant: "destructive" });
      return false;
    }
    await MitigationService.saveIpTrustForSite(siteId, { cloudflare: ipMode, proxies: parsed.proxies });
    const text = parsed.proxies.join('\n');
    setProxiesText(text);
    setSavedIpTrust(ipTrustSnapshot(ipMode, text));
    return true;
  };

  const discardChanges = () => {
    if (hasUnsavedChanges) setConfigs(JSON.parse(savedConfigsRef.current));
    setHasUnsavedChanges(false);
    const saved = JSON.parse(savedIpTrust) as { mode: IpTrustSetting['cloudflare']; proxies: string[] | string };
    setIpMode(saved.mode);
    setProxiesText(Array.isArray(saved.proxies) ? saved.proxies.join('\n') : saved.proxies);
  };

  const handleConfigsChange = (newConfigs: MitigationConfig[]) => {
    setConfigs(newConfigs);
    setHasUnsavedChanges(JSON.stringify(newConfigs) !== savedConfigsRef.current);
  };

  const handleSaveRules = async () => {
    if (!siteId) return;
    setSaving(true);
    try {
      if (!(await saveIpTrustIfDirty())) return;
      if (hasUnsavedChanges) {
        await MitigationService.saveMitigationConfigForSite(siteId, configs);
        savedConfigsRef.current = JSON.stringify(configs);
        setHasUnsavedChanges(false);
      }
      toast({ title: t('mc.saved_ok'), description: t('mc.saved_desc') });
    } catch (error) {
      toast({ title: t('common.error'), description: t('mc.save_error'), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handlePushRulesToPlugin = async () => {
    if (!siteId) return;
    setPushing(true);
    try {
      if (!(await saveIpTrustIfDirty())) return;
      if (hasUnsavedChanges) {
        await MitigationService.saveMitigationConfigForSite(siteId, configs);
        savedConfigsRef.current = JSON.stringify(configs);
        setHasUnsavedChanges(false);
      }
      const result = await MitigationService.pushToPlugin(siteId, 'push_rules');
      if (result.last_rules_push) setLastPush(result.last_rules_push);
      toast({ title: t('mc.pushed_ok'), description: t('mc.pushed_desc') });
    } catch (error: any) {
      toast({ title: t('mc.push_error'), description: error.message || t('mc.push_error_desc'), variant: "destructive" });
      // The failure receipt is written server-side; show it.
      MitigationService.getIpTrustState(siteId).then(state => setLastPush(state.lastPush)).catch(() => undefined);
    } finally {
      setPushing(false);
    }
  };

  const refresh = () => setRefreshKey((prev) => prev + 1);

  if (loading) {
    return <LoadingSpinner message={t('mc.loading')} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
          {t('mc.title')}
        </h2>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="blocked" className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" />
            {t('mc.blocked_ips_tab')}
          </TabsTrigger>
          <TabsTrigger value="whitelist" className="flex items-center gap-2">
            <List className="h-4 w-4" />
            {t('mc.whitelist_tab')}
          </TabsTrigger>
          <TabsTrigger value="rules" className="flex items-center gap-2">
            <Shield className="h-4 w-4" />
            {t('mc.rules_tab')}
          </TabsTrigger>
          <TabsTrigger value="history" className="flex items-center gap-2">
            <History className="h-4 w-4" />
            {t('mc.history_tab')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="rules" className="space-y-6 mt-6">
          {siteId && (
            <div className="flex flex-wrap items-center justify-end gap-3">
              <span className="mr-auto"><LastPushLine lastPush={lastPush} /></span>
              {anyUnsaved && <span className="text-sm text-amber-600 dark:text-amber-400">{t('mc.unsaved')}</span>}
              {anyUnsaved && (
                <Button onClick={discardChanges} variant="ghost" size="sm">
                  {t('mc.discard')}
                </Button>
              )}
              <Button onClick={handleSaveRules} disabled={saving || !anyUnsaved} variant="outline" size="sm">
                {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                {t('mc.save')}
              </Button>
              <Button onClick={handlePushRulesToPlugin} disabled={pushing} size="sm">
                {pushing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
                {t('mc.save_push')}
              </Button>
            </div>
          )}
          {siteId && (
            <IpTrustCard
              mode={ipMode}
              proxiesText={proxiesText}
              onModeChange={setIpMode}
              onProxiesTextChange={setProxiesText}
              pluginVersion={pluginVersion}
              detection={ipTrustState?.detection ?? null}
              resolution={ipTrustState?.resolution ?? null}
            />
          )}
          <RuleTemplatesSelector onApplyTemplate={handleConfigsChange} />
          <Separator />
          <MitigationRulesList configs={configs} onConfigsChange={handleConfigsChange} />
        </TabsContent>

        <TabsContent value="blocked" className="space-y-6 mt-6">
          <BlockedIPsPanel key={refreshKey} onRefresh={refresh} siteId={siteId} />
        </TabsContent>

        <TabsContent value="whitelist" className="space-y-6 mt-6">
          <WhitelistPanel siteId={siteId} />
        </TabsContent>

        <TabsContent value="history" className="space-y-6 mt-6">
          <MitigationHistoryPanel siteId={siteId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
