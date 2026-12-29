import { supabase } from "@/integrations/supabase/client";

export interface SmtpAccountOption {
  id: string;
  organization_id: string;
  label: string;
  host: string;
  port: number;
  encryption: string;
  username: string | null;
  from_email: string;
  from_name: string | null;
  last_test_at: string | null;
  last_test_success: boolean | null;
  created_at: string;
  updated_at: string;
  // null cuando la fila viene del fallback por columnas (sin acceso a password).
  has_password: boolean | null;
}

export async function fetchSmtpAccountOptions(): Promise<SmtpAccountOption[]> {
  // `rpc` usa `this` (this.rest.rpc): hay que llamarlo enlazado al cliente.
  // Sacarlo a una variable suelta lanza un TypeError.
  const rpc = supabase.rpc.bind(supabase) as unknown as (fn: string) => Promise<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
  const { data, error } = await rpc("get_smtp_account_options");
  if (!error) return ((data as SmtpAccountOption[] | null) || []);

  if (error.code !== "PGRST202" && error.message && !error.message.includes("get_smtp_account_options")) {
    throw error;
  }

  const fallback = await supabase
    .from("smtp_accounts")
    .select("id, organization_id, label, host, port, encryption, username, from_email, from_name, last_test_at, last_test_success, created_at, updated_at")
    .order("created_at", { ascending: false });

  if (fallback.error) throw fallback.error;
  return ((fallback.data as Omit<SmtpAccountOption, 'has_password'>[] | null) || [])
    .map((account) => ({ ...account, has_password: null }));
}
