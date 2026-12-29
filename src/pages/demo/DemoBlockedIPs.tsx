import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ShieldWarning as ShieldAlert, Shield, Crosshair as Radar, Plus, MagnifyingGlass as Search, Prohibit as Ban, Warning as AlertTriangle } from "@phosphor-icons/react";
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { demoText } from '@/components/demo/demoText';

const BLOCKED_IPS_BASE = [
  { ip: '203.0.113.34', domain: 'agency.example', blockedAt: '2025-10-28T14:23:00Z', duration: '24h', expiresIn: '18h 32m', source: 'auto', reasonKey: 0 },
  { ip: '198.51.100.156', domain: 'shop.example', blockedAt: '2025-10-28T12:05:00Z', duration: '48h', expiresIn: '42h 15m', source: 'auto', reasonKey: 1 },
  { ip: '198.51.100.23', domain: 'agency.example', blockedAt: '2025-10-28T10:30:00Z', duration: 'Permanent', expiresIn: 'Permanent', source: 'auto', reasonKey: 2 },
  { ip: '203.0.113.42', domain: 'blog.example', blockedAt: '2025-10-27T09:15:00Z', duration: '72h', expiresIn: '28h 10m', source: 'manual', reasonKey: 3 },
  { ip: '192.0.2.100', domain: 'company.example', blockedAt: '2025-10-28T08:45:00Z', duration: '24h', expiresIn: '14h 50m', source: 'auto', reasonKey: 4 },
  { ip: '198.51.100.77', domain: 'shop.example', blockedAt: '2025-10-26T16:20:00Z', duration: '48h', expiresIn: 'Expired', source: 'auto', reasonKey: 5 },
];

const WHITELIST_IPS = [
  { ip: '192.0.2.22', label: 'Main office', addedBy: 'admin@agency.example', addedAt: '2025-09-15', domains: 'All' },
  { ip: '192.0.2.89', label: 'Corporate VPN', addedBy: 'admin@agency.example', addedAt: '2025-09-20', domains: 'All' },
  { ip: '192.0.2.101', label: 'Staging server', addedBy: 'devops@agency.example', addedAt: '2025-10-01', domains: 'agency.example' },
  { ip: '192.0.2.12', label: 'CTO home', addedBy: 'admin@agency.example', addedAt: '2025-10-10', domains: 'All' },
];

const IP_REPUTATION = [
  { ip: '203.0.113.34', totalAlerts: 47, domains: 3, firstSeen: '2025-08-12', lastSeen: '2025-10-28', critical: 12, high: 18, medium: 10, low: 7, types: ['auth.bruteforce', 'scanner.detected'] },
  { ip: '198.51.100.156', totalAlerts: 23, domains: 2, firstSeen: '2025-09-01', lastSeen: '2025-10-28', critical: 5, high: 10, medium: 6, low: 2, types: ['scanner.detected', 'file.suspicious_upload'] },
  { ip: '198.51.100.23', totalAlerts: 31, domains: 1, firstSeen: '2025-07-20', lastSeen: '2025-10-28', critical: 15, high: 12, medium: 3, low: 1, types: ['sqli.attempt', 'xss.attempt'] },
  { ip: '203.0.113.42', totalAlerts: 8, domains: 1, firstSeen: '2025-10-15', lastSeen: '2025-10-27', critical: 1, high: 3, medium: 3, low: 1, types: ['auth.bruteforce'] },
  { ip: '192.0.2.100', totalAlerts: 14, domains: 2, firstSeen: '2025-10-01', lastSeen: '2025-10-28', critical: 3, high: 5, medium: 4, low: 2, types: ['auth.bruteforce', 'auth.password_reset_spike'] },
];

