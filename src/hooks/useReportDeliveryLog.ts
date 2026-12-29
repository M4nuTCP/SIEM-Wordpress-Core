import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { ReportDeliveryEntry } from "@/types/reports";
import i18n from "@/i18n";

export function useReportDeliveryLog() {
  const { user } = useAuth();

  const orgQuery = useQuery({
    queryKey: ["user-org-id", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("organization_id")
        .eq("user_id", user!.id)
        .maybeSingle();
      return data?.organization_id as string | null;
    },
  });

  const organizationId = orgQuery.data;

  const query = useQuery({
    queryKey: ["report-delivery-log", organizationId],
    enabled: !!organizationId,
    queryFn: async (): Promise<ReportDeliveryEntry[]> => {
      const { data, error } = await supabase
        .from("report_delivery_log" as any)
        .select("*")
        .eq("organization_id", organizationId!)
        .order("created_at", { ascending: false })
        .limit(200);

      if (error) throw error;
      return (data as any[]) || [];
    },
  });

  const downloadReport = async (entry: ReportDeliveryEntry) => {
    const params = entry.generation_params;
    if (!params || Object.keys(params).length === 0) {
      throw new Error(i18n.t("report_hook.no_params", { ns: "common" }));
    }

    const { data, error } = await supabase.functions.invoke("render-report", {
      body: {
        user_id: params.user_id,
        template_config: params.template_config,
        dateStart: params.dateRange?.start || params.dateStart,
        dateEnd: params.dateRange?.end || params.dateEnd,
        siteIds: params.sites || params.siteIds,
        clientName: params.clientName,
        filename: params.reportName,
        language: params.language === "en" ? "en" : "es",
        format: entry.report_format === "html" ? "html" : "pdf",
      },
    });

    if (error) throw error;

    const content = data?.content;
    if (!content) throw new Error(i18n.t("report_hook.no_content", { ns: "common" }));

    const format = entry.report_format || "pdf";
    const mimeType = format === "pdf" ? "application/pdf" : "text/html";
    const byteCharacters = atob(content);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type: mimeType });

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(entry.report_name || i18n.t("report_hook.file_name", { ns: "common" })).replace(/[^a-zA-Z0-9\-_áéíóúñÁÉÍÓÚÑ ]/g, "-")}.${format === "pdf" ? "pdf" : "html"}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return {
    deliveries: query.data || [],
    isLoading: orgQuery.isLoading || query.isLoading,
    error: query.error,
    downloadReport,
  };
}
