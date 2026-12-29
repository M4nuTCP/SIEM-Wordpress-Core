import { useState, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CircleNotch as Loader2, FileText, Star, Check, Shield, Lightning as Zap, Globe } from "@phosphor-icons/react";
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/contexts/LanguageContext';

interface DomainTemplate {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  mitigation_rules: any[];
  hardening_config: Record<string, any>;
  include_blocked_ips: boolean;
  include_whitelist: boolean;
  blocked_ips_snapshot: any[];
  whitelist_snapshot: any[];
}

interface TemplateSelectorProps {
  selectedTemplateId: string | null;
  onSelect: (templateId: string | null) => void;
}

export function TemplateSelector({ selectedTemplateId, onSelect }: TemplateSelectorProps) {
  const [templates, setTemplates] = useState<DomainTemplate[]>([]);
  const { t } = useLanguage();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        const { data, error } = await supabase
          .from('domain_templates')
          .select('*')
          .order('is_default', { ascending: false })
          .order('name', { ascending: true });

        if (error) throw error;
        setTemplates((data as any[]) || []);

        // Auto-select default template if none selected
        if (!selectedTemplateId) {
          const defaultTpl = (data as any[])?.find((t: any) => t.is_default);
          if (defaultTpl) onSelect(defaultTpl.id);
        }
      } catch {
        // silently fail
      } finally {
        setLoading(false);
      }
    };
    fetchTemplates();
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (templates.length === 0) {
    return (
      <div className="text-center py-6 space-y-2">
        <FileText className="h-8 w-8 text-muted-foreground mx-auto" />
        <p className="text-sm text-muted-foreground">{t('tsel.empty_title')}</p>
        <p className="text-xs text-muted-foreground">
          {t('tsel.empty_desc')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* No template option */}
      <Card
        className={`cursor-pointer transition-all ${
          selectedTemplateId === null ? 'border-primary ring-2 ring-primary/20' : 'hover:border-primary/40'
        }`}
        onClick={() => onSelect(null)}
      >
        <CardContent className="p-4 flex items-center justify-between">
          <div>
            <span className="font-medium text-sm">{t('tsel.none_title')}</span>
            <p className="text-xs text-muted-foreground">{t('tsel.none_desc')}</p>
          </div>
          {selectedTemplateId === null && (
            <div className="h-5 w-5 rounded-full bg-primary flex items-center justify-center">
              <Check className="h-3 w-3 text-primary-foreground" />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Template options */}
      {templates.map(tpl => {
        const isSelected = selectedTemplateId === tpl.id;
        const activeRules = Array.isArray(tpl.mitigation_rules)
          ? tpl.mitigation_rules.filter((r: any) => r.enabled).length : 0;
        const hasHardening = Object.keys(tpl.hardening_config || {}).length > 0;

        return (
          <Card
            key={tpl.id}
            className={`cursor-pointer transition-all ${
              isSelected ? 'border-primary ring-2 ring-primary/20' : 'hover:border-primary/40'
            }`}
            onClick={() => onSelect(tpl.id)}
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div className="space-y-1.5 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{tpl.name}</span>
                    {tpl.is_default && (
                      <Badge variant="default" className="text-[10px]">
                        <Star className="h-2.5 w-2.5 mr-1" />
                        {t('tsel.default_badge')}
                      </Badge>
                    )}
                  </div>
                  {tpl.description && (
                    <p className="text-xs text-muted-foreground">{tpl.description}</p>
                  )}
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {activeRules > 0 && (
                      <Badge variant="secondary" className="text-[10px]">
                        <Zap className="h-2.5 w-2.5 mr-1" />
                        {t('tsel.rules_count').replace('{count}', String(activeRules))}
                      </Badge>
                    )}
                    {hasHardening && (
                      <Badge variant="secondary" className="text-[10px]">
                        <Shield className="h-2.5 w-2.5 mr-1" />
                        {t('tsel.hardening')}
                      </Badge>
                    )}
                    {tpl.include_blocked_ips && tpl.blocked_ips_snapshot?.length > 0 && (
                      <Badge variant="outline" className="text-[10px]">
                        <Globe className="h-2.5 w-2.5 mr-1" />
                        {t('tsel.blocked_count').replace('{count}', String(tpl.blocked_ips_snapshot.length))}
                      </Badge>
                    )}
                    {tpl.include_whitelist && tpl.whitelist_snapshot?.length > 0 && (
                      <Badge variant="outline" className="text-[10px]">
                        {t('tsel.whitelist_count').replace('{count}', String(tpl.whitelist_snapshot.length))}
                      </Badge>
                    )}
                  </div>
                </div>
                {isSelected && (
                  <div className="h-5 w-5 rounded-full bg-primary flex items-center justify-center shrink-0 ml-3">
                    <Check className="h-3 w-3 text-primary-foreground" />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