export default function DemoBlockedIPs() {
  const { t, language } = useLanguage();
  const label = (text: string) => demoText(text, language);

  const handleDemo = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), {
      description: t('demo.toast.disabled', { action })
    });
  };

  const BLOCKED_IPS = BLOCKED_IPS_BASE.map(b => ({ ...b, reason: t(`demo.blocked.reason.${b.reasonKey}`) }));

  return (
    <div className="space-y-8">
            <Tabs defaultValue="blocked" className="space-y-4">
              <h1 className="sr-only">{t('demo.blocked.title')}</h1>
              <TabsList className="!mt-0 w-full grid grid-cols-3">
                <TabsTrigger value="blocked" className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4" />
                  {t('demo.blocked.tab.blocked')}
                </TabsTrigger>
                <TabsTrigger value="whitelist" className="flex items-center gap-2">
                  <Shield className="h-4 w-4" />
                  {t('demo.blocked.tab.whitelist')}
                </TabsTrigger>
                <TabsTrigger value="reputation" className="flex items-center gap-2">
                  <Radar className="h-4 w-4" />
                  {t('demo.blocked.tab.reputation')}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="blocked" className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input placeholder={t('demo.blocked.search')} className="pl-9" readOnly />
                  </div>
                  <Button onClick={() => handleDemo(t('demo.blocked.block'))}>
                    <Plus className="h-4 w-4 mr-2" />
                    {t('demo.blocked.block')}
                  </Button>
                </div>

                <Card>
                  <CardContent className="p-0">
                    <div className="rounded-md border-0 overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs">{t('demo.blocked.table.head_ip')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.table.head_reason')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.table.head_domain')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.table.head_duration')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.table.head_expires')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.table.head_origin')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.table.head_actions')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {BLOCKED_IPS.map(ip => (
                            <TableRow key={ip.ip}>
                              <TableCell className="font-mono text-sm">{ip.ip}</TableCell>
                              <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{ip.reason}</TableCell>
                              <TableCell>
                                <Badge variant="outline" className="font-mono text-xs">{ip.domain}</Badge>
                              </TableCell>
                              <TableCell className="text-sm">{label(ip.duration)}</TableCell>
                              <TableCell>
                                <span className={`text-sm ${ip.expiresIn === 'Expired' ? 'text-muted-foreground' : ip.expiresIn === 'Permanent' ? 'text-destructive' : 'text-foreground'}`}>
                                  {label(ip.expiresIn)}
                                </span>
                              </TableCell>
                              <TableCell>
                                <Badge variant="secondary" className="text-[10px]">
                                  {ip.source === 'auto' ? t('demo.blocked.origin.auto') : t('demo.blocked.origin.manual')}
                                </Badge>
                              </TableCell>
                              <TableCell>
                                <Button variant="ghost" size="sm" onClick={() => handleDemo(t('demo.blocked.unblock'))}>
                                  <Ban className="h-3.5 w-3.5 mr-1" />
                                  {t('demo.blocked.unblock')}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="whitelist" className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-muted-foreground">{t('demo.blocked.whitelist.desc')}</p>
                  <Button onClick={() => handleDemo(t('demo.blocked.whitelist.add'))}>
                    <Plus className="h-4 w-4 mr-2" />
                    {t('demo.blocked.whitelist.add')}
                  </Button>
                </div>
                <Card>
                  <CardContent className="p-0">
                    <div className="rounded-md border-0 overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs">{t('demo.blocked.whitelist.head_ip')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.whitelist.head_label')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.whitelist.head_added_by')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.whitelist.head_date')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.whitelist.head_domains')}</TableHead>
                            <TableHead className="text-xs">{t('demo.blocked.whitelist.head_actions')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {WHITELIST_IPS.map((ip, i) => (
                            <TableRow key={i}>
                              <TableCell className="font-mono text-sm">{ip.ip}</TableCell>
                              <TableCell className="text-sm font-medium">{label(ip.label)}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{ip.addedBy}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{ip.addedAt}</TableCell>
                              <TableCell>
                                <Badge variant="outline" className="text-xs">{label(ip.domains)}</Badge>
                              </TableCell>
                              <TableCell>
                                <Button variant="ghost" size="sm" onClick={() => handleDemo(t('demo.blocked.delete'))} className="text-destructive">
                                  {t('demo.blocked.delete')}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="reputation" className="space-y-4">
                <p className="text-sm text-muted-foreground">{t('demo.blocked.reputation_desc')}</p>
                <div className="space-y-3">
                  {IP_REPUTATION.map((ip, i) => (
                    <Card key={i} className="hover:shadow-md transition-shadow cursor-pointer" onClick={() => handleDemo(t('demo.blocked.tab.reputation'))}>
                      <CardContent className="p-4">
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-3">
                            <code className="text-sm font-mono font-semibold">{ip.ip}</code>
                            <Badge variant="outline" className="text-[10px]">
                              {ip.domains > 1
                                ? t('demo.blocked.reputation.domains_other', { count: ip.domains })
                                : t('demo.blocked.reputation.domains_one', { count: ip.domains })}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold">{t('demo.blocked.reputation.alerts', { count: ip.totalAlerts })}</span>
                            {ip.critical > 5 && <AlertTriangle className="h-4 w-4 text-destructive" />}
                          </div>
                        </div>
                        <div className="grid grid-cols-4 gap-3 mb-3">
                          <div className="text-center">
                            <p className="text-lg font-bold text-destructive">{ip.critical}</p>
                            <p className="text-[10px] text-muted-foreground uppercase">{t('demo.blocked.reputation.label.critical')}</p>
                          </div>
                          <div className="text-center">
                            <p className="text-lg font-bold text-warning">{ip.high}</p>
                            <p className="text-[10px] text-muted-foreground uppercase">{t('demo.blocked.reputation.label.high')}</p>
                          </div>
                          <div className="text-center">
                            <p className="text-lg font-bold text-amber-500">{ip.medium}</p>
                            <p className="text-[10px] text-muted-foreground uppercase">{t('demo.blocked.reputation.label.medium')}</p>
                          </div>
                          <div className="text-center">
                            <p className="text-lg font-bold text-success">{ip.low}</p>
                            <p className="text-[10px] text-muted-foreground uppercase">{t('demo.blocked.reputation.label.low')}</p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>{t('demo.blocked.reputation.first_seen', { date: ip.firstSeen })}</span>
                          <span>{t('demo.blocked.reputation.last_seen', { date: ip.lastSeen })}</span>
                          <div className="flex gap-1">
                            {ip.types.map(typ => (
                              <Badge key={typ} variant="secondary" className="text-[9px]">{typ}</Badge>
                            ))}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>
            </Tabs>
    </div>
  );
}
