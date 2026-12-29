import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Gear as Settings, FileText, Link as Link2, Shield, HardDrives as Server, Lightning as Zap, CheckCircle as CheckCircle2, Plus, Copy, Pencil, Trash as Trash2, Envelope as Mail, ListChecks } from "@phosphor-icons/react";
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import DemoCatalog from '@/pages/demo/DemoCatalog';
import { demoDomains } from '@/components/demo/DemoData';

// Derivado de la lista canónica de dominios demo para que Ajustes → Globales
// muestre los mismos dominios que el sidebar y Gestión de Dominios.
const DEMO_SITES = demoDomains.map(({ id, domain, name }) => ({ id, domain, name }));

function DemoGlobalSettings() {
  const { t } = useLanguage();
  const handleDemo = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), { description: t('demo.toast.disabled', { action }) });
  };

  const GLOBAL_SETTINGS = [
    { key: 'auto_block', label: t('demo.settings.global.0.label'), description: t('demo.settings.global.0.desc'), icon: Shield, enabled: true },
    { key: 'auto_updates', label: t('demo.settings.global.1.label'), description: t('demo.settings.global.1.desc'), icon: Zap, enabled: true },
    { key: 'heartbeat', label: t('demo.settings.global.2.label'), description: t('demo.settings.global.2.desc'), icon: Server, enabled: true },
  ];

  const [settings, setSettings] = useState(GLOBAL_SETTINGS);
  const [selectedSites, setSelectedSites] = useState<Record<string, string[]>>({
    auto_block: ['1', '2', '3'],
    auto_updates: ['1', '2', '3', '4', '5'],
    heartbeat: ['1', '2', '3', '4', '5'],
    ip_reputation: [],
  });

  const toggleSetting = (key: string) => {
    setSettings(prev => prev.map(s => s.key === key ? { ...s, enabled: !s.enabled } : s));
  };

  const toggleSite = (settingKey: string, siteId: string) => {
    setSelectedSites(prev => ({
      ...prev,
      [settingKey]: prev[settingKey].includes(siteId)
        ? prev[settingKey].filter(id => id !== siteId)
        : [...prev[settingKey], siteId]
    }));
  };

  const selectAllSites = (settingKey: string, checked: boolean) => {
    setSelectedSites(prev => ({
      ...prev,
      [settingKey]: checked ? DEMO_SITES.map(s => s.id) : []
    }));
  };

  return (
    <div className="space-y-4">
      <Accordion type="multiple" defaultValue={['auto_block', 'heartbeat']}>
        {settings.map((setting) => {
          const Icon = setting.icon;
          return (
            <AccordionItem key={setting.key} value={setting.key} className="border rounded-lg mb-3 px-4">
              <AccordionTrigger className="hover:no-underline py-4">
                <div className="flex items-center gap-3 flex-1">
                  <div className={`p-2 rounded-lg ${setting.enabled ? 'bg-primary/10' : 'bg-muted'}`}>
                    <Icon className={`h-4 w-4 ${setting.enabled ? 'text-primary' : 'text-muted-foreground'}`} />
                  </div>
                  <div className="text-left flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm">{setting.label}</span>
                      {setting.enabled && <Badge variant="outline" className="text-[10px] bg-primary/5 text-primary border-primary/20">{t('demo.settings.global.active')}</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{setting.description}</p>
                  </div>
                  <div onClick={(e) => e.stopPropagation()}>
                    <Switch
                      checked={setting.enabled}
                      onCheckedChange={() => toggleSetting(setting.key)}
                    />
                  </div>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pb-4">
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Server className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm font-medium">{t('demo.settings.applied_domains')}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        checked={selectedSites[setting.key]?.length === DEMO_SITES.length}
                        onCheckedChange={(checked) => selectAllSites(setting.key, !!checked)}
                      />
                      <Label className="text-xs text-muted-foreground cursor-pointer">{t('demo.settings.select_all')}</Label>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {DEMO_SITES.map((site) => {
                      const isSelected = selectedSites[setting.key]?.includes(site.id);
                      return (
                        <div
                          key={site.id}
                          className={`flex items-center gap-3 rounded-lg border p-3 transition-colors ${
                            isSelected ? 'border-primary/40 bg-primary/5' : 'border-border'
                          }`}
                        >
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => toggleSite(setting.key, site.id)}
                          />
                          <Label className="flex-1 cursor-pointer">
                            <div className="text-sm font-medium">{site.domain}</div>
                            <div className="text-xs text-muted-foreground">{site.name}</div>
                          </Label>
                          {isSelected && <CheckCircle2 className="h-4 w-4 text-primary" />}
                        </div>
                      );
                    })}
                  </div>
                  <Button size="sm" className="mt-2" onClick={() => handleDemo(t('demo.settings.save'))}>
                    {t('demo.settings.save')}
                  </Button>
                </div>
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </div>
  );
}

function DemoTemplates() {
  const { t } = useLanguage();
  const handleDemo = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), { description: t('demo.toast.disabled', { action }) });
  };

  const DEMO_TEMPLATES = [
    { id: '1', name: t('demo.settings.templates.0.name'), description: t('demo.settings.templates.0.desc'), domains: 3, isDefault: true, rules: 12, hardening: t('demo.settings.templates.0.hardening'), createdAt: '2025-09-15' },
    { id: '2', name: t('demo.settings.templates.1.name'), description: t('demo.settings.templates.1.desc'), domains: 1, isDefault: false, rules: 24, hardening: t('demo.settings.templates.1.hardening'), createdAt: '2025-10-01' },
    { id: '3', name: t('demo.settings.templates.2.name'), description: t('demo.settings.templates.2.desc'), domains: 1, isDefault: false, rules: 18, hardening: t('demo.settings.templates.2.hardening'), createdAt: '2025-10-10' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium">{t('demo.settings.templates.title')}</h3>
          <p className="text-xs text-muted-foreground mt-0.5">{t('demo.settings.templates.desc')}</p>
        </div>
        <Button size="sm" onClick={() => handleDemo(t('demo.settings.templates.new'))}>
          <Plus className="h-4 w-4 mr-1" />
          {t('demo.settings.templates.new')}
        </Button>
      </div>

      <div className="grid gap-3">
        {DEMO_TEMPLATES.map((template) => (
          <Card key={template.id} className="border">
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-primary" />
                    <span className="font-medium text-sm">{template.name}</span>
                    {template.isDefault && (
                      <Badge variant="outline" className="text-[10px]">{t('demo.settings.templates.default')}</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{template.description}</p>
                  <div className="flex items-center gap-4 mt-2">
                    <span className="text-xs text-muted-foreground">{t('demo.settings.templates.rules', { count: template.rules })}</span>
                    <span className="text-xs text-muted-foreground">{t('demo.settings.templates.hardening', { level: template.hardening })}</span>
                    <span className="text-xs text-muted-foreground">{t('demo.settings.templates.using', { count: template.domains })}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleDemo(t('demo.reports.automations.edit'))}>
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleDemo(t('demo.reports.automations.edit'))}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  {!template.isDefault && (
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDemo(t('demo.blocked.delete'))}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function DemoConnections() {
  const { t } = useLanguage();
  const handleDemo = (action: string) => {
    toast.info(t('demo.toast.demo_mode'), { description: t('demo.toast.disabled', { action }) });
  };

  const SMTP_ACCOUNTS = [
    { id: '1', name: t('demo.settings.smtp.0.name'), email: 'alerts@agency.example', host: 'smtp.agency.example', port: 587, status: 'active', lastTest: t('demo.settings.smtp.0.last_test') },
    { id: '2', name: t('demo.settings.smtp.1.name'), email: 'reports@agency.example', host: 'smtp.agency.example', port: 587, status: 'active', lastTest: t('demo.settings.smtp.1.last_test') },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium">{t('demo.settings.smtp.title')}</h3>
          <p className="text-xs text-muted-foreground mt-0.5">{t('demo.settings.smtp.desc')}</p>
        </div>
        <Button size="sm" onClick={() => handleDemo(t('demo.settings.smtp.add'))}>
          <Plus className="h-4 w-4 mr-1" />
          {t('demo.settings.smtp.add')}
        </Button>
      </div>

      <div className="grid gap-3">
        {SMTP_ACCOUNTS.map((account) => (
          <Card key={account.id} className="border">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-primary/10">
                    <Mail className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <div className="font-medium text-sm">{account.name}</div>
                    <div className="text-xs text-muted-foreground">{account.email} · {account.host}:{account.port}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">{t('demo.settings.smtp.last_test', { value: account.lastTest })}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/20">{t('demo.settings.smtp.active')}</Badge>
                  <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleDemo(t('demo.reports.automations.edit'))}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

    </div>
  );
}

export default function DemoSettings() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState('global');

  return (
    <div className="space-y-8">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <h1 className="sr-only">{t('demo.settings.title')}</h1>
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="global" className="flex items-center gap-2">
            <Settings className="h-4 w-4" />
            {t('demo.settings.tab.global')}
          </TabsTrigger>
          <TabsTrigger value="templates" className="flex items-center gap-2">
            <FileText className="h-4 w-4" />
            {t('demo.settings.tab.templates')}
          </TabsTrigger>
          <TabsTrigger value="connections" className="flex items-center gap-2">
            <Link2 className="h-4 w-4" />
            {t('demo.settings.tab.notifications')}
          </TabsTrigger>
          <TabsTrigger value="catalog" className="flex items-center gap-2">
            <ListChecks className="h-4 w-4" />
            {t('nav.catalog')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="global" className="mt-4">
          <DemoGlobalSettings />
        </TabsContent>

        <TabsContent value="templates" className="mt-4">
          <DemoTemplates />
        </TabsContent>

        <TabsContent value="connections" className="mt-4">
          <DemoConnections />
        </TabsContent>

        <TabsContent value="catalog" className="mt-4">
          <DemoCatalog />
        </TabsContent>
      </Tabs>
    </div>
  );
}
