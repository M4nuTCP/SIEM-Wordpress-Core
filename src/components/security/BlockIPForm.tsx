import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { BruteForceService } from '@/services/BruteForceService';
import { Prohibit as Ban, CircleNotch as Loader2 } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';
import { targetOverlapsCloudflare } from '@/utils/cloudflareRanges';
import { CloudflareBadge, CloudflareConfirmDialog } from '@/components/mitigation/CloudflareGuard';

interface Site {
  id: string;
  domain: string;
}

interface BlockIPFormProps {
  sites: Site[] | undefined;
  onBlocked: () => void;
}

const IP_REGEX = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;

export function BlockIPForm({ sites, onBlocked }: BlockIPFormProps) {
  const { t, language } = useLanguage();
  const { toast } = useToast();
  const [ip, setIp] = useState('');
  const [selectedSites, setSelectedSites] = useState<string[]>([]);
  const [allSelected, setAllSelected] = useState(false);
  const [duration, setDuration] = useState('24h');
  const [customMinutes, setCustomMinutes] = useState('');
  const [reason, setReason] = useState('');
  const [blocking, setBlocking] = useState(false);
  const [cloudflarePending, setCloudflarePending] = useState<string | null>(null);

  const DURATION_OPTIONS = [
    { value: '15min', label: t('bip.15min') },
    { value: '30min', label: t('bip.30min') },
    { value: '1h', label: t('bip.1h') },
    { value: '6h', label: t('bip.6h') },
    { value: '24h', label: t('bip.24h') },
    { value: '1week', label: t('bip.1week') },
    { value: '1month', label: t('bip.1month') },
    { value: 'permanent', label: t('bip.permanent_label') },
    { value: 'custom', label: t('bip.custom') },
  ];

  const handleToggleAll = (checked: boolean) => {
    setAllSelected(checked);
    setSelectedSites(checked && sites ? sites.map(s => s.id) : []);
  };

  const handleToggleSite = (siteId: string, checked: boolean) => {
    const next = checked
      ? [...selectedSites, siteId]
      : selectedSites.filter(id => id !== siteId);
    setSelectedSites(next);
    setAllSelected(sites ? next.length === sites.length : false);
  };

  const getCustomLabel = () => {
    const mins = parseInt(customMinutes);
    if (!mins || mins <= 0) return '';
    if (mins < 60) return `${mins} min`;
    if (mins < 1440) return `${(mins / 60).toFixed(1).replace('.0', '')} ${t('bip.hours')}`;
    return `${(mins / 1440).toFixed(1).replace('.0', '')} ${t('bip.days')}`;
  };

  const handleBlock = async () => {
    if (!IP_REGEX.test(ip)) {
      toast({ title: t('bip.invalid_ip'), description: t('bip.enter_valid_ipv4'), variant: 'destructive' });
      return;
    }
    if (selectedSites.length === 0) {
      toast({ title: t('bip.no_domains'), description: t('bip.select_domain'), variant: 'destructive' });
      return;
    }
    let finalDuration = duration;
    if (duration === 'custom') {
      const mins = parseInt(customMinutes);
      if (!mins || mins < 1 || mins > 525600) {
        toast({ title: t('bip.invalid_duration'), description: t('bip.duration_range'), variant: 'destructive' });
        return;
      }
      finalDuration = `custom:${mins}`;
    }
    if (targetOverlapsCloudflare(ip)) {
      setCloudflarePending(finalDuration);
      return;
    }
    await performBlock(finalDuration, false);
  };

  const performBlock = async (finalDuration: string, confirmCloudflare: boolean) => {
    setBlocking(true);
    try {
      await Promise.all(
        selectedSites.map(siteId =>
          BruteForceService.blockIP(ip, siteId, finalDuration, reason || t('bip.manual_block'), { confirmCloudflare })
        )
      );
      toast({
        title: t('bip.ip_blocked'),
        description: `${ip} ${t('bip.blocked_in_domains')} ${selectedSites.length} ${selectedSites.length > 1 ? t('bip.domains_s') : t('bip.domain_s')}`,
      });
      setIp('');
      setSelectedSites([]);
      setAllSelected(false);
      setReason('');
      setDuration('24h');
      setCustomMinutes('');
      onBlocked();
    } catch (error: any) {
      toast({ title: t('common.error'), description: error.message || t('bip.block_error'), variant: 'destructive' });
    } finally {
      setBlocking(false);
    }
  };

  return (
    <div className="space-y-4">
      <CloudflareConfirmDialog
        open={cloudflarePending !== null}
        targets={[ip]}
        onCancel={() => setCloudflarePending(null)}
        onConfirm={() => { const finalDuration = cloudflarePending; setCloudflarePending(null); if (finalDuration) void performBlock(finalDuration, true); }}
      />
      <div className="space-y-2">
        <Label>{t('bip.ip_address_label')}</Label>
        <Input
          placeholder={t('bip.ip_placeholder')}
          value={ip}
          onChange={(e) => setIp(e.target.value.trim())}
        />
        <CloudflareBadge ip={ip} />
      </div>

      <div className="space-y-2">
        <Label>{t('bip.domains_label')}</Label>
        <div className="border rounded-lg p-3 space-y-2 max-h-48 overflow-y-auto">
          <div className="flex items-center gap-2 pb-2 border-b">
            <Checkbox
              id="all-domains"
              checked={allSelected}
              onCheckedChange={(checked) => handleToggleAll(!!checked)}
            />
            <label htmlFor="all-domains" className="text-sm font-medium cursor-pointer">
              {t('bip.all_domains')}
            </label>
          </div>
          {sites?.map(site => (
            <div key={site.id} className="flex items-center gap-2">
              <Checkbox
                id={`site-${site.id}`}
                checked={selectedSites.includes(site.id)}
                onCheckedChange={(checked) => handleToggleSite(site.id, !!checked)}
              />
              <label htmlFor={`site-${site.id}`} className="text-sm cursor-pointer">
                {site.domain}
              </label>
            </div>
          ))}
          {(!sites || sites.length === 0) && (
            <p className="text-sm text-muted-foreground">{t('bip.no_registered_domains')}</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>{t('bip.duration')}</Label>
          <Select value={duration} onValueChange={setDuration}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DURATION_OPTIONS.map(opt => (
                <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {duration === 'custom' && (
            <div className="flex items-center gap-2">
              <Input
                type="number"
                placeholder={t('bip.minutes_label')}
                min={1}
                max={525600}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                className="w-32"
              />
              {getCustomLabel() && (
                <span className="text-xs text-muted-foreground">= {getCustomLabel()}</span>
              )}
            </div>
          )}
        </div>
        <div className="space-y-2">
          <Label>{t('bip.reason_optional')}</Label>
          <Textarea
            placeholder={t('bip.block_reason_placeholder')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
          />
        </div>
      </div>

      <Button
        onClick={handleBlock}
        disabled={blocking || !ip || selectedSites.length === 0}
        className="w-full"
        variant="destructive"
      >
        {blocking ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Ban className="h-4 w-4 mr-2" />}
        {blocking ? t('bip.blocking') : t('bip.block_ip')}
      </Button>
    </div>
  );
}