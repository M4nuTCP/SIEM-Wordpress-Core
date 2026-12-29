-- Only block identities admit networks. Alert IPs and whitelist stay host-only.
CREATE OR REPLACE FUNCTION public.canonical_block_target(value inet)
RETURNS inet LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE result inet := value; prefix integer := masklen(value);
BEGIN
  IF family(value) = 6 AND host(value)::inet <<= '::ffff:0.0.0.0/96'::inet THEN
    IF prefix < 96 THEN RAISE EXCEPTION 'IPv4-mapped network prefix must be at least 96' USING ERRCODE = '22023'; END IF;
    result := set_masklen('0.0.0.0'::inet + (host(value)::inet - '::ffff:0.0.0.0'::inet), prefix - 96);
  END IF;
  RETURN network(result)::inet;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_block_target_on_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.ip_address := public.canonical_block_target(NEW.ip_address);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.normalize_block_target_on_write() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER normalize_block_target BEFORE INSERT OR UPDATE OF ip_address
ON public.blocked_ips FOR EACH ROW EXECUTE FUNCTION public.normalize_block_target_on_write();
COMMENT ON FUNCTION public.canonical_block_target(inet) IS 'Exact manual block identity; host bits masked, mapped IPv6 collapsed to IPv4. Does not merge overlapping ranges.';
