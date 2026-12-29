import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Cloud, Warning } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';
import { parseProxyList, supportsIpTrust } from '@/utils/cloudflareRanges';
import type { CloudflareDetection, IpTrustSetting, PluginIpResolution } from '@/types/mitigation';

const PROXY_ERROR_KEYS = {
  invalid: 'mc.ip_trust_proxy_invalid',
  too_broad: 'mc.ip_trust_proxy_too_broad',
  too_many: 'mc.ip_trust_proxies_too_many',
} as const;

interface IpTrustCardProps {
  mode: IpTrustSetting['cloudflare'];
  proxiesText: string;
  onModeChange: (mode: IpTrustSetting['cloudflare']) => void;
  onProxiesTextChange: (text: string) => void;
  pluginVersion?: string | null;
  detection: CloudflareDetection | null;
  resolution: PluginIpResolution | null;
}

const MODES: IpTrustSetting['cloudflare'][] = ['auto', 'on', 'off'];

export function IpTrustCard({ mode, proxiesText, onModeChange, onProxiesTextChange, pluginVersion, detection, resolution }: IpTrustCardProps) {
  const { t } = useLanguage();
  const supported = supportsIpTrust(pluginVersion);
  const parsed = parseProxyList(proxiesText);
  const proxyError = 'error' in parsed ? parsed : null;
  const behind = detection?.behind === true;

  let detectionLine = t('mc.ip_trust_detected_pending');
  if (detection) {
    const share = detection.share === null ? null : Math.round(detection.share * 100);
    detectionLine = [
      behind ? t('mc.ip_trust_detected_yes') : t('mc.ip_trust_detected_no'),
      share === null ? null : t('mc.ip_trust_detected_share').replace('{share}', String(share)).replace('{sample}', String(detection.sample)),
      detection.method === 'plugin' ? t('mc.ip_trust_method_plugin') : t('mc.ip_trust_method_heuristic'),
    ].filter(Boolean).join(' · ');
  }

  return (
    <Card className="p-6" aria-disabled={!supported}>
      <div className="space-y-6">
        <div className="flex items-start gap-3">
          <Cloud className="h-5 w-5 text-muted-foreground mt-0.5 shrink-0" />
          <div className="space-y-1">
            <h3 className="text-lg font-medium text-foreground">{t('mc.ip_trust_title')}</h3>
            <p className="text-sm text-muted-foreground">{t('mc.ip_trust_desc')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="inline-flex items-center gap-2 text-foreground">
            <span className={`h-2 w-2 rounded-full ${behind ? 'bg-primary' : 'bg-muted-foreground/40'}`} aria-hidden />
            {detectionLine}
          </span>
          {resolution && (
            <span className="text-muted-foreground">
              {t('mc.ip_trust_plugin_mode').replace('{mode}', t(`mc.ip_trust_mode_${resolution.mode}`))}
            </span>
          )}
        </div>

        {!supported && (
          <p className="text-sm text-muted-foreground">
            {t('mc.ip_trust_requires').replace('{version}', pluginVersion || t('mc.ip_trust_version_unknown'))}
          </p>
        )}

        {supported && mode === 'off' && behind && (
          <div className="flex items-start gap-2 p-3 bg-warning/10 border border-warning/20 rounded-md" role="alert">
            <Warning className="h-4 w-4 mt-0.5 shrink-0 text-warning-foreground" />
            <p className="text-sm text-warning-foreground">{t('mc.ip_trust_off_warning')}</p>
          </div>
        )}

        <fieldset disabled={!supported} className="grid grid-cols-1 md:grid-cols-2 gap-6 disabled:opacity-60">
          <div className="space-y-3">
            <Label>{t('mc.ip_trust_mode_label')}</Label>
            <RadioGroup value={mode} onValueChange={value => onModeChange(value as IpTrustSetting['cloudflare'])} disabled={!supported}>
              {MODES.map(option => (
                <div key={option} className="flex items-start gap-3">
                  <RadioGroupItem value={option} id={`ip-trust-${option}`} className="mt-0.5" />
                  <Label htmlFor={`ip-trust-${option}`} className="font-normal cursor-pointer space-y-0.5">
                    <span className="block text-sm text-foreground">{t(`mc.ip_trust_mode_${option}`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`mc.ip_trust_mode_${option}_desc`)}</span>
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ip-trust-proxies">{t('mc.ip_trust_proxies_label')}</Label>
            <Textarea
              id="ip-trust-proxies"
              value={proxiesText}
              onChange={event => onProxiesTextChange(event.target.value)}
              placeholder={'10.0.0.0/16\n2001:db8::/48'}
              rows={4}
              className="font-mono text-sm"
              aria-invalid={proxyError !== null}
              aria-describedby="ip-trust-proxies-help"
            />
            {proxyError ? (
              <p className="text-xs text-destructive">{t(PROXY_ERROR_KEYS[proxyError.error]).replace('{entry}', proxyError.entry ?? '')}</p>
            ) : (
              <p id="ip-trust-proxies-help" className="text-xs text-muted-foreground">{t('mc.ip_trust_proxies_help')}</p>
            )}
          </div>
        </fieldset>
      </div>
    </Card>
  );
}
