import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useLanguage } from "@/contexts/LanguageContext";

export function PreferencesSection() {
  const { language, setLanguage, t } = useLanguage();

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-border bg-card divide-y divide-border">
        {/* Theme */}
        <div className="flex items-center justify-between p-4">
          <div>
            <p className="text-sm font-medium text-foreground">{t('preferences.theme')}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{t('preferences.light_dark')}</p>
          </div>
          <ThemeToggle />
        </div>

        {/* Language */}
        <div className="flex items-center justify-between p-4">
          <div>
            <Label className="text-sm font-medium">{t('preferences.language')}</Label>
            <p className="text-xs text-muted-foreground mt-0.5">{t('preferences.interface_language')}</p>
          </div>
          <Select value={language} onValueChange={(value: 'es' | 'en') => setLanguage(value)}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="es">Español</SelectItem>
              <SelectItem value="en">English</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
