import { normalizeIPTarget } from '@/utils/ipTarget';
import { useState, useMemo, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useLocation } from 'react-router-dom';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MitigationService } from '@/services/MitigationService';
import { DURATION_OPTIONS } from '@/types/mitigation';
import { useSites } from '@/hooks/useSites';
import { useToast } from '@/hooks/use-toast';
import { CircleNotch as Loader2, MapPin } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';
import { targetOverlapsCloudflare } from '@/utils/cloudflareRanges';
import { CloudflareBadge, CloudflareConfirmDialog } from './CloudflareGuard';

const buildFormSchema = (t: (key: string) => string) => z.object({
  ipAddress: z.string().optional().default(''),
  applyToAll: z.boolean(),
  selectedSites: z.array(z.string()).min(1, t('mib.select_site_error')),
  duration: z.string().min(1, t('mib.select_duration_error')),
  reason: z.string().max(500).optional().default(''),
});

type FormValues = z.infer<ReturnType<typeof buildFormSchema>>;

interface ManualIPBlockDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
  prefilledIP?: string;
  prefilledIPs?: string[]; // Multiple IPs for group blocking
}

export function ManualIPBlockDialog({ open, onOpenChange, onSuccess, prefilledIP, prefilledIPs }: ManualIPBlockDialogProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedIPs, setSelectedIPs] = useState<Set<string>>(new Set());
  // Values waiting for the person to confirm blocking Cloudflare addresses.
  const [cloudflarePending, setCloudflarePending] = useState<{ values: FormValues; targets: string[] } | null>(null);
  const { sites } = useSites();
  const { toast } = useToast();
  const { t } = useLanguage();
  const location = useLocation();
  const formSchema = useMemo(() => buildFormSchema(t), [t]);

  const hasMultipleIPs = prefilledIPs && prefilledIPs.length > 1;

  // Extract current domain from URL path (/app/domain/:domainName)
  const currentDomainName = useMemo(() => {
    const pathParts = location.pathname.split('/');
    const domainIndex = pathParts.indexOf('domain');
    return domainIndex >= 0 && pathParts[domainIndex + 1] 
      ? decodeURIComponent(pathParts[domainIndex + 1])
      : null;
  }, [location.pathname]);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      ipAddress: prefilledIP || '',
      applyToAll: false,
      selectedSites: [],
      duration: '1h',
      reason: '',
    },
  });

  // Update IP when prefilledIP changes
  useEffect(() => {
    if (open) {
      if (hasMultipleIPs) {
        // For multiple IPs, select all by default
        setSelectedIPs(new Set(prefilledIPs));
        form.setValue('ipAddress', prefilledIPs[0]);
      } else if (prefilledIP) {
        form.setValue('ipAddress', prefilledIP);
        setSelectedIPs(new Set([prefilledIP]));
      }
    }
  }, [prefilledIP, prefilledIPs, open, form]);

  const activeSites = sites.filter(site => site.status === 'active');
  const applyToAll = form.watch('applyToAll');
  const selectedSites = form.watch('selectedSites');

  // Auto-select all sites when applyToAll is checked
  const handleApplyToAllChange = (checked: boolean) => {
    form.setValue('applyToAll', checked);
    if (checked) {
      form.setValue('selectedSites', activeSites.map(s => s.id));
    } else {
      form.setValue('selectedSites', []);
    }
  };

  // Handle individual site selection
  const handleSiteToggle = (siteId: string) => {
    const current = form.getValues('selectedSites');
    const updated = current.includes(siteId)
      ? current.filter(id => id !== siteId)
      : [...current, siteId];
    
    form.setValue('selectedSites', updated);
    
    // Uncheck "apply to all" if we manually deselect something
    if (updated.length < activeSites.length) {
      form.setValue('applyToAll', false);
    } else if (updated.length === activeSites.length) {
      form.setValue('applyToAll', true);
    }
  };

  const ipsToBlockFor = (values: FormValues) => hasMultipleIPs
    ? Array.from(selectedIPs)
    : [normalizeIPTarget(values.ipAddress)];

  const onSubmit = async (values: FormValues) => {
    // Validate single IP mode
    if (!hasMultipleIPs) {
      if (!values.ipAddress || !normalizeIPTarget(values.ipAddress)) {
        toast({ title: t('mib.invalid_target'), description: t('mib.target_help'), variant: 'destructive' });
        return;
      }
    }
    const cloudflareTargets = ipsToBlockFor(values).filter(ip => targetOverlapsCloudflare(ip));
    if (cloudflareTargets.length > 0) {
      setCloudflarePending({ values, targets: cloudflareTargets });
      return;
    }
    await performBlock(values, false);
  };

  const performBlock = async (values: FormValues, confirmCloudflare: boolean) => {
    setIsSubmitting(true);
    try {
      // Determine which IPs to block
      const ipsToBlock = ipsToBlockFor(values);

      let totalSuccess = 0;
      let totalFailed = 0;
      const allErrors: string[] = [];

      for (const ip of ipsToBlock) {
        const result = await MitigationService.blockIPManually(
          ip,
          values.selectedSites,
          values.duration,
          values.reason,
          { confirmCloudflare }
        );
        totalSuccess += result.success;
        totalFailed += result.failed;
        allErrors.push(...result.errors);
      }

      if (totalSuccess > 0) {
        const ipCount = ipsToBlock.length;
        const siteCount = values.selectedSites.length;
        const summaryTemplate = t('mib.blocked_summary');
        const summary = summaryTemplate.includes('{ipCount}') || summaryTemplate.includes('{siteCount}')
          ? summaryTemplate
              .replace('{ipCount}', String(ipCount))
              .replace('{siteCount}', String(siteCount))
          : `${ipCount} / ${siteCount}`;
        toast({
          title: t('mib.blocked_ok'),
          description: `${summary}${totalFailed > 0 ? `. ${totalFailed} ${t('mib.failures_short')}` : ''}`,
        });

        form.reset();
        setSelectedIPs(new Set());
        onOpenChange(false);
        onSuccess();
      } else {
        throw new Error(t('mib.block_error'));
      }
    } catch (error) {
      console.error('Error blocking IP:', error);
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('mib.block_error_fallback'),
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
    <CloudflareConfirmDialog
      open={cloudflarePending !== null}
      targets={cloudflarePending?.targets ?? []}
      onCancel={() => setCloudflarePending(null)}
      onConfirm={() => {
        const pending = cloudflarePending;
        setCloudflarePending(null);
        if (pending) void performBlock(pending.values, true);
      }}
    />
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>{t('mib.title')}</DialogTitle>
          <DialogDescription>
            {t('mib.desc')}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            {/* Multi-IP selection for groups */}
            {hasMultipleIPs ? (
              <div className="space-y-2">
                <FormLabel>{t('mib.group_ips')}</FormLabel>
                <div className="border rounded-lg p-3 space-y-2 max-h-48 overflow-y-auto">
                  <div className="flex items-center space-x-2 pb-2 border-b">
                    <Checkbox
                      id="select-all-ips"
                      checked={selectedIPs.size === prefilledIPs!.length}
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setSelectedIPs(new Set(prefilledIPs));
                        } else {
                          setSelectedIPs(new Set());
                        }
                      }}
                      disabled={isSubmitting}
                    />
                    <label htmlFor="select-all-ips" className="text-sm font-medium cursor-pointer">
                      {t('mib.all_ips', { total: prefilledIPs!.length })}
                    </label>
                  </div>
                  {prefilledIPs!.map((ip) => (
                    <div key={ip} className="flex items-center space-x-2">
                      <Checkbox
                        id={`ip-${ip}`}
                        checked={selectedIPs.has(ip)}
                        onCheckedChange={(checked) => {
                          const next = new Set(selectedIPs);
                          if (checked) {
                            next.add(ip);
                          } else {
                            next.delete(ip);
                          }
                          setSelectedIPs(next);
                        }}
                        disabled={isSubmitting}
                      />
                      <label htmlFor={`ip-${ip}`} className="text-sm font-mono cursor-pointer">
                        {ip}
                      </label>
                      <CloudflareBadge ip={ip} />
                    </div>
                  ))}
                </div>
                {selectedIPs.size > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t('bip.selected', { total: selectedIPs.size })}
                  </p>
                )}
              </div>
            ) : (
              <FormField
                control={form.control}
                name="ipAddress"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('mib.ip_address')}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="192.0.2.0/24 · 2001:db8::/32"
                        {...field}
                        disabled={isSubmitting}
                      />
                    </FormControl>
                    <p className="text-sm text-muted-foreground">{t('mib.target_help')}</p>
                    <CloudflareBadge ip={field.value} />
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="selectedSites"
              render={() => (
                <FormItem>
                  <FormLabel>{t('mib.sites')}</FormLabel>
                  <div className="space-y-3">
                    {/* Apply to all checkbox */}
                    <div className="flex items-center space-x-2 p-3 border rounded-lg bg-muted/50">
                      <Checkbox
                        id="apply-to-all"
                        checked={applyToAll}
                        onCheckedChange={handleApplyToAllChange}
                        disabled={isSubmitting || activeSites.length === 0}
                      />
                      <label
                        htmlFor="apply-to-all"
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                      >
                        {t('mib.apply_all', { total: activeSites.length })}
                      </label>
                    </div>

                    {/* Individual sites */}
                    <ScrollArea className="h-[200px] border rounded-lg p-3">
                      {activeSites.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-8">
                          {t('mib.no_sites')}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {activeSites.map((site) => {
                            const isCurrentSite = site.name === currentDomainName;
                            return (
                              <div
                                key={site.id}
                                className="flex items-center space-x-2 p-2 hover:bg-muted rounded-md transition-colors"
                              >
                                <Checkbox
                                  id={`site-${site.id}`}
                                  checked={selectedSites.includes(site.id)}
                                  onCheckedChange={() => handleSiteToggle(site.id)}
                                  disabled={isSubmitting}
                                />
                                <label
                                  htmlFor={`site-${site.id}`}
                                  className="flex-1 text-sm cursor-pointer flex items-center gap-2"
                                >
                                  {site.name}
                                  <span className="text-xs text-muted-foreground">
                                    ({site.domain})
                                  </span>
                                  {isCurrentSite && (
                                    <Badge variant="outline" className="ml-auto gap-1">
                                      <MapPin className="h-3 w-3" />
                                      {t('mib.current')}
                                    </Badge>
                                  )}
                                </label>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </ScrollArea>

                    {selectedSites.length > 0 && (
                      <p className="text-sm text-muted-foreground">
                        {t('mib.sites_selected', { total: selectedSites.length })}
                      </p>
                    )}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="duration"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('mib.duration')}</FormLabel>
                  <Select
                    onValueChange={field.onChange}
                    defaultValue={field.value}
                    disabled={isSubmitting}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder={t('mib.duration_placeholder')} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {DURATION_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="reason"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('bim.reason_col')}</FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder={t('mib.reason_placeholder')}
                      className="resize-none min-h-[80px]"
                      {...field}
                      disabled={isSubmitting}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isSubmitting}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="default" disabled={isSubmitting || activeSites.length === 0 || (hasMultipleIPs && selectedIPs.size === 0)}>
                {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {hasMultipleIPs 
                  ? t('mib.block_n', { total: selectedIPs.size })
                  : t('bip.block_ip')}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
    </>
  );
}
