import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileText, Layout as LayoutTemplate, Play, Repeat, PaperPlaneTilt as Send, Plus, Download, Clock, CheckCircle, Envelope as Mail, Globe, ClockCounterClockwise, MagnifyingGlass as Search, Robot, Users, ArrowsClockwise, ArrowRight, CalendarBlank, WarningCircle, CircleDashed, Pause, PauseCircle } from "@phosphor-icons/react";
import { DemoFavicon } from '@/components/demo/demo-favicons';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { demoText } from '@/components/demo/demoText';

const AUTOMATIONS = [
  { name: 'Weekly report - All domains', frequency: 'Weekly', nextRun: 'Monday 09:00', template: 'Executive', recipients: 2, enabled: true },
  { name: 'Monthly report - Creative Agency', frequency: 'Monthly', nextRun: '1 Nov 08:00', template: 'Technical', recipients: 3, enabled: true },
  { name: 'Critical alerts - Daily', frequency: 'Daily', nextRun: 'Tomorrow 07:00', template: 'Alerts', recipients: 1, enabled: false },
];

const TEMPLATES = [
  { name: 'Executive report', sections: 5, lastModified: '2025-10-20', isDefault: true, branding: 'SIEM WordPress' },
  { name: 'Full technical report', sections: 8, lastModified: '2025-10-15', isDefault: false, branding: 'Custom' },
  { name: 'Alert summary', sections: 3, lastModified: '2025-10-25', isDefault: false, branding: 'SIEM WordPress' },
  { name: 'Compliance report', sections: 6, lastModified: '2025-09-30', isDefault: false, branding: 'Custom' },
];

const DELIVERIES = [
  { name: 'Weekly report', date: '2025-10-28 09:00', format: 'PDF', size: '2.4 MB', recipients: ['admin@agency.example', 'cto@agency.example'], status: 'sent' },
  { name: 'Monthly report - Oct', date: '2025-10-01 08:00', format: 'PDF', size: '5.1 MB', recipients: ['admin@agency.example'], status: 'sent' },
  { name: 'Critical alerts', date: '2025-10-27 07:00', format: 'PDF', size: '1.2 MB', recipients: ['security@agency.example'], status: 'failed' },
  { name: 'Weekly report', date: '2025-10-21 09:00', format: 'PDF', size: '2.1 MB', recipients: ['admin@agency.example', 'cto@agency.example'], status: 'sent' },
];

// Vista por dominio de Envíos, réplica de AutomatedDomainCards del panel
// real (último envío → próximo, estadísticas 30d y últimos envíos por web).
const BY_DOMAIN = [
  {
    domain: 'agency.example', autos: 2, autoName: 'Weekly report - All domains', recipients: 5, frequency: 'weekly',
    last: { day: '28 Oct', status: 'sent' }, next: { day: '4 Nov', inDays: 7 }, paused: false, stats: { total: 6, failed: 1 },
    recent: [
      { day: '28 Oct', name: 'Weekly report', status: 'sent' },
      { day: '27 Oct', name: 'Critical alerts', status: 'failed' },
      { day: '21 Oct', name: 'Weekly report', status: 'sent' },
    ],
  },
  {
    domain: 'shop.example', autos: 1, autoName: 'Weekly report - All domains', recipients: 2, frequency: 'weekly',
    last: { day: '28 Oct', status: 'sent' }, next: { day: '4 Nov', inDays: 7 }, paused: false, stats: { total: 4, failed: 0 },
    recent: [
      { day: '28 Oct', name: 'Weekly report', status: 'sent' },
      { day: '21 Oct', name: 'Weekly report', status: 'sent' },
    ],
  },
  {
    domain: 'company.example', autos: 1, autoName: 'Weekly report - All domains', recipients: 2, frequency: 'weekly',
    last: { day: '28 Oct', status: 'partial' }, next: { day: '4 Nov', inDays: 7 }, paused: false, stats: { total: 4, failed: 1 },
    recent: [
      { day: '28 Oct', name: 'Weekly report', status: 'partial' },
      { day: '21 Oct', name: 'Weekly report', status: 'sent' },
    ],
  },
  {
    domain: 'blog.example', autos: 1, autoName: 'Weekly report - All domains', recipients: 1, frequency: 'weekly',
    last: { day: '14 Oct', status: 'sent' }, next: null, paused: true, stats: { total: 2, failed: 0 },
    recent: [
      { day: '14 Oct', name: 'Weekly report', status: 'sent' },
    ],
  },
  {
    domain: 'promo.example', autos: 1, autoName: 'Weekly report - All domains', recipients: 1, frequency: 'weekly',
    last: null, next: { day: '4 Nov', inDays: 7 }, paused: false, stats: { total: 0, failed: 0 },
    recent: [],
  },
];

