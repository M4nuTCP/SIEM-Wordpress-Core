import { BookOpen, Lock } from "@phosphor-icons/react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import { AlertCatalogView } from "./AlertCatalogView";
import { HardeningCatalogView } from "./HardeningCatalogView";

// Catálogo de alertas y de medidas de hardening (solo consulta).
export function AlertConfigurationEnhanced() {
  const { t } = useLanguage();

  return (
    <div className="space-y-6 w-full px-4 sm:px-6 lg:px-8 xl:px-10 max-w-[1700px] mx-auto">
      <Tabs defaultValue="alerts" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="alerts" className="flex items-center gap-2">
            <BookOpen className="h-4 w-4" />
            {t('cat.tab_alerts')}
          </TabsTrigger>
          <TabsTrigger value="hardening" className="flex items-center gap-2">
            <Lock className="h-4 w-4" />
            {t('cat.tab_hardening')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="alerts" className="mt-6">
          <AlertCatalogView />
        </TabsContent>
        <TabsContent value="hardening" className="mt-6">
          <HardeningCatalogView />
        </TabsContent>
      </Tabs>
    </div>
  );
}
