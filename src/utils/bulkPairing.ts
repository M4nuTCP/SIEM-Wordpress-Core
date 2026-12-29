import { supabase } from "@/integrations/supabase/client";

export type BulkPairingBatch = {
  id: string;
  user_id: string;
  organization_id?: string | null;
  name: string;
  key_preview: string;
  max_sites: number;
  expires_at: string;
  allowed_domains: string[];
  template_id?: string | null;
  status: "active" | "revoked" | "expired";
  created_at: string;
  updated_at: string;
};

export type BulkPairingAttempt = {
  id: string;
  batch_id: string;
  site_id?: string | null;
  domain: string;
  status: "connected" | "skipped" | "error";
  error_code?: string | null;
  message?: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type BulkPairingCapacity = {
  requested_max_sites: number;
  max_sites: number;
  current_domains: number;
  remaining_domains: number;
  max_domains: number;
};

async function invokeBulkPairing(body: Record<string, unknown>) {
  const session = await supabase.auth.getSession();
  const accessToken = session.data.session?.access_token;
  const { data, error } = await supabase.functions.invoke("bulk-pairing", {
    body,
    headers: accessToken ? { Authorization: "Bearer " + accessToken } : {},
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.message || data?.error || "bulk_pairing_failed");
  return data;
}

export async function listBulkPairing(): Promise<{
  batches: BulkPairingBatch[];
  attempts: BulkPairingAttempt[];
}> {
  const data = await invokeBulkPairing({ action: "list" });
  return {
    batches: (data.batches || []) as BulkPairingBatch[],
    attempts: (data.attempts || []) as BulkPairingAttempt[],
  };
}

export async function createBulkPairing(input: {
  name: string;
  max_sites: number;
  expires_in_hours: number;
  allowed_domains: string[];
  template_id?: string | null;
}): Promise<{
  batch: BulkPairingBatch;
  pairing_key: string;
  capacity?: BulkPairingCapacity;
}> {
  const data = await invokeBulkPairing({ action: "create", ...input });
  return {
    batch: data.batch as BulkPairingBatch,
    pairing_key: data.pairing_key as string,
    capacity: data.capacity as BulkPairingCapacity | undefined,
  };
}

export async function revokeBulkPairing(batchId: string): Promise<void> {
  await invokeBulkPairing({ action: "revoke", batch_id: batchId });
}
