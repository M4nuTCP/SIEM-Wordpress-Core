-- Request rules are independent of the alert-count/IP-block configuration.
-- Only the authenticated Edge endpoint writes this table after site authorization.
CREATE TABLE public.site_request_rules (
  site_id uuid PRIMARY KEY REFERENCES public.sites(id) ON DELETE CASCADE,
  rules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(rules) = 'array' AND jsonb_array_length(rules) <= 50),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  applied_revision integer CHECK (applied_revision >= 0 AND applied_revision <= revision),
  updated_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);
ALTER TABLE public.site_request_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_request_rules FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.site_request_rules TO service_role;

CREATE FUNCTION public.save_site_request_rules(p_site_id uuid, p_rules jsonb, p_expected_revision integer)
RETURNS public.site_request_rules
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE v_result public.site_request_rules;
BEGIN
  IF p_expected_revision IS NULL OR p_expected_revision < 0 OR p_rules IS NULL
     OR jsonb_typeof(p_rules) <> 'array' OR jsonb_array_length(p_rules) > 50
     OR octet_length(p_rules::text) > 65536 THEN
    RAISE EXCEPTION 'Invalid request rules' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.site_request_rules(site_id) VALUES (p_site_id) ON CONFLICT DO NOTHING;
  UPDATE public.site_request_rules SET rules = p_rules, revision = revision + 1, updated_at = now()
  WHERE site_id = p_site_id AND revision = p_expected_revision RETURNING * INTO v_result;
  -- A stale editor is a business conflict, not a serialization failure. Using
  -- 40001 makes PostgREST retry the same stale revision instead of returning it.
  IF NOT FOUND THEN RAISE EXCEPTION 'Request rules changed. Reload before saving.' USING ERRCODE = 'PT409'; END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.save_site_request_rules(uuid, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_site_request_rules(uuid, jsonb, integer) TO service_role;
