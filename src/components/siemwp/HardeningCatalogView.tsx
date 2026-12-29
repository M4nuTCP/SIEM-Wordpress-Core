import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Shield, CaretDown as ChevronDown, CaretRight as ChevronRight, Lock, Eye, EyeSlash as EyeOff, UserMinus as UserX, FolderLock, Code, Key as KeyRound, Warning as AlertTriangle, HardDrives as Server } from "@phosphor-icons/react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useLanguage } from '@/contexts/LanguageContext';

interface HardeningFeature {
  id: string;
  key: string;
  icon: React.ReactNode;
  iconColor: string;
  howCount: number;
  attackCount: number;
  configKeys: string[];
  hasNotes: boolean;
}

const HARDENING_FEATURES: HardeningFeature[] = [
  {
    id: "xmlrpc",
    key: "disable_xmlrpc",
    icon: <Code className="h-5 w-5" />,
    iconColor: "text-destructive",
    howCount: 3,
    attackCount: 4,
    configKeys: [],
    hasNotes: false,
  },
  {
    id: "rest-api",
    key: "restrict_rest_api",
    icon: <Lock className="h-5 w-5" />,
    iconColor: "text-warning",
    howCount: 3,
    attackCount: 4,
    configKeys: [],
    hasNotes: false,
  },
  {
    id: "rename-login",
    key: "rename_login_enabled",
    icon: <EyeOff className="h-5 w-5" />,
    iconColor: "text-accent",
    howCount: 5,
    attackCount: 4,
    configKeys: ["rename_login_slug"],
    hasNotes: false,
  },
  {
    id: "limit-login",
    key: "limit_login_attempts",
    icon: <KeyRound className="h-5 w-5" />,
    iconColor: "text-success",
    howCount: 5,
    attackCount: 4,
    configKeys: ["login_attempt_limit", "login_lockout_minutes"],
    hasNotes: true,
  },
  {
    id: "block-enum",
    key: "block_user_enumeration",
    icon: <UserX className="h-5 w-5" />,
    iconColor: "text-destructive",
    howCount: 3,
    attackCount: 4,
    configKeys: [],
    hasNotes: false,
  },
  {
    id: "protect-paths",
    key: "protect_common_paths",
    icon: <FolderLock className="h-5 w-5" />,
    iconColor: "text-warning",
    howCount: 4,
    attackCount: 4,
    configKeys: [],
    hasNotes: false,
  },
  {
    id: "hide-version",
    key: "hide_wp_version",
    icon: <Eye className="h-5 w-5" />,
    iconColor: "text-primary",
    howCount: 3,
    attackCount: 3,
    configKeys: [],
    hasNotes: false,
  },
  {
    id: "hide-login-errors",
    key: "hide_login_errors",
    icon: <UserX className="h-5 w-5" />,
    iconColor: "text-destructive",
    howCount: 3,
    attackCount: 3,
    configKeys: [],
    hasNotes: false,
  }
];

