import { withCountingWindow } from '@/utils/blockDuration';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MitigationConfig, ALERT_TYPE_INFO, DURATION_OPTIONS, BlockDuration, formatMinutesToReadable } from '@/types/mitigation';
import { Badge } from '@/components/ui/badge';
import { useLanguage } from '@/contexts/LanguageContext';

interface MitigationRulesListProps {
  configs: MitigationConfig[];
  onConfigsChange: (configs: MitigationConfig[]) => void;
}

export function MitigationRulesList({ configs, onConfigsChange }: MitigationRulesListProps) {
  const { t } = useLanguage();

  const updateConfig = (index: number, updates: Partial<MitigationConfig>) => {
    const newConfigs = [...configs];
    newConfigs[index] = { ...withCountingWindow(newConfigs[index]), ...updates };
    onConfigsChange(newConfigs);
  };

  return (
    <div className="space-y-4">
      {configs.map((config, index) => {
        const info = ALERT_TYPE_INFO[config.alertType];
        return (
          <Card key={config.alertType} className="p-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-semibold text-lg">{info.title}</h3>
                  <p className="text-sm text-muted-foreground">{info.description}</p>
                </div>
                <Switch checked={config.enabled} onCheckedChange={(enabled) => updateConfig(index, { enabled })} />
              </div>

              {info.requiresWarning && (
                <div className="p-3 bg-warning/10 border border-warning/20 rounded-md">
                  <p className="text-sm text-warning-foreground">{info.warningMessage}</p>
                </div>
              )}

              {config.enabled && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t">
                  <div className="space-y-2">
                    <Label htmlFor={`threshold-${config.alertType}`}>{t('mrl.block_after')}</Label>
                    <div className="flex items-center gap-2">
                      <Input id={`threshold-${config.alertType}`} type="number" min="1" max="50" value={config.threshold}
                        onChange={(e) => updateConfig(index, { threshold: parseInt(e.target.value) || 1 })} className="w-20" />
                      <span className="text-sm text-muted-foreground">
                        {config.threshold === 1 ? t('mrl.attempt') : t('mrl.attempts')}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`duration-${config.alertType}`}>{t('mrl.block_duration')}</Label>
                    <Select value={config.duration} onValueChange={(value) => {
                      const updates: Partial<MitigationConfig> = { duration: value as BlockDuration };
                      if (value === 'custom' && !config.customMinutes) updates.customMinutes = 60;
                      updateConfig(index, updates);
                    }}>
                      <SelectTrigger id={`duration-${config.alertType}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {DURATION_OPTIONS.map(option => (
                          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {config.duration === 'custom' && (
                      <div className="flex items-center gap-2 mt-2">
                        <Input type="number" min="1" max="525600" value={config.customMinutes || 60}
                          onChange={(e) => updateConfig(index, { customMinutes: Math.max(1, Math.min(525600, parseInt(e.target.value) || 1)) })} className="w-24" />
                        <span className="text-sm text-muted-foreground">min = {formatMinutesToReadable(config.customMinutes || 60)}</span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`severity-${config.alertType}`}>{t('mrl.min_severity')}</Label>
                    <Select value={config.minSeverity} onValueChange={(value) => updateConfig(index, { minSeverity: value as any })}>
                      <SelectTrigger id={`severity-${config.alertType}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="low"><Badge variant="secondary">{t('mrl.low')}</Badge></SelectItem>
                        <SelectItem value="medium"><Badge variant="secondary" className="bg-yellow-500/10 text-yellow-700">{t('mrl.medium')}</Badge></SelectItem>
                        <SelectItem value="high"><Badge variant="secondary" className="bg-orange-500/10 text-orange-700">{t('mrl.high')}</Badge></SelectItem>
                        <SelectItem value="critical"><Badge variant="destructive">{t('mrl.critical')}</Badge></SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
