import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FileText, Layout as LayoutTemplate, Play, Repeat, PaperPlaneTilt as Send } from "@phosphor-icons/react";
import { ReportTab } from "@/types/reports";
import ReportTemplatesList from "@/components/reports/ReportTemplatesList";
import ReportGenerator from "@/components/reports/ReportGenerator";
import ReportAutomationsList from "@/components/reports/ReportAutomationsList";
import DeliveriesSection from "@/components/reports/DeliveriesSection";
import { useLanguage } from "@/contexts/LanguageContext";
import { Badge } from "@/components/ui/badge";
import { useAutomatedDomainOverview } from "@/hooks/useAutomatedDomainOverview";
import {
  useDismissedFailedDeliveries,
  countActiveFailedDeliveries,
} from "@/hooks/useDismissedFailedDeliveries";

export default function Reports() {
  const [activeTab, setActiveTab] = useState<ReportTab>("automations");
  const { t } = useLanguage();
  const { data: domainOverview } = useAutomatedDomainOverview(true);
  const { dismissedIds } = useDismissedFailedDeliveries();
  const failedCount = countActiveFailedDeliveries(domainOverview, dismissedIds);

  return (
    <div className="space-y-8 w-full px-4 sm:px-6 lg:px-8 xl:px-10 max-w-[1700px] mx-auto">
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as ReportTab)}>
        <TabsList className="grid w-full grid-cols-4 h-11">
          <TabsTrigger value="automations" className="flex items-center gap-2 text-xs">
            <Repeat className="h-3.5 w-3.5" />
            {t('reports.automation')}
          </TabsTrigger>
          <TabsTrigger value="templates" className="flex items-center gap-2 text-xs">
            <LayoutTemplate className="h-3.5 w-3.5" />
            {t('reports.templates')}
          </TabsTrigger>
          <TabsTrigger value="generate" className="flex items-center gap-2 text-xs">
            <Play className="h-3.5 w-3.5" />
            {t('reports.generate')}
          </TabsTrigger>
          <TabsTrigger value="deliveries" className="flex items-center gap-2 text-xs">
            <Send className="h-3.5 w-3.5" />
            {t('reports.deliveries')}
            {failedCount > 0 && (
              <Badge variant="destructive" className="ml-1 h-5 min-w-5 px-1 text-[10px]">
                {failedCount}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="generate" className="mt-6">
          <ReportGenerator />
        </TabsContent>
        <TabsContent value="templates" className="mt-6">
          <ReportTemplatesList />
        </TabsContent>
        <TabsContent value="automations" className="mt-6">
          <ReportAutomationsList />
        </TabsContent>
        <TabsContent value="deliveries" className="mt-6">
          <DeliveriesSection />
        </TabsContent>
      </Tabs>
    </div>
  );
}