export const HardeningCatalogView = () => {
  const { t } = useLanguage();
  const [expandedFeatures, setExpandedFeatures] = useState<Set<string>>(new Set());

  const toggleFeature = (id: string) => {
    const next = new Set(expandedFeatures);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpandedFeatures(next);
  };

  const totalAttacks = HARDENING_FEATURES.reduce((acc, f) => acc + f.attackCount, 0);

  return (
    <div className="space-y-6">
      {/* Intro */}
      <Card>
        <CardContent className="p-6">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-lg bg-primary/10">
              <Shield className="h-6 w-6 text-primary" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-bold">{t('hcv.intro_title')}</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {t('hcv.intro_p1_before')}<strong>{t('hcv.intro_p1_em1')}</strong>{t('hcv.intro_p1_mid')}<strong>{t('hcv.intro_p1_em2')}</strong>{t('hcv.intro_p1_after')}
              </p>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {t('hcv.intro_p2_before')}<Badge variant="secondary" className="text-xs mx-1">{t('hcv.intro_p2_badge1')}</Badge>
                {t('hcv.intro_p2_mid')}<Badge variant="secondary" className="text-xs mx-1">{t('hcv.intro_p2_badge2')}</Badge>{t('hcv.intro_p2_after')}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-primary">{HARDENING_FEATURES.length}</p>
            <p className="text-sm text-muted-foreground">{t('hcv.stats_features')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-success">
              {totalAttacks}
            </p>
            <p className="text-sm text-muted-foreground">{t('hcv.stats_vectors')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-warning">PHP</p>
            <p className="text-sm text-muted-foreground">{t('hcv.stats_stack')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-3xl font-bold text-accent">Push</p>
            <p className="text-sm text-muted-foreground">{t('hcv.stats_remote')}</p>
          </CardContent>
        </Card>
      </div>

      {/* Expand/Collapse */}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setExpandedFeatures(new Set())}>
          {t('hcv.collapse_all')}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setExpandedFeatures(new Set(HARDENING_FEATURES.map(f => f.id)))}>
          {t('hcv.expand_all')}
        </Button>
      </div>

      {/* Feature list */}
      <div className="space-y-3">
        {HARDENING_FEATURES.map((feature) => {
          const isExpanded = expandedFeatures.has(feature.id);
          return (
            <Card key={feature.id} className="overflow-hidden">
              <Collapsible open={isExpanded} onOpenChange={() => toggleFeature(feature.id)}>
                <CollapsibleTrigger asChild>
                  <div className="p-4 cursor-pointer hover:bg-muted/50 transition-colors">
                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-2">
                        {isExpanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                        <span className={feature.iconColor}>{feature.icon}</span>
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-3 mb-1">
                          <h3 className="font-semibold text-lg">{t(`hcv.feat.${feature.id}.name`)}</h3>
                          <Badge variant="outline" className="text-xs font-mono">{feature.key}</Badge>
                        </div>
                        <p className="text-sm text-muted-foreground">{t(`hcv.feat.${feature.id}.summary`)}</p>
                      </div>
                    </div>
                  </div>
                </CollapsibleTrigger>

                <CollapsibleContent>
                  <div className="px-4 pb-4 space-y-4">
                    <div className="border-t pt-4">
                      {/* Descripción */}
                      <div className="bg-muted/30 rounded-lg p-4 mb-4">
                        <div className="flex items-center gap-2 mb-2">
                          <Shield className="h-4 w-4 text-primary" />
                          <Label className="font-semibold">{t('hcv.section.description')}</Label>
                        </div>
                        <p className="text-sm">{t(`hcv.feat.${feature.id}.description`)}</p>
                      </div>

                      {/* Cómo funciona */}
                      <div className="bg-blue-50 dark:bg-blue-950/20 rounded-lg p-4 mb-4">
                        <div className="flex items-center gap-2 mb-3">
                          <Server className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                          <Label className="font-semibold text-blue-800 dark:text-blue-300">{t('hcv.section.how_it_works')}</Label>
                        </div>
                        <ul className="space-y-1">
                          {Array.from({ length: feature.howCount }, (_, i) => i + 1).map((n) => (
                            <li key={n} className="text-sm flex items-start gap-2">
                              <span className="text-blue-600 dark:text-blue-400 mt-0.5">•</span>
                              <span>{t(`hcv.feat.${feature.id}.how_${n}`)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Ataques que previene */}
                      <div className="bg-red-50 dark:bg-red-950/20 rounded-lg p-4 mb-4">
                        <div className="flex items-center gap-2 mb-3">
                          <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                          <Label className="font-semibold text-red-800 dark:text-red-300">{t('hcv.section.attacks')}</Label>
                        </div>
                        <div className="space-y-3">
                          {Array.from({ length: feature.attackCount }, (_, i) => i + 1).map((n) => (
                            <div key={n} className="border rounded p-3 bg-background/50">
                              <p className="text-sm font-semibold mb-1">{t(`hcv.feat.${feature.id}.attack_${n}_name`)}</p>
                              <p className="text-sm text-muted-foreground">{t(`hcv.feat.${feature.id}.attack_${n}_desc`)}</p>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Configuración */}
                      {feature.configKeys.length > 0 && (
                        <div className="bg-green-50 dark:bg-green-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-3">
                            <KeyRound className="h-4 w-4 text-green-600 dark:text-green-400" />
                            <Label className="font-semibold text-green-800 dark:text-green-300">{t('hcv.section.config')}</Label>
                          </div>
                          <div className="space-y-2">
                            {feature.configKeys.map((configKey, i) => (
                              <div key={configKey} className="flex items-start gap-2">
                                <code className="text-xs bg-muted px-2 py-1 rounded font-mono whitespace-nowrap">{configKey}</code>
                                <span className="text-sm">{t(`hcv.feat.${feature.id}.config_${i + 1}_desc`)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Notas */}
                      {feature.hasNotes && (
                        <div className="bg-orange-50 dark:bg-orange-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-2">
                            <AlertTriangle className="h-4 w-4 text-orange-600 dark:text-orange-400" />
                            <Label className="font-semibold text-orange-800 dark:text-orange-300">{t('hcv.section.notes')}</Label>
                          </div>
                          <p className="text-sm">{t(`hcv.feat.${feature.id}.notes`)}</p>
                        </div>
                      )}

                      {/* Clave */}
                      <div className="text-xs text-muted-foreground border-t pt-2 mt-4">
                        <code className="bg-muted px-2 py-1 rounded text-xs">key: {feature.key}</code>
                      </div>
                    </div>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </Card>
          );
        })}
      </div>

    </div>
  );
};
