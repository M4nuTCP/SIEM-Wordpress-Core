import { supabase } from "@/integrations/supabase/client";

class ReportService {
  // Download existing report without creating new database entry
  async downloadExistingReport(reportId: string): Promise<any> {
    const { data, error } = await supabase.functions.invoke('download-report', {
      body: { reportId }
    });

    if (error) {
      console.error('Report download error:', error);
      throw new Error(`Failed to download report: ${error.message}`);
    }

    return data;
  }
}

export const reportService = new ReportService();