export default function DemoReports() {
  const { t, language } = useLanguage();
  const label = (text: string) => demoText(text, language);
  const [activeTab, setActiveTab] = useState('automations');
  const [deliveriesView, setDeliveriesView] = useState<'by-domain' | 'history'>('by-domain');

  const handleDemo = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), {
      description: t('demo.toast.disabled', { action })
    });
  };

  const flowStatusIcon = (status: string | null) => {
    if (status === 'sent') return <CheckCircle weight="fill" className="h-5 w-5 text-primary shrink-0" />;
    if (status === 'partial') return <WarningCircle weight="fill" className="h-5 w-5 text-warning shrink-0" />;
    return <CircleDashed className="h-5 w-5 text-muted-foreground/50 shrink-0" />;
  };

  const miniStatusDot = (status: string) => (
    <span
      className={`inline-block h-2 w-2 rounded-full shrink-0 ${
        status === 'sent' ? 'bg-primary' : status === 'partial' ? 'bg-warning' : 'bg-destructive'
      }`}
      aria-hidden
    />
  );

  return (
    <div className="space-y-8">
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="grid w-full grid-cols-4 h-11">
                <TabsTrigger value="automations" className="flex items-center gap-2 text-xs">
                  <Repeat className="h-3.5 w-3.5" />
                  {t('demo.reports.tab.automation')}
                </TabsTrigger>
                <TabsTrigger value="templates" className="flex items-center gap-2 text-xs">
                  <LayoutTemplate className="h-3.5 w-3.5" />
                  {t('demo.reports.tab.templates')}
                </TabsTrigger>
                <TabsTrigger value="generate" className="flex items-center gap-2 text-xs">
                  <Play className="h-3.5 w-3.5" />
                  {t('demo.reports.tab.generate')}
                </TabsTrigger>
                <TabsTrigger value="deliveries" className="flex items-center gap-2 text-xs">
                  <Send className="h-3.5 w-3.5" />
                  {t('demo.reports.tab.deliveries')}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="automations" className="mt-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold">{t('demo.reports.automations.title')}</h2>
                    <p className="text-sm text-muted-foreground">{t('demo.reports.automations.desc')}</p>
                  </div>
                  <Button onClick={() => handleDemo(t('demo.reports.automations.new'))}>
                    <Plus className="h-4 w-4 mr-2" />
                    {t('demo.reports.automations.new')}
                  </Button>
                </div>
                <div className="space-y-3">
                  {AUTOMATIONS.map((auto, i) => (
                    <Card key={i} className={!auto.enabled ? 'opacity-60' : ''}>
                      <CardContent className="p-4 flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <div className={`w-3 h-3 rounded-full ${auto.enabled ? 'bg-success' : 'bg-muted-foreground/30'}`} />
                          <div>
                            <p className="font-medium">{label(auto.name)}</p>
                            <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1">
                              <span className="flex items-center gap-1"><Repeat className="h-3 w-3" />{label(auto.frequency)}</span>
                              <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{label(auto.nextRun)}</span>
                              <span className="flex items-center gap-1"><Mail className="h-3 w-3" />{t('demo.reports.automations.recipients', { count: auto.recipients })}</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-xs">{label(auto.template)}</Badge>
                          <Button variant="ghost" size="sm" onClick={() => handleDemo(t('demo.reports.automations.edit'))}>{t('demo.reports.automations.edit')}</Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="templates" className="mt-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold">{t('demo.reports.templates.title')}</h2>
                    <p className="text-sm text-muted-foreground">{t('demo.reports.templates.desc')}</p>
                  </div>
                  <Button onClick={() => handleDemo(t('demo.reports.templates.new'))}>
                    <Plus className="h-4 w-4 mr-2" />
                    {t('demo.reports.templates.new')}
                  </Button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {TEMPLATES.map((tpl, i) => (
                    <Card key={i} className="hover:shadow-md transition-shadow cursor-pointer" onClick={() => handleDemo(t('demo.reports.automations.edit'))}>
                      <CardContent className="p-5">
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-semibold">{label(tpl.name)}</h3>
                              {tpl.isDefault && <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px]">{t('demo.reports.templates.default')}</Badge>}
                            </div>
                            <p className="text-xs text-muted-foreground mt-1">{t('demo.reports.templates.info', { sections: tpl.sections, branding: label(tpl.branding) })}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{t('demo.reports.templates.modified', { date: tpl.lastModified })}</p>
                          </div>
                          <FileText className="h-8 w-8 text-muted-foreground/30" />
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="generate" className="mt-6 space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>{t('demo.reports.generate.title')}</CardTitle>
                    <CardDescription>{t('demo.reports.generate.desc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <label className="text-sm font-medium">{t('demo.reports.generate.label.template')}</label>
                        <Badge variant="outline" className="block w-fit">{t('demo.reports.generate.template_default')}</Badge>
                      </div>
                      <div className="space-y-2">
                        <label className="text-sm font-medium">{t('demo.reports.generate.label.period')}</label>
                        <Badge variant="outline" className="block w-fit">{t('demo.reports.generate.period_default')}</Badge>
                      </div>
                      <div className="space-y-2">
                        <label className="text-sm font-medium">{t('demo.reports.generate.label.domains')}</label>
                        <Badge variant="outline" className="block w-fit">{t('demo.reports.generate.scope_default')}</Badge>
                      </div>
                      <div className="space-y-2">
                        <label className="text-sm font-medium">{t('demo.reports.generate.label.format')}</label>
                        <Badge variant="outline" className="block w-fit">PDF</Badge>
                      </div>
                    </div>
                    <Button onClick={() => handleDemo(t('demo.reports.generate.button'))} className="w-full">
                      <Download className="h-4 w-4 mr-2" />
                      {t('demo.reports.generate.button')}
                    </Button>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="deliveries" className="mt-6 space-y-4">
                {/* Réplica de DeliveriesSection del panel real: vista por
                    dominio (tarjetas) como entrada + historial de envíos */}
                <div className="grid grid-cols-2 w-full gap-2">
                  <Button
                    variant={deliveriesView === 'by-domain' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setDeliveriesView('by-domain')}
                    className="w-full"
                  >
                    <Globe className="h-4 w-4 mr-2" />
                    {t('rdl.subtab_by_domain')}
                  </Button>
                  <Button
                    variant={deliveriesView === 'history' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setDeliveriesView('history')}
                    className="w-full"
                  >
                    <ClockCounterClockwise className="h-4 w-4 mr-2" />
                    {t('rdl.subtab_history')}
                  </Button>
                </div>

                {deliveriesView === 'by-domain' && (
                  <div className="space-y-4">
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input placeholder={t('dac.search_placeholder')} className="pl-9 h-9" readOnly />
                      </div>
                      <Select value="all" onValueChange={() => handleDemo(t('dac.filter_status'))}>
                        <SelectTrigger className="w-[160px] h-9">
                          <SelectValue placeholder={t('dac.filter_status')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('dac.all')}</SelectItem>
                        </SelectContent>
                      </Select>
                      <Select value="all" onValueChange={() => handleDemo(t('dac.filter_frequency'))}>
                        <SelectTrigger className="w-[160px] h-9">
                          <SelectValue placeholder={t('dac.filter_frequency')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('dac.all')}</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-sm text-muted-foreground ml-auto">
                        {BY_DOMAIN.length} {t('dac.of')} {BY_DOMAIN.length} {t('dac.domains')}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {BY_DOMAIN.map((d) => (
                        <Card key={d.domain} className={`overflow-hidden transition-colors ${d.paused ? 'border-warning/40 bg-warning/[0.03]' : ''}`}>
                          <CardHeader className="pb-3">
                            <div className="flex items-center justify-between gap-2">
                              <CardTitle className="flex items-center gap-2 text-base min-w-0">
                                <DemoFavicon domain={d.domain} size={24} />
                                <span className="truncate" title={d.domain}>{d.domain}</span>
                              </CardTitle>
                              <div className="flex items-center gap-1 shrink-0">
                                {d.paused && (
                                  <Badge className="bg-warning/15 text-warning border-warning/30 hover:bg-warning/20 gap-1 text-[10px]">
                                    <Pause weight="fill" className="h-3 w-3" /> {t('dac.status_paused')}
                                  </Badge>
                                )}
                                {d.autos > 1 && (
                                  <Badge variant="outline" className="text-[10px]">
                                    {t('dac.multiple_autos').replace('{count}', String(d.autos))}
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </CardHeader>
                          <CardContent className={`space-y-3 pt-0 ${d.paused ? 'opacity-70' : ''}`}>
                            <div className="flex items-center gap-3 text-xs text-muted-foreground min-w-0">
                              <span className="flex items-center gap-1.5 min-w-0 flex-1">
                                <Robot className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate" title={label(d.autoName)}>
                                  {d.autos > 1 ? t('dac.multiple_autos').replace('{count}', String(d.autos)) : label(d.autoName)}
                                </span>
                              </span>
                              <span className="flex items-center gap-1 shrink-0">
                                <Users className="h-3.5 w-3.5" />
                                {d.recipients}
                              </span>
                              <span className="flex items-center gap-1 shrink-0">
                                <ArrowsClockwise className="h-3.5 w-3.5" />
                                {t(`dac.frequency.${d.frequency}`)}
                              </span>
                            </div>

                            <div className="flex items-stretch rounded-lg border border-border/60 bg-muted/30 overflow-hidden">
                              <div className="flex-1 min-w-0 p-2.5 flex items-center gap-2.5">
                                {flowStatusIcon(d.last?.status ?? null)}
                                <div className="min-w-0">
                                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('dac.last_send')}</p>
                                  {d.last ? (
                                    <p className="text-xs font-medium leading-snug">
                                      {label(d.last.day)}
                                      <span className="ml-1 font-normal text-muted-foreground">· {t(`dac.status.${d.last.status}`)}</span>
                                    </p>
                                  ) : (
                                    <p className="text-xs text-muted-foreground italic leading-snug">{t('dac.never_sent')}</p>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center px-0.5 text-muted-foreground/50" aria-hidden>
                                <ArrowRight className="h-4 w-4" weight="bold" />
                              </div>
                              <div className="flex-1 min-w-0 p-2.5 flex items-center gap-2.5">
                                {d.paused || !d.next ? (
                                  <>
                                    <PauseCircle weight="fill" className="h-5 w-5 text-warning shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('dac.flow_next')}</p>
                                      <p className="text-xs text-warning leading-snug">{t('dac.paused_no_next')}</p>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <CalendarBlank className="h-5 w-5 text-primary shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('dac.flow_next')}</p>
                                      <p className="text-xs font-medium leading-snug">
                                        {label(d.next.day)}
                                        <span className="ml-1 font-normal text-muted-foreground">
                                          · {t('demo.reports.bydomain.in_days', { days: d.next.inDays })}
                                        </span>
                                      </p>
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <Mail className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                {t('dac.stats_30d').replace('{total}', String(d.stats.total)).replace('{failed}', String(d.stats.failed))}
                                {d.stats.failed > 0 && <span className="ml-1 text-destructive font-medium">●</span>}
                              </span>
                            </div>

                            {d.recent.length > 0 && (
                              <div className="pt-2 border-t border-border/60">
                                <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">{t('dac.recent_sends')}</p>
                                <ul className="space-y-1.5">
                                  {d.recent.map((s, i) => (
                                    <li key={i} className="flex items-center gap-2 text-xs">
                                      {miniStatusDot(s.status)}
                                      <span className="text-muted-foreground shrink-0 tabular-nums">{label(s.day)}</span>
                                      <span className="truncate" title={label(s.name)}>{label(s.name)}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </div>
                )}

                {deliveriesView === 'history' && (
                <>
                <h2 className="text-lg font-semibold">{t('demo.reports.deliveries.title')}</h2>
                <Card>
                  <CardContent className="p-0">
                    <div className="rounded-md border-0 overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs">{t('demo.reports.deliveries.head_report')}</TableHead>
                            <TableHead className="text-xs">{t('demo.reports.deliveries.head_date')}</TableHead>
                            <TableHead className="text-xs">{t('demo.reports.deliveries.head_format')}</TableHead>
                            <TableHead className="text-xs">{t('demo.reports.deliveries.head_size')}</TableHead>
                            <TableHead className="text-xs">{t('demo.reports.deliveries.head_recipients')}</TableHead>
                            <TableHead className="text-xs">{t('demo.reports.deliveries.head_status')}</TableHead>
                            <TableHead className="text-xs">{t('demo.reports.deliveries.head_actions')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {DELIVERIES.map((del, i) => (
                            <TableRow key={i}>
                              <TableCell className="font-medium">{label(del.name)}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{del.date}</TableCell>
                              <TableCell><Badge variant="outline" className="text-xs">{del.format}</Badge></TableCell>
                              <TableCell className="text-sm text-muted-foreground">{del.size}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{del.recipients.length}</TableCell>
                              <TableCell>
                                {del.status === 'sent' ? (
                                  <Badge className="bg-success/10 text-success border-success/20 text-[10px]">
                                    <CheckCircle className="h-3 w-3 mr-1" />{t('demo.reports.deliveries.sent')}
                                  </Badge>
                                ) : (
                                  <Badge className="bg-destructive/10 text-destructive border-destructive/20 text-[10px]">{t('demo.reports.deliveries.error')}</Badge>
                                )}
                              </TableCell>
                              <TableCell>
                                <Button variant="ghost" size="sm" onClick={() => handleDemo(t('demo.action.report_download'))}>
                                  <Download className="h-3.5 w-3.5" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
                </>
                )}
              </TabsContent>
            </Tabs>
    </div>
  );
}
