import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Copy } from '@phosphor-icons/react';
import { useLanguage } from '@/contexts/LanguageContext';

interface BackendSettingsFieldsProps {
  backendUrl: string;
  /** Origin of this panel: the plugin needs it to accept the automatic connection. */
  panelOrigin?: string;
  onCopy: (value: string) => void;
}

/**
 * Values that the plugin asks for in SIEM WordPress > Settings > Backend. The
 * plugin has no default backend, so pairing fails until the first one is saved.
 */
export function BackendSettingsFields({ backendUrl, panelOrigin, onCopy }: BackendSettingsFieldsProps) {
  const { t } = useLanguage();
  const fields = [
    { label: t('onb.backend_url'), value: backendUrl },
    ...(panelOrigin ? [{ label: t('onb.panel_origin'), value: panelOrigin }] : []),
  ];

  return (
    <div className="space-y-2">
      {fields.map(({ label, value }) => (
        <div key={label} className="space-y-1.5">
          <Label className="text-xs text-muted-foreground uppercase tracking-wider">{label}</Label>
          <div className="flex items-center gap-2">
            <Input value={value} readOnly aria-label={label} className="flex-1 h-10 font-mono text-sm" />
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-10 w-10 shrink-0"
              aria-label={`${t('dom.bulk_copy')}: ${label}`}
              onClick={() => onCopy(value)}
            >
              <Copy className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
