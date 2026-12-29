-- Desired block state and verified WordPress application are different facts.
-- Existing rows remain unknown; no historical block or expiry is rewritten.
ALTER TABLE public.blocked_ips
  ADD COLUMN IF NOT EXISTS sync_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE public.blocked_ips
  ADD CONSTRAINT blocked_ips_sync_status_check CHECK (sync_status IN ('unknown', 'pending', 'applied'));
COMMENT ON COLUMN public.blocked_ips.sync_status IS
  'unknown: historical/unconfirmed; pending: desired configuration saved; applied: WordPress persistence acknowledged';
-- Existing RLS and grants are unchanged.
