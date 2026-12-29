import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Gear as Settings, Link as Link2, FileText } from "@phosphor-icons/react";
import { GlobalSettingsSection } from "@/components/siem/GlobalSettingsSection";
import { ConnectionsSection } from "@/components/siem/ConnectionsSection";
import { DomainTemplatesManager } from "@/components/domains/DomainTemplatesManager";
import { useLanguage } from "@/contexts/LanguageContext";

export default function SecuritySettings() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") || "global";
  const { t } = useLanguage();

  return (
    <div className="space-y-8 w-full px-4 sm:px-6 lg:px-8 xl:px-10 max-w-[1700px] mx-auto">
      <Tabs value={activeTab} onValueChange={v => setSearchParams({ tab: v })} className="w-full">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="global" className="flex items-center gap-2">
            <Settings className="h-4 w-4" />
            {t('sec_set.tab_global')}
          </TabsTrigger>
          <TabsTrigger value="templates" className="flex items-center gap-2">
            <FileText className="h-4 w-4" />
            {t('sec_set.tab_templates')}
          </TabsTrigger>
          <TabsTrigger value="connections" className="flex items-center gap-2">
            <Link2 className="h-4 w-4" />
            {t('sec_set.tab_notifications')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="global" className="mt-4">
          <GlobalSettingsSection />
        </TabsContent>

        <TabsContent value="templates" className="mt-4">
          <DomainTemplatesManager />
        </TabsContent>

        <TabsContent value="connections" className="mt-4">
          <ConnectionsSection />
        </TabsContent>
      </Tabs>
    </div>
  );
}
