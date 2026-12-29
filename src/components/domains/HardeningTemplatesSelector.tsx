import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { CaretDown as ChevronDown, CaretUp as ChevronUp, ShieldCheck, Shield, ShieldWarning as ShieldAlert, Check, Info } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';

interface HardeningState {
  disable_xmlrpc: boolean;
  restrict_rest_api: boolean;
  rename_login_enabled: boolean;
  rename_login_slug: string;
  block_user_enumeration: boolean;
  protect_common_paths: boolean;
  limit_login_attempts: boolean;
  login_attempt_limit: number;
  login_lockout_minutes: number;
  hide_wp_version: boolean;
  hide_login_errors: boolean;
}

type TemplateKey = 'conservative' | 'recommended' | 'strict';

interface HardeningTemplate {
  key: TemplateKey;
  icon: typeof Shield;
  badgeVariant: 'secondary' | 'default' | 'destructive';
  state: HardeningState;
}

const HARDENING_TEMPLATES: HardeningTemplate[] = [
  {
    key: 'conservative',
    icon: ShieldCheck,
    badgeVariant: 'secondary',
    state: {
      disable_xmlrpc: true,
      restrict_rest_api: false,
      rename_login_enabled: true,
      rename_login_slug: 'siem-wordpress-login',
      block_user_enumeration: false,
      protect_common_paths: false,
      limit_login_attempts: true,
      login_attempt_limit: 5,
      login_lockout_minutes: 5,
      hide_wp_version: false,
      hide_login_errors: false,
    },
  },
  {
    key: 'recommended',
    icon: Shield,
    badgeVariant: 'default',
    state: {
      disable_xmlrpc: true,
      restrict_rest_api: true,
      rename_login_enabled: true,
      rename_login_slug: 'siem-wordpress-login',
      block_user_enumeration: true,
      protect_common_paths: true,
      limit_login_attempts: true,
      login_attempt_limit: 5,
      login_lockout_minutes: 15,
      hide_wp_version: true,
      hide_login_errors: true,
    },
  },
  {
    key: 'strict',
    icon: ShieldAlert,
    badgeVariant: 'destructive',
    state: {
      disable_xmlrpc: true,
      restrict_rest_api: true,
      rename_login_enabled: true,
      rename_login_slug: 'siem-wordpress-login',
      block_user_enumeration: true,
      protect_common_paths: true,
      limit_login_attempts: true,
      login_attempt_limit: 3,
      login_lockout_minutes: 30,
      hide_wp_version: true,
      hide_login_errors: true,
    },
  },
];

interface HardeningTemplatesSelectorProps {
  onApplyTemplate: (state: HardeningState, templateName: string) => void;
}

export function HardeningTemplatesSelector({ onApplyTemplate }: HardeningTemplatesSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { t } = useLanguage();
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateKey | null>(null);
  const [expandedDetail, setExpandedDetail] = useState<TemplateKey | null>(null);

  const handleApply = () => {
    if (!selectedTemplate) return;
    const template = HARDENING_TEMPLATES.find(tpl => tpl.key === selectedTemplate);
    if (template) {
      onApplyTemplate(template.state, t(`ht.${template.key}.name`));
      setSelectedTemplate(null);
    }
  };

  return (
    <div className="space-y-4">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center justify-between w-full text-left group"
      >
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-primary" />
          <div>
            <h4 className="text-sm font-semibold text-foreground">{t('ht.title')}</h4>
            <p className="text-xs text-muted-foreground">{t('ht.subtitle')}</p>
          </div>
        </div>
        {isOpen ? (
          <ChevronUp className="h-4 w-4 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        )}
      </button>

      {isOpen && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {HARDENING_TEMPLATES.map((template) => {
              const isSelected = selectedTemplate === template.key;
              const Icon = template.icon;

              return (
                <Card
                  key={template.key}
                  className={`cursor-pointer transition-all hover:shadow-md ${
                    isSelected ? 'ring-2 ring-primary border-primary' : ''
                  }`}
                  onClick={() => setSelectedTemplate(isSelected ? null : template.key)}
                >
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <div className="p-2 rounded-lg bg-muted">
                          <Icon className="h-5 w-5" />
                        </div>
                        <div>
                          <h5 className="text-sm font-semibold">{t(`ht.${template.key}.name`)}</h5>
                          <Badge variant={template.badgeVariant} className="text-[10px] mt-1">
                            {t(`ht.${template.key}.badge`)}
                          </Badge>
                        </div>
                      </div>
                      {isSelected && (
                        <div className="p-1 rounded-full bg-primary">
                          <Check className="h-3 w-3 text-primary-foreground" />
                        </div>
                      )}
                    </div>

                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {t(`ht.${template.key}.description`)}
                    </p>

                    <button
                      className="text-xs text-primary hover:underline flex items-center gap-1"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedDetail(expandedDetail === template.key ? null : template.key);
                      }}
                    >
                      <Info className="h-3 w-3" />
                      {expandedDetail === template.key ? t('ht.hide_detail') : t('ht.show_detail')}
                    </button>

                    {expandedDetail === template.key && (
                      <ul className="text-[11px] text-muted-foreground space-y-1 border-t pt-2">
                        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="text-primary mt-0.5">•</span>
                            {t(`ht.${template.key}.detail_${i}`)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {selectedTemplate && (
            <Alert className="border-primary/30 bg-primary/5">
              <AlertDescription className="flex items-center justify-between">
                <span className="text-sm">
                  {t('ht.selected').replace('{name}', t(`ht.${selectedTemplate}.name`))}
                </span>
                <Button size="sm" onClick={handleApply}>
                  {t('ht.apply_btn')}
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </>
      )}
    </div>
  );
}
