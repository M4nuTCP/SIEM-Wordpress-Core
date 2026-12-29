import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Plus, Bell, Envelope as Mail, Trash as Trash2, Pencil, Globe, Users, Lightning as Zap, CaretDown as ChevronDown } from "@phosphor-icons/react";
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { useNotificationRules } from '@/hooks/useNotificationRules';
import { fetchSmtpAccountOptions } from '@/utils/smtpAccounts';
import { useSites } from '@/hooks/useSites';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useLanguage } from '@/contexts/LanguageContext';

const SEVERITIES: Record<string, { color: string }> = {
  critical: { color: 'bg-red-600' },
  high: { color: 'bg-orange-500' },
  medium: { color: 'bg-yellow-500' },
  low: { color: 'bg-blue-400' },
  info: { color: 'bg-sky-400' },
};

export function ConnectionsSection() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { rules, isLoading, deleteRule, toggleRule, orgId } = useNotificationRules();
  const { sites = [] } = useSites();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [openCards, setOpenCards] = useState<Record<string, boolean>>({});

  const toggleCard = (id: string) => setOpenCards(prev => ({ ...prev, [id]: !prev[id] }));

  const { data: smtpAccounts = [] } = useQuery({
    queryKey: ['smtp-accounts', orgId],
    queryFn: async () => {
      if (!orgId) return [];
      return await fetchSmtpAccountOptions();
    },
    enabled: !!orgId,
  });

  const getSmtpLabel = (id: string) => {
    const account = smtpAccounts.find((a) => a.id === id);
    return account?.label || account?.from_email || t('conn.smtp_deleted');
  };

  const getSmtpEmail = (id: string) => {
    const account = smtpAccounts.find((a) => a.id === id);
    return account?.from_email || '';
  };

  const getSiteDomains = (siteIds: string[]) => {
    if (!siteIds || siteIds.length === 0) return null;
    return siteIds.map(id => sites.find(s => s.id === id)?.domain).filter(Boolean) as string[];
  };

  const handleDelete = async () => {
    if (deleteId) {
      await deleteRule.mutateAsync(deleteId);
      setDeleteId(null);
    }
  };

  if (isLoading) {
    return <LoadingSpinner size="sm" />;
  }

  if (smtpAccounts.length === 0) {
    return (
      <div className="space-y-4">
        <Card className="border-dashed border-2 border-border/50">
          <CardContent className="py-12 text-center">
            <Mail className="h-10 w-10 mx-auto mb-3 text-muted-foreground/50" />
            <h3 className="text-base font-medium text-foreground mb-1">{t('conn.need_smtp_title')}</h3>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              {t('conn.need_smtp_desc')}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-foreground">{t('conn.rules_title')}</h3>
          <p className="text-sm text-muted-foreground mt-0.5">{"\n"}</p>
        </div>
        <Button onClick={() => navigate('/app/security-settings/notification/new')} size="sm" className="gap-1.5">
          <Plus className="h-4 w-4" />
          {t('conn.new_rule')}
        </Button>
      </div>

      {rules.length === 0 ? (
        <Card className="border-dashed border-2 border-border/50">
          <CardContent className="py-12 text-center">
            <Bell className="h-10 w-10 mx-auto mb-3 text-muted-foreground/50" />
            <h3 className="text-base font-medium text-foreground mb-1">{t('conn.no_rules_title')}</h3>
            <p className="text-sm text-muted-foreground">{t('conn.no_rules_desc')}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {rules.map((rule) => {
            const severities = rule.conditions?.severities || [];
            const siteIds = rule.conditions?.site_ids || [];
            const domains = getSiteDomains(siteIds);
            const recipients = rule.recipients || [];
            const smtpEmail = getSmtpEmail(rule.smtp_account_id);
            const isOpen = openCards[rule.id] ?? false;

            return (
              <Collapsible key={rule.id} open={isOpen} onOpenChange={() => toggleCard(rule.id)}>
                <Card className={`border-border/50 transition-all ${!rule.enabled ? 'opacity-50' : ''}`}>
                  <CardContent className="py-4 px-5">
                    {/* Header row */}
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                          <Zap className="h-4 w-4 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <span className="font-medium text-sm text-foreground truncate block">{rule.name}</span>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-[11px] text-muted-foreground">{t('conn.instant_alert')}</span>
                            {severities.length > 0 && (
                              <>
                                <span className="text-muted-foreground/30">·</span>
                                <span className="text-[11px] text-muted-foreground">
                                  {severities.length} {severities.length === 1 ? t('conn.severity_one') : t('conn.severity_many')}
                                </span>
                              </>
                            )}
                            {recipients.length > 0 && (
                              <>
                                <span className="text-muted-foreground/30">·</span>
                                <span className="text-[11px] text-muted-foreground">
                                  {recipients.length} {recipients.length === 1 ? t('conn.recipient_one') : t('conn.recipient_many')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <Switch
                          checked={rule.enabled}
                          onCheckedChange={(enabled) => toggleRule.mutate({ id: rule.id, enabled })}
                        />
                        <CollapsibleTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8">
                            <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
                          </Button>
                        </CollapsibleTrigger>
                        <Button variant="ghost" size="icon" className="h-8 w-8"
                          onClick={() => navigate(`/app/security-settings/notification/${rule.id}`)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => setDeleteId(rule.id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    {/* Collapsible details */}
                    <CollapsibleContent className="overflow-hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4 pt-4 border-t border-border/40">
                        {/* Severities */}
                        <div className="space-y-2">
                          <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">{t('conn.severities')}</span>
                          <div className="flex flex-wrap gap-1.5">
                            {severities.length === 0 ? (
                              <Badge variant="secondary" className="text-[11px] h-6 px-2 font-normal">{t('conn.all')}</Badge>
                            ) : (
                              severities.map((sev: string) => {
                                const sevObj = SEVERITIES[sev];
                                return (
                                  <Badge key={sev} variant="outline" className="text-[11px] h-6 gap-1.5 px-2 font-normal">
                                    <span className={`w-2 h-2 rounded-full ${sevObj?.color || 'bg-muted'}`} />
                                    {sevObj ? t(`notif_rule.sev_${sev}`) : sev}
                                  </Badge>
                                );
                              })
                            )}
                          </div>
                        </div>

                        {/* Domains */}
                        <div className="space-y-2">
                          <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                            <Globe className="h-3 w-3" /> {t('conn.domains')}
                          </span>
                          {!domains ? (
                            <Badge variant="secondary" className="text-[11px] h-6 px-2 font-normal">{t('conn.all_domains')}</Badge>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {domains.slice(0, 3).map((d) => (
                                <Badge key={d} variant="secondary" className="text-[11px] h-6 px-2 font-normal">
                                  {d}
                                </Badge>
                              ))}
                              {domains.length > 3 && (
                                <Badge variant="outline" className="text-[11px] h-6 px-2 font-normal">
                                  +{domains.length - 3} {t('conn.more')}
                                </Badge>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Delivery */}
                        <div className="space-y-2">
                          <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                            <Mail className="h-3 w-3" /> {t('conn.delivery')}
                          </span>
                          <div className="space-y-1.5 bg-muted/30 rounded-lg p-2.5">
                            <p className="text-xs font-medium text-foreground truncate">{getSmtpLabel(rule.smtp_account_id)}</p>
                            {smtpEmail && (
                              <p className="text-[11px] text-muted-foreground truncate">{smtpEmail}</p>
                            )}
                            <div className="flex items-center gap-1 pt-1 border-t border-border/30">
                              <Users className="h-3 w-3 text-muted-foreground" />
                              <p className="text-[11px] text-muted-foreground">
                                {recipients.length} {recipients.length === 1 ? t('conn.recipient_one') : t('conn.recipient_many')}
                              </p>
                            </div>
                            {recipients.length > 0 && recipients.length <= 3 && (
                              <div className="flex flex-wrap gap-1">
                                {recipients.map((r) => (
                                  <Badge key={r} variant="outline" className="text-[10px] h-5 px-1.5 font-normal font-mono">
                                    {r}
                                  </Badge>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </CollapsibleContent>
                  </CardContent>
                </Card>
              </Collapsible>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('conn.delete_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('conn.delete_desc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}