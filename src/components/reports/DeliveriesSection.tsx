import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ClockCounterClockwise as Clock, Globe } from "@phosphor-icons/react";
import ReportDeliveryLog from "@/components/reports/ReportDeliveryLog";
import { AutomatedDomainCards } from "@/components/reports/AutomatedDomainCards";
import { useAutomatedDomainOverview } from "@/hooks/useAutomatedDomainOverview";
import { useLanguage } from "@/contexts/LanguageContext";

type DeliveriesView = "history" | "by-domain";

function DomainView() {
  const { data, isLoading } = useAutomatedDomainOverview(true);
  return <AutomatedDomainCards data={data} isLoading={isLoading} />;
}

export default function DeliveriesSection() {
  const { t } = useLanguage();
  const [view, setView] = useState<DeliveriesView>("by-domain");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 w-full gap-2">
        <Button
          variant={view === "by-domain" ? "default" : "outline"}
          size="sm"
          onClick={() => setView("by-domain")}
          className="w-full"
        >
          <Globe className="h-4 w-4 mr-2" />
          {t("rdl.subtab_by_domain")}
        </Button>
        <Button
          variant={view === "history" ? "default" : "outline"}
          size="sm"
          onClick={() => setView("history")}
          className="w-full"
        >
          <Clock className="h-4 w-4 mr-2" />
          {t("rdl.subtab_history")}
        </Button>
      </div>

      {view === "history" ? <ReportDeliveryLog /> : <DomainView />}
    </div>
  );
}
