import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { MitigationConfig, MitigationPolicy, PREDEFINED_POLICIES, ALERT_TYPE_INFO, AlertTypeMitigation } from '@/types/mitigation';
import { Shield, ShieldCheck, ShieldWarning as ShieldAlert, ShoppingCart, Buildings as Building2, Code as Code2, Wrench, Check, Info, CaretDown as ChevronDown, CaretUp as ChevronUp } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';

const TEMPLATE_META: Record<Exclude<MitigationPolicy, 'custom'>, { icon: typeof Shield; color: string; badgeKey: string; badgeClass: string }> = {
  conservative: { icon: Shield, color: 'text-blue-500', badgeKey: 'rts.low_risk', badgeClass: 'bg-blue-500/10 text-blue-700 dark:text-blue-400' },
  recommended: { icon: ShieldCheck, color: 'text-success', badgeKey: 'rts.recommended', badgeClass: 'bg-success/10 text-success' },
  strict: { icon: ShieldAlert, color: 'text-destructive', badgeKey: 'rts.high_block', badgeClass: 'bg-destructive/10 text-destructive' },
  ecommerce: { icon: ShoppingCart, color: 'text-primary', badgeKey: 'rts.stores', badgeClass: 'bg-primary/10 text-primary dark:text-primary/80' },
  agency: { icon: Building2, color: 'text-amber-500', badgeKey: 'rts.agencies', badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
  staging: { icon: Code2, color: 'text-muted-foreground', badgeKey: 'rts.dev_test', badgeClass: 'bg-muted text-muted-foreground' },
};

interface RuleTemplatesSelectorProps { onApplyTemplate: (configs: MitigationConfig[]) => void; }

export function RuleTemplatesSelector({ onApplyTemplate }: RuleTemplatesSelectorProps) {
  const [selectedTemplate, setSelectedTemplate] = useState<MitigationPolicy | null>(null);
  const [expandedTemplate, setExpandedTemplate] = useState<MitigationPolicy | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const { t } = useLanguage();

  const policyKeys = Object.keys(PREDEFINED_POLICIES).filter(k => k !== 'custom') as Exclude<MitigationPolicy, 'custom'>[];

  const handleApply = () => {
    if (!selectedTemplate || selectedTemplate === 'custom') return;
    const policy = PREDEFINED_POLICIES[selectedTemplate];
    const configs: MitigationConfig[] = (Object.entries(policy.configs) as [AlertTypeMitigation, Omit<MitigationConfig, 'alertType'>][])
      .map(([alertType, config]) => ({ alertType, ...config }));
    onApplyTemplate(configs);
    setSelectedTemplate(null);
  };

  const toggleExpand = (key: MitigationPolicy) => setExpandedTemplate(prev => prev === key ? null : key);
  const countEnabled = (key: MitigationPolicy) => Object.values(PREDEFINED_POLICIES[key].configs).filter(c => c.enabled).length;

  return (
    <div className="space-y-4">
      <button type="button" className="flex items-center justify-between w-full" onClick={() => setIsOpen(!isOpen)}>
        <div className="flex items-center gap-2">
          <Wrench className="h-5 w-5 text-primary" />
          <div className="text-left">
            <h3 className="font-semibold">{t('rts.title')}</h3>
            <p className="text-xs text-muted-foreground">{"\n"}</p>
          </div>
        </div>
        {isOpen ? <ChevronUp className="h-5 w-5 text-muted-foreground" /> : <ChevronDown className="h-5 w-5 text-muted-foreground" />}
      </button>

      {isOpen && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {policyKeys.map((key) => {
              const policy = PREDEFINED_POLICIES[key];
              const meta = TEMPLATE_META[key];
              const Icon = meta.icon;
              const isSelected = selectedTemplate === key;
              const isExpanded = expandedTemplate === key;
              const enabledCount = countEnabled(key);
              const totalRules = Object.keys(policy.configs).length;

              return (
                <Card key={key} className={`relative cursor-pointer transition-all duration-200 ${isSelected ? 'border-primary ring-2 ring-primary/20' : 'hover:border-primary/40'}`} onClick={() => setSelectedTemplate(key)}>
                  <div className="p-4 space-y-3">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <Icon className={`h-5 w-5 ${meta.color}`} />
                        <span className="font-semibold text-sm">{policy.name}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className={`text-[10px] ${meta.badgeClass}`}>{t(meta.badgeKey)}</Badge>
                        {isSelected && (<div className="flex h-5 w-5 items-center justify-center rounded-full bg-primary"><Check className="h-3 w-3 text-primary-foreground" /></div>)}
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{policy.description}</p>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{enabledCount}</span>/{totalRules} {t('rts.active_rules')}</span>
                      <button type="button" className="flex items-center gap-1 text-xs text-primary hover:underline" onClick={(e) => { e.stopPropagation(); toggleExpand(key); }}>
                        {t('rts.view_detail')}
                        {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                    </div>
                    {isExpanded && (
                      <div className="border-t border-border pt-3 space-y-1.5">
                        {(Object.entries(policy.configs) as [AlertTypeMitigation, Omit<MitigationConfig, 'alertType'>][]).map(([alertType, config]) => {
                          const info = ALERT_TYPE_INFO[alertType];
                          return (
                            <div key={alertType} className="flex items-center justify-between text-xs">
                              <span className={config.enabled ? 'text-foreground' : 'text-muted-foreground line-through'}>{info.title}</span>
                              {config.enabled ? (<span className="text-muted-foreground">{config.threshold}x → {config.duration}</span>) : (<Badge variant="outline" className="text-[9px] px-1.5 py-0">Off</Badge>)}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
          {selectedTemplate && (
            <Alert className="border-primary/20 bg-primary/5">
              <Info className="h-4 w-4" />
              <AlertDescription className="flex items-center justify-between">
                <span className="text-sm">
                  <strong>{PREDEFINED_POLICIES[selectedTemplate].name}</strong> {t('rts.template_selected')} {t('rts.replace_warning')}
                </span>
                <Button size="sm" onClick={handleApply} className="ml-4 shrink-0">{t('rts.apply')}</Button>
              </AlertDescription>
            </Alert>
          )}
        </>
      )}
    </div>
  );
}
