-- Organization allow-list is inherited, never copied into the site's local list.
CREATE SEQUENCE public.organization_whitelist_revision_seq;
CREATE TABLE public.organization_whitelist_policies (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT nextval('public.organization_whitelist_revision_seq'),
  entries jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.organization_whitelist_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_whitelist_policies FROM anon, authenticated;
GRANT SELECT ON public.organization_whitelist_policies TO authenticated;
GRANT ALL ON public.organization_whitelist_policies TO service_role;
GRANT USAGE, SELECT ON public.organization_whitelist_revision_seq TO service_role;
REVOKE ALL ON public.organization_whitelist_revision_seq FROM PUBLIC, anon, authenticated;
CREATE POLICY org_whitelist_read ON public.organization_whitelist_policies FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

CREATE FUNCTION public.validate_org_whitelist(p_entries jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE item jsonb; address inet; result jsonb := '[]'; seen text[] := '{}';
BEGIN
  IF jsonb_typeof(p_entries) <> 'array' OR p_entries IS NULL OR jsonb_array_length(p_entries) > 200 THEN
    RAISE EXCEPTION 'Invalid whitelist' USING ERRCODE = '22023';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
    IF jsonb_typeof(item->'ip') <> 'string' OR coalesce(item->>'ip','') = '' OR position('/' in item->>'ip') > 0 THEN
      RAISE EXCEPTION 'Expected an individual IP address' USING ERRCODE = '22023';
    END IF;
    address := (item->>'ip')::inet;
    IF host(address) = ANY(seen) THEN CONTINUE; END IF;
    seen := array_append(seen, host(address));
    result := result || jsonb_build_array(jsonb_build_object('ip', host(address), 'description', left(coalesce(item->>'description',''),240)));
  END LOOP;
  RETURN result;
END $$;

CREATE FUNCTION public.refresh_org_whitelist_policy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE org uuid; entries jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN org := OLD.organization_id; entries := '[]';
  ELSE org := NEW.organization_id; entries := public.validate_org_whitelist(NEW.setting_value); END IF;
  -- Organization cascade deletion needs no new policy row.
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = org) THEN
    INSERT INTO public.organization_whitelist_policies(organization_id, entries) VALUES (org, entries)
    ON CONFLICT (organization_id) DO UPDATE SET entries = excluded.entries,
      revision = nextval('public.organization_whitelist_revision_seq'), updated_at = now();
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER org_whitelist_change AFTER INSERT OR UPDATE OF setting_value ON public.organization_settings
FOR EACH ROW WHEN (NEW.setting_key = 'global_whitelist_ips') EXECUTE FUNCTION public.refresh_org_whitelist_policy();
CREATE TRIGGER org_whitelist_delete AFTER DELETE ON public.organization_settings
FOR EACH ROW WHEN (OLD.setting_key = 'global_whitelist_ips') EXECUTE FUNCTION public.refresh_org_whitelist_policy();

-- Preserve old domain copies: provenance cannot be inferred safely.
INSERT INTO public.organization_whitelist_policies(organization_id, entries)
SELECT organization_id, public.validate_org_whitelist(setting_value) FROM public.organization_settings
WHERE setting_key = 'global_whitelist_ips';

CREATE FUNCTION public.save_organization_whitelist(p_entries jsonb, p_expected_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE org uuid := public.current_user_org_id(); current_revision bigint; result jsonb;
BEGIN
  IF org IS NULL OR NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('org-whitelist:' || org::text,0));
  SELECT revision INTO current_revision FROM public.organization_whitelist_policies WHERE organization_id = org;
  IF p_expected_revision IS DISTINCT FROM coalesce(current_revision,0) THEN RAISE EXCEPTION 'Reload configuration' USING ERRCODE = 'PT409'; END IF;
  INSERT INTO public.organization_settings(organization_id,setting_key,setting_value)
    VALUES (org,'global_whitelist_ips',public.validate_org_whitelist(p_entries))
    ON CONFLICT (organization_id,setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = now();
  SELECT to_jsonb(p) INTO result FROM public.organization_whitelist_policies p WHERE organization_id = org;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.save_organization_whitelist(jsonb,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_organization_whitelist(jsonb,bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.refresh_org_whitelist_policy() FROM PUBLIC, anon, authenticated;

-- Keep this security-sensitive setting admin-only, whatever the policies of
-- organization_settings allow.
CREATE FUNCTION public.guard_org_whitelist_setting() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF (TG_OP <> 'DELETE' AND NEW.setting_key='global_whitelist_ips')
    OR (TG_OP <> 'INSERT' AND OLD.setting_key='global_whitelist_ips') THEN
    IF auth.role()='authenticated' AND NOT public.is_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501';
    END IF;
    IF TG_OP='UPDATE' AND (NEW.setting_key IS DISTINCT FROM OLD.setting_key OR NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
      RAISE EXCEPTION 'Whitelist identity cannot be changed' USING ERRCODE='22023';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER guard_org_whitelist_setting BEFORE INSERT OR UPDATE OR DELETE ON public.organization_settings
FOR EACH ROW EXECUTE FUNCTION public.guard_org_whitelist_setting();
REVOKE ALL ON FUNCTION public.guard_org_whitelist_setting() FROM PUBLIC,anon,authenticated;

-- A browser may read receipts, but only the backend can record WordPress ACKs.
CREATE FUNCTION public.guard_org_whitelist_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role() IN ('anon','authenticated') AND (
    (TG_OP <> 'DELETE' AND NEW.config_key='organization_whitelist_ack') OR
    (TG_OP <> 'INSERT' AND OLD.config_key='organization_whitelist_ack')) THEN
    RAISE EXCEPTION 'Receipt is managed by the server' USING ERRCODE='42501';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER guard_org_whitelist_receipt BEFORE INSERT OR UPDATE ON public.site_configurations
FOR EACH ROW EXECUTE FUNCTION public.guard_org_whitelist_receipt();
REVOKE ALL ON FUNCTION public.guard_org_whitelist_receipt() FROM PUBLIC,anon,authenticated;
