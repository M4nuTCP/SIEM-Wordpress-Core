import { Site } from '@/hooks/useSites'
import { MitigationConfiguration } from '@/components/mitigation/MitigationConfiguration'
import { useLanguage } from '@/contexts/LanguageContext';

interface DomainConfigurationProps {
  site: Site
  onUpdate?: (siteId: string, config: any) => void
}

export function DomainConfiguration({ site, onUpdate }: DomainConfigurationProps) {
  return (
    <div className="space-y-6">
      <MitigationConfiguration siteId={site.id} pluginVersion={site.plugin_version} />
    </div>
  )
}
