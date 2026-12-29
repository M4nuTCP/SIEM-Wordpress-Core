

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";






COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "public";






CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE TYPE "public"."app_role" AS ENUM (
    'admin',
    'user',
    'siem_manager'
);


ALTER TYPE "public"."app_role" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_organization_summaries"() RETURNS TABLE("organization_id" "uuid", "organization_name" "text", "siem_id" "text", "created_at" timestamp with time zone, "member_count" bigint, "domain_count" bigint, "active_domain_count" bigint, "subscription_status" "text", "tier_code" "text", "tier_name" "text", "max_domains" integer, "monthly_cost" numeric, "subscription_owner_email" "text")
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  WITH org_members AS (
    SELECT
      p.organization_id,
      p.user_id,
      p.email,
      p.created_at
    FROM public.profiles p
    WHERE p.organization_id IS NOT NULL
      AND p.is_demo = false
  ),
  member_counts AS (
    SELECT organization_id, count(*)::bigint AS member_count
    FROM org_members
    GROUP BY organization_id
  ),
  domain_counts AS (
    SELECT
      om.organization_id,
      count(s.id)::bigint AS domain_count,
      count(s.id) FILTER (WHERE s.status = 'active')::bigint AS active_domain_count
    FROM org_members om
    LEFT JOIN public.sites s
      ON s.user_id = om.user_id
      AND s.is_demo = false
    GROUP BY om.organization_id
  ),
  subscription_rows AS (
    SELECT DISTINCT ON (om.organization_id)
      om.organization_id,
      us.subscription_status,
      mt.tier_code,
      mt.tier_name,
      us.max_domains,
      us.monthly_cost,
      om.email AS subscription_owner_email
    FROM org_members om
    JOIN public.user_subscriptions us
      ON us.user_id = om.user_id
    LEFT JOIN public.membership_tiers mt
      ON mt.id = us.membership_tier_id
    ORDER BY
      om.organization_id,
      CASE WHEN us.subscription_status = 'active' THEN 0 ELSE 1 END,
      us.updated_at DESC NULLS LAST,
      om.created_at ASC
  )
  SELECT
    o.id AS organization_id,
    o.name AS organization_name,
    o.siem_id,
    o.created_at,
    COALESCE(mc.member_count, 0) AS member_count,
    COALESCE(dc.domain_count, 0) AS domain_count,
    COALESCE(dc.active_domain_count, 0) AS active_domain_count,
    sr.subscription_status,
    sr.tier_code,
    sr.tier_name,
    sr.max_domains,
    sr.monthly_cost,
    sr.subscription_owner_email
  FROM public.organizations o
  LEFT JOIN member_counts mc ON mc.organization_id = o.id
  LEFT JOIN domain_counts dc ON dc.organization_id = o.id
  LEFT JOIN subscription_rows sr ON sr.organization_id = o.id
  WHERE COALESCE(mc.member_count, 0) > 0
  ORDER BY o.created_at DESC;
$$;


ALTER FUNCTION "public"."admin_organization_summaries"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_scheduled_domain_changes"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_change_record RECORD;
  v_results JSONB := '[]'::JSONB;
  v_target_tier RECORD;
  v_deactivated_count INT;
  v_reactivated_count INT;
  v_domains_to_deactivate UUID[];
  v_domains_to_reactivate UUID[];
  v_current_max_domains INT;
  v_is_upgrade BOOLEAN;
  v_keep_ids JSONB;
  v_keep_domain_ids UUID[];
BEGIN
  FOR v_change_record IN
    SELECT *
    FROM scheduled_plan_changes
    WHERE status = 'scheduled'
      AND effective_on <= NOW()
    ORDER BY effective_on ASC
  LOOP
    SELECT *
    INTO v_target_tier
    FROM membership_tiers
    WHERE tier_code = v_change_record.target_tier_code;

    IF v_target_tier IS NULL THEN
      UPDATE scheduled_plan_changes
      SET status = 'failed',
          updated_at = NOW()
      WHERE id = v_change_record.id;
      
      v_results := v_results || jsonb_build_object(
        'change_id', v_change_record.id,
        'status', 'failed',
        'error', 'Target tier not found'
      );
      CONTINUE;
    END IF;

    SELECT max_domains
    INTO v_current_max_domains
    FROM user_subscriptions
    WHERE user_id = v_change_record.user_id;

    v_is_upgrade := v_change_record.target_domains > COALESCE(v_current_max_domains, 1);

    IF v_is_upgrade THEN
      SELECT array_agg(id)
      INTO v_domains_to_reactivate
      FROM (
        SELECT id
        FROM sites
        WHERE user_id = v_change_record.user_id
          AND status = 'inactive'
        ORDER BY updated_at DESC
        LIMIT (v_change_record.target_domains - COALESCE(v_current_max_domains, 1))
      ) subq;

      IF v_domains_to_reactivate IS NOT NULL THEN
        UPDATE sites
        SET status = 'pending',
            updated_at = NOW()
        WHERE id = ANY(v_domains_to_reactivate);
        
        GET DIAGNOSTICS v_reactivated_count = ROW_COUNT;
      ELSE
        v_reactivated_count := 0;
      END IF;

      v_deactivated_count := 0;
    ELSE
      v_keep_ids := v_change_record.keep_domain_ids;
      
      IF v_keep_ids IS NOT NULL THEN
        SELECT array_agg((value::text)::UUID)
        INTO v_keep_domain_ids
        FROM jsonb_array_elements(v_keep_ids);
      END IF;

      SELECT array_agg(id)
      INTO v_domains_to_deactivate
      FROM sites
      WHERE user_id = v_change_record.user_id
        AND status = 'active'
        AND (v_keep_domain_ids IS NULL OR id <> ALL(v_keep_domain_ids));

      IF v_domains_to_deactivate IS NOT NULL THEN
        UPDATE sites
        SET status = 'inactive',
            inactive_reason = 'plan_downgrade',
            updated_at = NOW(),
            unpaired_at = NOW(),
            unpair_reason = format('Plan downgrade to %s (%s domains)', 
              v_target_tier.tier_name, 
              v_change_record.target_domains)
        WHERE id = ANY(v_domains_to_deactivate);
        
        GET DIAGNOSTICS v_deactivated_count = ROW_COUNT;
      ELSE
        v_deactivated_count := 0;
      END IF;

      v_reactivated_count := 0;
    END IF;

    UPDATE user_subscriptions
    SET membership_tier_id = v_target_tier.id,
        max_domains = v_change_record.target_domains,
        subscription_status = CASE 
          WHEN v_change_record.target_tier_code = 'tier0' THEN 'active'
          ELSE subscription_status
        END,
        updated_at = NOW()
    WHERE user_id = v_change_record.user_id;

    UPDATE scheduled_plan_changes
    SET status = 'applied',
        updated_at = NOW()
    WHERE id = v_change_record.id;

    v_results := v_results || jsonb_build_object(
      'change_id', v_change_record.id,
      'user_id', v_change_record.user_id,
      'status', 'applied',
      'target_tier', v_target_tier.tier_code,
      'domains_deactivated', v_deactivated_count,
      'domains_reactivated', v_reactivated_count
    );
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'success',
    'processed_count', jsonb_array_length(v_results),
    'results', v_results
  );
END;
$$;


ALTER FUNCTION "public"."apply_scheduled_domain_changes"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."batch_upsert_ip_reputation"("p_org_id" "uuid", "p_ip" "text", "p_total" integer, "p_site_ids" "uuid"[], "p_domains" "text"[], "p_event_types" "text"[], "p_critical" integer, "p_high" integer, "p_medium" integer, "p_low" integer, "p_first_seen" timestamp with time zone, "p_last_seen" timestamp with time zone) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF p_org_id IS NULL OR nullif(p_ip, '') IS NULL OR coalesce(p_total, 0) <= 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.ip_reputation (
    organization_id,
    ip_address,
    total_alerts,
    sites_affected,
    site_ids,
    domains,
    event_types,
    alerts_critical,
    alerts_high,
    alerts_medium,
    alerts_low,
    first_seen_at,
    last_seen_at
  )
  VALUES (
    p_org_id,
    p_ip,
    p_total,
    coalesce(cardinality(p_site_ids), 0),
    coalesce(p_site_ids, '{}'::uuid[]),
    coalesce(p_domains, '{}'::text[]),
    coalesce(p_event_types, '{}'::text[]),
    coalesce(p_critical, 0),
    coalesce(p_high, 0),
    coalesce(p_medium, 0),
    coalesce(p_low, 0),
    p_first_seen,
    p_last_seen
  )
  ON CONFLICT (organization_id, ip_address) DO UPDATE SET
    total_alerts = public.ip_reputation.total_alerts + excluded.total_alerts,
    site_ids = (
      SELECT array_agg(DISTINCT site_id)
      FROM unnest(public.ip_reputation.site_ids || excluded.site_ids) AS site_id
    ),
    domains = (
      SELECT array_agg(DISTINCT domain)
      FROM unnest(public.ip_reputation.domains || excluded.domains) AS domain
    ),
    event_types = (
      SELECT array_agg(DISTINCT event_type)
      FROM unnest(public.ip_reputation.event_types || excluded.event_types) AS event_type
    ),
    alerts_critical = public.ip_reputation.alerts_critical + excluded.alerts_critical,
    alerts_high = public.ip_reputation.alerts_high + excluded.alerts_high,
    alerts_medium = public.ip_reputation.alerts_medium + excluded.alerts_medium,
    alerts_low = public.ip_reputation.alerts_low + excluded.alerts_low,
    first_seen_at = LEAST(public.ip_reputation.first_seen_at, excluded.first_seen_at),
    last_seen_at = GREATEST(public.ip_reputation.last_seen_at, excluded.last_seen_at),
    updated_at = now();

  UPDATE public.ip_reputation
  SET sites_affected = coalesce(cardinality(site_ids), 0)
  WHERE organization_id = p_org_id
    AND ip_address = p_ip;
END;
$$;


ALTER FUNCTION "public"."batch_upsert_ip_reputation"("p_org_id" "uuid", "p_ip" "text", "p_total" integer, "p_site_ids" "uuid"[], "p_domains" "text"[], "p_event_types" "text"[], "p_critical" integer, "p_high" integer, "p_medium" integer, "p_low" integer, "p_first_seen" timestamp with time zone, "p_last_seen" timestamp with time zone) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."batch_upsert_ip_reputation"("p_org_id" "uuid", "p_ip" "text", "p_total" integer, "p_site_ids" "uuid"[], "p_domains" "text"[], "p_event_types" "text"[], "p_critical" integer, "p_high" integer, "p_medium" integer, "p_low" integer, "p_first_seen" timestamp with time zone, "p_last_seen" timestamp with time zone) IS 'Aggregates IP reputation updates in batches so alerts do not write reputation counters one row at a time.';



CREATE OR REPLACE FUNCTION "public"."calculate_domain_pricing"("domain_count" integer) RETURNS TABLE("total_cost" numeric, "tier_breakdown" "jsonb")
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
    running_total DECIMAL(10,2) := 0.00;
    tier_record RECORD;
    breakdown JSONB := '[]'::JSONB;
    domains_processed INTEGER := 0;
    domains_in_tier INTEGER;
BEGIN
    -- Loop through pricing tiers in order
    FOR tier_record IN 
        SELECT * FROM public.pricing_tiers 
        ORDER BY min_domains ASC
    LOOP
        -- Exit if we've processed all domains
        EXIT WHEN domains_processed >= domain_count;
        
        -- Skip if this tier starts after our total domain count
        CONTINUE WHEN tier_record.min_domains > domain_count;
        
        -- Calculate how many domains belong to this tier
        domains_in_tier := LEAST(
            domain_count - domains_processed,  -- Remaining domains to process
            tier_record.max_domains - GREATEST(tier_record.min_domains, domains_processed + 1) + 1  -- Available slots in this tier
        );
        
        -- Only process if there are domains for this tier
        IF domains_in_tier > 0 THEN
            -- Add to breakdown
            breakdown := breakdown || jsonb_build_object(
                'tier_name', tier_record.tier_name,
                'domains_count', domains_in_tier,
                'price_per_domain', tier_record.price_per_domain,
                'tier_total', domains_in_tier * tier_record.price_per_domain
            );
            
            -- Add to running total
            running_total := running_total + (domains_in_tier * tier_record.price_per_domain);
            
            -- Update domains processed
            domains_processed := domains_processed + domains_in_tier;
        END IF;
    END LOOP;
    
    RETURN QUERY SELECT running_total, breakdown;
END;
$$;


ALTER FUNCTION "public"."calculate_domain_pricing"("domain_count" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."calculate_subscription_cost"("_user_id" "uuid", "_target_domains" integer DEFAULT NULL::integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  subscription RECORD;
  domain_count INTEGER;
  pricing_result RECORD;
  total_cost DECIMAL(10,2);
BEGIN
  -- Obtener suscripción y tier
  SELECT us.*, mt.tier_code, mt.tier_name, mt.tier_level, 
         mt.max_domains, mt.max_reports, mt.alert_retention_days, mt.base_price
  INTO subscription
  FROM user_subscriptions us
  JOIN membership_tiers mt ON mt.id = us.membership_tier_id
  WHERE us.user_id = _user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Subscription not found');
  END IF;

  -- Usar target_domains o active_domains
  domain_count := COALESCE(_target_domains, subscription.active_domains);

  -- Calcular costo de dominios usando la función existente
  SELECT * INTO pricing_result FROM calculate_domain_pricing(domain_count);

  -- Calcular costo total (base_price del tier + costo de dominios)
  total_cost := subscription.base_price + pricing_result.total_cost;

  RETURN jsonb_build_object(
    'tier_code', subscription.tier_code,
    'tier_name', subscription.tier_name,
    'tier_level', subscription.tier_level,
    'base_price', subscription.base_price,
    'domain_count', domain_count,
    'domain_cost', pricing_result.total_cost,
    'tier_breakdown', pricing_result.tier_breakdown,
    'total_cost', total_cost,
    'formatted_cost', '€' || ROUND(total_cost, 2)::TEXT,
    'limits', jsonb_build_object(
      'max_domains', subscription.max_domains,
      'max_reports', subscription.max_reports,
      'alert_retention_days', subscription.alert_retention_days
    )
  );
END;
$$;


ALTER FUNCTION "public"."calculate_subscription_cost"("_user_id" "uuid", "_target_domains" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."calculate_tier_domain_pricing"("p_tier_code" "text", "p_domain_count" integer) RETURNS TABLE("total_cost" numeric, "tier_breakdown" "jsonb")
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  running_total DECIMAL(10,2) := 0.00;
  tier_record RECORD;
  breakdown JSONB := '[]'::JSONB;
  domains_processed INTEGER := 0;
  domains_in_tier INTEGER;
  tier_id uuid;
BEGIN
  -- Get membership tier ID
  SELECT id INTO tier_id FROM public.membership_tiers WHERE tier_code = p_tier_code;
  
  IF tier_id IS NULL THEN
    RAISE EXCEPTION 'Invalid tier code: %', p_tier_code;
  END IF;
  
  -- Loop through pricing tiers for this membership tier
  FOR tier_record IN 
    SELECT * FROM public.tier_domain_pricing 
    WHERE membership_tier_id = tier_id
    ORDER BY min_domains ASC
  LOOP
    -- Exit if we've processed all domains
    EXIT WHEN domains_processed >= p_domain_count;
    
    -- Skip if this tier starts after our total domain count
    CONTINUE WHEN tier_record.min_domains > p_domain_count;
    
    -- Calculate how many domains belong to this tier
    domains_in_tier := LEAST(
      p_domain_count - domains_processed,
      tier_record.max_domains - GREATEST(tier_record.min_domains, domains_processed + 1) + 1
    );
    
    -- Only process if there are domains for this tier
    IF domains_in_tier > 0 THEN
      -- Add to breakdown
      breakdown := breakdown || jsonb_build_object(
        'range', tier_record.min_domains || '-' || tier_record.max_domains,
        'domains_count', domains_in_tier,
        'price_per_domain', tier_record.price_per_domain,
        'tier_total', domains_in_tier * tier_record.price_per_domain
      );
      
      -- Add to running total
      running_total := running_total + (domains_in_tier * tier_record.price_per_domain);
      
      -- Update domains processed
      domains_processed := domains_processed + domains_in_tier;
    END IF;
  END LOOP;
  
  RETURN QUERY SELECT running_total, breakdown;
END;
$$;


ALTER FUNCTION "public"."calculate_tier_domain_pricing"("p_tier_code" "text", "p_domain_count" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_manage_siem"("_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    SELECT public.is_admin(_user_id) OR public.is_siem_manager(_user_id)
$$;


ALTER FUNCTION "public"."can_manage_siem"("_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_alerts_by_retention"() RETURNS TABLE("tier_code" "text", "users_affected" integer, "alerts_deleted" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_tier_code text;
  v_retention_days integer;
  v_users_processed integer;
  v_deleted integer;
BEGIN
  FOR v_tier_code, v_retention_days IN
    SELECT mt.tier_code, mt.alert_retention_days
    FROM public.membership_tiers mt
    WHERE mt.is_active = true
    ORDER BY mt.tier_level ASC
  LOOP
    SELECT count(DISTINCT us.user_id)
    INTO v_users_processed
    FROM public.user_subscriptions us
    JOIN public.profiles p ON p.user_id = us.user_id
    WHERE us.membership_tier_id = (
      SELECT mt.id FROM public.membership_tiers mt WHERE mt.tier_code = v_tier_code
    )
    AND p.is_demo = false;

    WITH expired AS (
      SELECT a.ctid
      FROM public.alerts a
      WHERE a.site_id IN (
        SELECT s.id
        FROM public.sites s
        JOIN public.user_subscriptions us ON us.user_id = s.user_id
        JOIN public.profiles p ON p.user_id = s.user_id
        WHERE us.membership_tier_id = (
          SELECT mt.id FROM public.membership_tiers mt WHERE mt.tier_code = v_tier_code
        )
        AND s.is_demo = false
        AND p.is_demo = false
      )
      AND a.created_at < now() - (v_retention_days || ' days')::interval
      ORDER BY a.created_at
      LIMIT 5000
    ),
    deleted AS (
      DELETE FROM public.alerts a
      USING expired e
      WHERE a.ctid = e.ctid
      RETURNING 1
    )
    SELECT count(*) INTO v_deleted FROM deleted;

    IF v_deleted > 0 THEN
      INSERT INTO public.system_activity_log (activity_type, description, metadata)
      VALUES (
        'alerts_retention_cleanup',
        'Limpieza automatica de alertas por retencion del tier',
        jsonb_build_object(
          'tier_code', v_tier_code,
          'retention_days', v_retention_days,
          'users_affected', v_users_processed,
          'alerts_deleted', v_deleted,
          'excluded_demo', true,
          'batch_limited', true,
          'executed_at', now()
        )
      );
    END IF;

    tier_code := v_tier_code;
    users_affected := v_users_processed;
    alerts_deleted := v_deleted;
    RETURN NEXT;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."cleanup_alerts_by_retention"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_alerts_by_retention"() IS 'Deletes expired alerts by tier in bounded batches to preserve retention behavior while reducing Disk IO spikes.';



CREATE OR REPLACE FUNCTION "public"."cleanup_expired_backups"() RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- Mark expired backups as failed and log cleanup
  UPDATE public.backup_jobs 
  SET status = 'expired',
      completed_at = now()
  WHERE expires_at < now() 
    AND status IN ('pending', 'running', 'completed');
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_backups"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_expired_close_requests"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
DECLARE
  expired_count integer := 0;
  rec record;
BEGIN
  FOR rec IN
    SELECT cr.id AS req_id, cr.conversation_id
    FROM public.support_close_requests cr
    JOIN public.support_conversations c ON c.id = cr.conversation_id
    WHERE cr.status = 'pending'
      AND cr.expires_at < now()
      AND c.status <> 'resolved'
  LOOP
    UPDATE public.support_close_requests
      SET status = 'expired', resolved_at = now()
      WHERE id = rec.req_id;

    UPDATE public.support_conversations
      SET status = 'resolved', closed_at = now(), closed_by = 'admin'
      WHERE id = rec.conversation_id;

    INSERT INTO public.support_messages (
      conversation_id, sender_type, sender_user_id,
      body, attachments, is_auto, message_type
    ) VALUES (
      rec.conversation_id, 'admin', NULL,
      'La conversacion se ha cerrado automaticamente al no recibir respuesta en 48 horas. Si necesitas mas ayuda puedes abrir un nuevo ticket.',
      '[]'::jsonb, true, 'text'
    );

    expired_count := expired_count + 1;
  END LOOP;
  RETURN expired_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_close_requests"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_expired_dedup_cache"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_deleted integer := 0;
BEGIN
  WITH expired AS (
    SELECT ctid
    FROM public.alert_dedup_cache
    WHERE expires_at < now()
    ORDER BY expires_at
    LIMIT 5000
  ),
  deleted AS (
    DELETE FROM public.alert_dedup_cache d
    USING expired e
    WHERE d.ctid = e.ctid
    RETURNING 1
  )
  SELECT count(*) INTO v_deleted FROM deleted;

  RETURN v_deleted;
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_dedup_cache"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_expired_dedup_cache"() IS 'Deletes expired alert deduplication cache rows in bounded batches to reduce WAL/checkpoint spikes.';



CREATE OR REPLACE FUNCTION "public"."cleanup_expired_ip_blocks"() RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  cleanup_count INTEGER;
BEGIN
  UPDATE public.blocked_ips 
  SET is_active = false,
      updated_at = now()
  WHERE is_active = true 
    AND expires_at IS NOT NULL 
    AND expires_at < now();
  
  GET DIAGNOSTICS cleanup_count = ROW_COUNT;
  RETURN cleanup_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_ip_blocks"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_expired_pilot_sessions"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  cleanup_count INTEGER;
BEGIN
  DELETE FROM public.pilot_access_sessions 
  WHERE expires_at < now();
  
  GET DIAGNOSTICS cleanup_count = ROW_COUNT;
  
  INSERT INTO public.system_activity_log (activity_type, description, metadata)
  VALUES (
    'pilot_sessions_cleanup',
    'Limpieza automática de sesiones piloto expiradas',
    jsonb_build_object(
      'sessions_deleted', cleanup_count,
      'executed_at', now()
    )
  );
  
  RETURN cleanup_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_pilot_sessions"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_expired_silences"() RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  cleanup_count INTEGER;
BEGIN
  DELETE FROM public.alert_silences 
  WHERE expires_at IS NOT NULL 
    AND expires_at < now();
  
  GET DIAGNOSTICS cleanup_count = ROW_COUNT;
  RETURN cleanup_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_silences"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_ip_reputation_stale"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  cleanup_count INTEGER;
BEGIN
  -- Delete IP reputation entries where last_seen_at exceeds the max retention (200 days)
  DELETE FROM public.ip_reputation
  WHERE last_seen_at < NOW() - INTERVAL '200 days';

  GET DIAGNOSTICS cleanup_count = ROW_COUNT;

  IF cleanup_count > 0 THEN
    INSERT INTO public.system_activity_log (activity_type, description, metadata)
    VALUES (
      'ip_reputation_cleanup',
      format('Limpieza de %s entradas de reputación IP obsoletas', cleanup_count),
      jsonb_build_object('entries_deleted', cleanup_count, 'executed_at', NOW())
    );
  END IF;

  RETURN cleanup_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_ip_reputation_stale"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_old_audit_logs"() RETURNS TABLE("security_audit_deleted" integer, "token_audit_deleted" integer, "api_usage_deleted" integer, "system_activity_deleted" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  sec_count INTEGER;
  token_count INTEGER;
  api_count INTEGER;
  sys_count INTEGER;
BEGIN
  -- Security audit logs: mantener 90 días
  DELETE FROM public.security_audit_log 
  WHERE created_at < NOW() - INTERVAL '90 days';
  GET DIAGNOSTICS sec_count = ROW_COUNT;
  
  -- Token audit: mantener 90 días
  DELETE FROM public.token_audit 
  WHERE created_at < NOW() - INTERVAL '90 days';
  GET DIAGNOSTICS token_count = ROW_COUNT;
  
  -- API usage logs: mantener 30 días
  DELETE FROM public.api_usage_logs 
  WHERE created_at < NOW() - INTERVAL '30 days';
  GET DIAGNOSTICS api_count = ROW_COUNT;
  
  -- System activity log: mantener 60 días
  -- NOTA: Esta tabla se limpia a sí misma, por eso dejamos más retención
  DELETE FROM public.system_activity_log 
  WHERE created_at < NOW() - INTERVAL '60 days'
    AND activity_type NOT IN ('heartbeat_cleanup', 'audit_logs_cleanup'); -- Preservar logs de cleanup
  GET DIAGNOSTICS sys_count = ROW_COUNT;
  
  -- Log del cleanup (este se preservará por el filtro de arriba)
  INSERT INTO public.system_activity_log (activity_type, description, metadata)
  VALUES (
    'audit_logs_cleanup',
    'Limpieza automática de logs de auditoría',
    jsonb_build_object(
      'security_audit_deleted', sec_count,
      'token_audit_deleted', token_count,
      'api_usage_deleted', api_count,
      'system_activity_deleted', sys_count,
      'executed_at', NOW()
    )
  );
  
  RETURN QUERY SELECT sec_count, token_count, api_count, sys_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_old_audit_logs"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_old_audit_logs"() IS 'Limpia logs de auditoría antiguos: security_audit_log (90d), token_audit (90d), api_usage_logs (30d), system_activity_log (60d).';



CREATE OR REPLACE FUNCTION "public"."cleanup_old_heartbeats"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_deleted integer := 0;
BEGIN
  WITH expired AS (
    SELECT h.ctid
    FROM public.heartbeats h
    JOIN public.sites s ON s.id = h.site_id
    WHERE s.is_demo = false
      AND h.created_at < now() - interval '7 days'
    ORDER BY h.created_at
    LIMIT 5000
  ),
  deleted AS (
    DELETE FROM public.heartbeats h
    USING expired e
    WHERE h.ctid = e.ctid
    RETURNING 1
  )
  SELECT count(*) INTO v_deleted FROM deleted;

  IF v_deleted > 0 THEN
    INSERT INTO public.system_activity_log (activity_type, description, metadata)
    VALUES (
      'heartbeat_cleanup',
      'Limpieza automatica de heartbeats antiguos',
      jsonb_build_object(
        'entries_deleted', v_deleted,
        'retention_days', 7,
        'excluded_demo', true,
        'batch_limited', true,
        'executed_at', now()
      )
    );
  END IF;

  RETURN v_deleted;
END;
$$;


ALTER FUNCTION "public"."cleanup_old_heartbeats"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_old_heartbeats"() IS 'Limpia heartbeats antiguos de sitios reales en lotes de hasta 5000 filas. Preserva sites.last_heartbeat y datos demo.';



CREATE OR REPLACE FUNCTION "public"."cleanup_old_login_attempts"() RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  cleanup_count INTEGER;
BEGIN
  -- Eliminar intentos mayores a 24 horas
  DELETE FROM public.login_attempts 
  WHERE created_at < now() - INTERVAL '24 hours';
  
  GET DIAGNOSTICS cleanup_count = ROW_COUNT;
  RETURN cleanup_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_old_login_attempts"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_old_system_activity_log"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_deleted integer := 0;
BEGIN
  WITH expired AS (
    SELECT ctid
    FROM public.system_activity_log
    WHERE created_at < now() - interval '60 days'
    ORDER BY created_at
    LIMIT 5000
  ),
  deleted AS (
    DELETE FROM public.system_activity_log l
    USING expired e
    WHERE l.ctid = e.ctid
    RETURNING 1
  )
  SELECT count(*) INTO v_deleted FROM deleted;

  RETURN v_deleted;
END;
$$;


ALTER FUNCTION "public"."cleanup_old_system_activity_log"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_old_system_activity_log"() IS 'Deletes old system activity log rows in bounded batches to reduce Disk IO spikes.';



CREATE OR REPLACE FUNCTION "public"."cleanup_orphan_support_attachments"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog', 'public', 'storage'
    AS $$
DECLARE
  deleted_count integer := 0;
BEGIN
  WITH orphans AS (
    SELECT o.name
    FROM storage.objects o
    LEFT JOIN public.support_conversations c
      ON c.id = public.support_attachment_conv_id(o.name)
    WHERE o.bucket_id = 'support-attachments'
      AND c.id IS NULL
      AND o.created_at < now() - interval '1 day'
  ), deleted AS (
    DELETE FROM storage.objects
    WHERE bucket_id = 'support-attachments'
      AND name IN (SELECT name FROM orphans)
    RETURNING 1
  )
  SELECT COUNT(*)::integer INTO deleted_count FROM deleted;

  RETURN deleted_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_orphan_support_attachments"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_orphan_support_attachments"() IS 'Borra archivos del bucket support-attachments cuyo conversation_id ya no existe (huerfanos). Programado mensual via pg_cron.';



CREATE OR REPLACE FUNCTION "public"."cleanup_reports_by_limit"("_user_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  max_reports_limit integer;
  cleanup_count integer := 0;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.user_id = _user_id
      AND p.is_demo = true
  ) THEN
    RETURN 0;
  END IF;

  SELECT mt.max_reports
  INTO max_reports_limit
  FROM public.user_subscriptions us
  JOIN public.membership_tiers mt ON mt.id = us.membership_tier_id
  WHERE us.user_id = _user_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  DELETE FROM public.report_history
  WHERE id IN (
    SELECT id
    FROM public.report_history
    WHERE user_id = _user_id
      AND generation_type IS DISTINCT FROM 'automated'
    ORDER BY generated_at ASC
    LIMIT GREATEST(
      0,
      public.manual_report_count(_user_id) - max_reports_limit
    )
  );

  GET DIAGNOSTICS cleanup_count = ROW_COUNT;

  PERFORM public.refresh_manual_reports_count(_user_id);

  RETURN cleanup_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_reports_by_limit"("_user_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_reports_by_limit"("_user_id" "uuid") IS 'Deletes only manually saved report_history rows above the user report limit. Automated delivery history is preserved.';



CREATE OR REPLACE FUNCTION "public"."cleanup_resolved_support_conversations"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  deleted_count integer := 0;
  conv_id_var uuid;
BEGIN
  -- Para cada conversación resuelta hace > 30 dias: borrar adjuntos en storage y luego la conversación.
  FOR conv_id_var IN
    SELECT id FROM public.support_conversations
    WHERE status = 'resolved'
      AND closed_at IS NOT NULL
      AND closed_at < (now() - interval '30 days')
  LOOP
    -- Borrar objetos del bucket cuyo path empiece por <conv_id>/
    DELETE FROM storage.objects
    WHERE bucket_id = 'support-attachments'
      AND name LIKE conv_id_var::text || '/%';

    -- Borrar la conversación (cascade borra los messages)
    DELETE FROM public.support_conversations WHERE id = conv_id_var;
    deleted_count := deleted_count + 1;
  END LOOP;

  RETURN deleted_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_resolved_support_conversations"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cleanup_resolved_support_conversations"() IS 'Borra conversaciones resueltas con closed_at > 30 dias y sus adjuntos. Programado diario via pg_cron.';



CREATE OR REPLACE FUNCTION "public"."cleanup_scheduled_alert_deletions"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM public.alerts
  WHERE scheduled_deletion_at IS NOT NULL
    AND scheduled_deletion_at <= NOW();
  
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  
  IF deleted_count > 0 THEN
    INSERT INTO public.system_activity_log (activity_type, description, metadata)
    VALUES (
      'alerts_grace_period_cleanup',
      format('Eliminadas permanentemente %s alertas tras período de gracia de 2 días', deleted_count),
      jsonb_build_object(
        'alerts_deleted', deleted_count,
        'executed_at', NOW()
      )
    );
  END IF;
  
  RETURN deleted_count;
END;
$$;


ALTER FUNCTION "public"."cleanup_scheduled_alert_deletions"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_organization_for_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- Organization is now created/joined via OrganizationSetup page
  -- If organization_id is already set (e.g., from create-team-member), keep it
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."create_organization_for_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_user_profile"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    -- Insert into profiles table
    INSERT INTO public.profiles (user_id, email, full_name)
    VALUES (NEW.id, NEW.email, COALESCE(NEW.raw_user_meta_data->>'full_name', ''));
    
    -- If this is the first user, make them admin
    IF (SELECT COUNT(*) FROM auth.users) = 1 THEN
        INSERT INTO public.user_roles (user_id, role)
        VALUES (NEW.id, 'admin');
    ELSE
        -- Otherwise, assign user role
        INSERT INTO public.user_roles (user_id, role)
        VALUES (NEW.id, 'user');
    END IF;
    
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."create_user_profile"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_can_access_report_sites"("p_sites_filter" "text"[]) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
  with normalized as (
    select nullif(btrim(site_id), '') as site_id
    from unnest(p_sites_filter) as input(site_id)
  ),
  invalid as (
    select 1
    from normalized
    where site_id is null
      or site_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    limit 1
  ),
  denied as (
    select 1
    from normalized
    where site_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and not public.current_user_can_read_site(site_id::uuid)
    limit 1
  )
  select case
    when p_sites_filter is null or cardinality(p_sites_filter) = 0 then true
    when exists (select 1 from invalid) then false
    else not exists (select 1 from denied)
  end;
$_$;


ALTER FUNCTION "public"."current_user_can_access_report_sites"("p_sites_filter" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_can_manage_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    (select auth.uid()) is not null
    and public.current_user_can_access_report_sites(p_sites_filter)
    and (
      p_user_id = (select auth.uid())
      or (
        public.can_manage_siem((select auth.uid()))
        and public.user_in_current_org(p_user_id)
      )
    )
    and (
      p_automation_id is null
      or exists (
        select 1
        from public.report_automations ra
        where ra.id = p_automation_id
          and (
            ra.user_id = (select auth.uid())
            or (
              public.can_manage_siem((select auth.uid()))
              and ra.organization_id is not null
              and ra.organization_id = public.current_user_org_id()
            )
          )
      )
    )
    and (
      p_scheduled_report_id is null
      or exists (
        select 1
        from public.scheduled_reports sr
        where sr.id = p_scheduled_report_id
          and (
            sr.user_id = (select auth.uid())
            or (
              public.can_manage_siem((select auth.uid()))
              and public.user_in_current_org(sr.user_id)
            )
          )
      )
    );
$$;


ALTER FUNCTION "public"."current_user_can_manage_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_can_manage_site"("p_site_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce((
    select true
    from public.sites s
    left join public.profiles site_owner_profile
      on site_owner_profile.user_id = s.user_id
    left join public.profiles current_profile
      on current_profile.user_id = (select auth.uid())
    where s.id = p_site_id
      and (
        s.user_id = (select auth.uid())
        or (
          public.can_manage_siem((select auth.uid()))
          and current_profile.organization_id is not null
          and current_profile.organization_id = site_owner_profile.organization_id
        )
      )
    limit 1
  ), false);
$$;


ALTER FUNCTION "public"."current_user_can_manage_site"("p_site_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_can_read_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    (select auth.uid()) is not null
    and public.current_user_can_access_report_sites(p_sites_filter)
    and (
      p_user_id = (select auth.uid())
      or public.user_in_current_org(p_user_id)
    )
    and (
      p_automation_id is null
      or exists (
        select 1
        from public.report_automations ra
        where ra.id = p_automation_id
          and (
            ra.user_id = (select auth.uid())
            or (
              ra.organization_id is not null
              and ra.organization_id = public.current_user_org_id()
            )
          )
      )
    )
    and (
      p_scheduled_report_id is null
      or exists (
        select 1
        from public.scheduled_reports sr
        where sr.id = p_scheduled_report_id
          and (
            sr.user_id = (select auth.uid())
            or public.user_in_current_org(sr.user_id)
          )
      )
    );
$$;


ALTER FUNCTION "public"."current_user_can_read_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_can_read_site"("p_site_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce((
    select true
    from public.sites s
    left join public.profiles site_owner_profile
      on site_owner_profile.user_id = s.user_id
    left join public.profiles current_profile
      on current_profile.user_id = (select auth.uid())
    where s.id = p_site_id
      and (
        s.user_id = (select auth.uid())
        or (
          current_profile.organization_id is not null
          and current_profile.organization_id = site_owner_profile.organization_id
        )
      )
    limit 1
  ), false);
$$;


ALTER FUNCTION "public"."current_user_can_read_site"("p_site_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_org_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT organization_id
  FROM public.profiles
  WHERE user_id = auth.uid()
  LIMIT 1
$$;


ALTER FUNCTION "public"."current_user_org_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_all_subscription_limits"() RETURNS TABLE("user_id" "uuid", "enforced" boolean, "suspended_count" integer, "message" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  user_record RECORD;
  result jsonb;
BEGIN
  FOR user_record IN 
    SELECT DISTINCT us.user_id
    FROM user_subscriptions us
  LOOP
    result := enforce_subscription_limits_for_user(user_record.user_id);
    
    RETURN QUERY SELECT 
      user_record.user_id,
      (result->>'enforced')::BOOLEAN,
      COALESCE((result->>'suspended_count')::INTEGER, 0),
      COALESCE(result->>'message', 'Processed');
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."enforce_all_subscription_limits"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."enforce_all_subscription_limits"() IS 'Enforces domain limits for all users - use with cron jobs';



CREATE OR REPLACE FUNCTION "public"."enforce_subscription_limits_for_user"("_user_id" "uuid", "_force" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_max_domains INT;
  v_active_count INT;
  v_excess_count INT;
  v_deactivated_domains JSONB := '[]'::JSONB;
  v_domain_record RECORD;
BEGIN
  SELECT us.max_domains
  INTO v_max_domains
  FROM user_subscriptions us
  WHERE us.user_id = _user_id;

  IF v_max_domains IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'message', 'User subscription not found',
      'user_id', _user_id
    );
  END IF;

  SELECT COUNT(*)
  INTO v_active_count
  FROM sites
  WHERE user_id = _user_id
    AND status = 'active';

  v_excess_count := v_active_count - v_max_domains;

  IF v_excess_count <= 0 THEN
    RETURN jsonb_build_object(
      'status', 'ok',
      'message', 'No action needed',
      'max_domains', v_max_domains,
      'active_domains', v_active_count,
      'excess', 0
    );
  END IF;

  IF NOT _force THEN
    RETURN jsonb_build_object(
      'status', 'warning',
      'message', 'Would deactivate domains, but force=false',
      'max_domains', v_max_domains,
      'active_domains', v_active_count,
      'excess', v_excess_count,
      'action_required', true,
      'note', 'Call with force=true to actually deactivate domains'
    );
  END IF;

  FOR v_domain_record IN
    SELECT id, domain
    FROM sites
    WHERE user_id = _user_id
      AND status = 'active'
    ORDER BY created_at ASC
    LIMIT v_excess_count
  LOOP
    UPDATE sites
    SET status = 'inactive',
        inactive_reason = 'subscription_limit',
        updated_at = NOW()
    WHERE id = v_domain_record.id;

    v_deactivated_domains := v_deactivated_domains || 
      jsonb_build_object(
        'id', v_domain_record.id,
        'domain', v_domain_record.domain
      );
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'success',
    'message', format('Force deactivated %s domains', v_excess_count),
    'max_domains', v_max_domains,
    'active_before', v_active_count,
    'excess', v_excess_count,
    'deactivated_domains', v_deactivated_domains
  );
END;
$$;


ALTER FUNCTION "public"."enforce_subscription_limits_for_user"("_user_id" "uuid", "_force" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."enforce_subscription_limits_for_user"("_user_id" "uuid", "_force" boolean) IS 'Enforces domain limits for a user. By default (force=false), only returns information without deactivating. 
Call with force=true to actually deactivate excess domains. This ensures no automatic deactivations occur without explicit approval.';



CREATE OR REPLACE FUNCTION "public"."extract_ip_from_alert"("p_details" "jsonb", "p_source" "jsonb", "p_description" "text", "p_summary" "text") RETURNS "text"
    LANGUAGE "plpgsql" IMMUTABLE
    SET "search_path" TO 'public'
    AS $$
DECLARE
  ip TEXT;
BEGIN
  -- Try structured fields first
  IF p_details IS NOT NULL THEN
    ip := COALESCE(
      p_details->>'ip_address',
      p_details->>'ip',
      p_details->>'source_ip',
      p_details->>'attacker_ip'
    );
    IF ip IS NOT NULL AND ip != '' THEN RETURN ip; END IF;
  END IF;

  IF p_source IS NOT NULL THEN
    ip := COALESCE(
      p_source->>'ip',
      p_source->>'ip_address'
    );
    IF ip IS NOT NULL AND ip != '' THEN RETURN ip; END IF;
  END IF;

  -- Fallback: regex from description/summary
  ip := (regexp_match(COALESCE(p_description, '') || ' ' || COALESCE(p_summary, ''), '(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})'))[1];
  RETURN ip;
END;
$$;


ALTER FUNCTION "public"."extract_ip_from_alert"("p_details" "jsonb", "p_source" "jsonb", "p_description" "text", "p_summary" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_siem_id"() RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  new_siem_id TEXT;
  id_exists BOOLEAN;
BEGIN
  LOOP
    -- Generar ID con formato SIEM-XXXXXX (6 caracteres aleatorios)
    new_siem_id := 'SIEM-' || upper(substring(md5(random()::text) from 1 for 6));
    
    -- Verificar si ya existe
    SELECT EXISTS(SELECT 1 FROM public.organizations WHERE siem_id = new_siem_id) INTO id_exists;
    
    -- Si no existe, salir del loop
    EXIT WHEN NOT id_exists;
  END LOOP;
  
  RETURN new_siem_id;
END;
$$;


ALTER FUNCTION "public"."generate_siem_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_capacity_metrics"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_catalog'
    AS $$
DECLARE
  v_max_conns int;
  v_used_conns int;
  v_postgrest_conns int;
  v_realtime_conns int;
  v_active_conns int;
  v_webs_total int;
  v_webs_active int;
  v_webs_with_heartbeat_24h int;
  v_heartbeats_24h int;
  v_alerts_1h int;
  v_alerts_24h int;
  v_users_with_session_30min int;
  v_alerts_size text;
  v_db_size text;
  v_top_tables jsonb;
BEGIN
  SELECT setting::int INTO v_max_conns FROM pg_settings WHERE name = 'max_connections';

  SELECT
    count(*),
    count(*) FILTER (WHERE state = 'active'),
    count(*) FILTER (WHERE application_name = 'postgrest'),
    count(*) FILTER (WHERE application_name LIKE 'realtime%')
  INTO v_used_conns, v_active_conns, v_postgrest_conns, v_realtime_conns
  FROM pg_stat_activity;

  SELECT count(*), count(*) FILTER (WHERE status = 'active')
  INTO v_webs_total, v_webs_active
  FROM public.sites
  WHERE is_demo = false;

  SELECT count(DISTINCT h.site_id), count(*)
  INTO v_webs_with_heartbeat_24h, v_heartbeats_24h
  FROM public.heartbeats h
  JOIN public.sites s ON s.id = h.site_id
  WHERE h.created_at > now() - interval '24 hours'
    AND s.is_demo = false;

  SELECT count(*)
  INTO v_alerts_1h
  FROM public.alerts a
  JOIN public.sites s ON s.id = a.site_id
  WHERE a.created_at > now() - interval '1 hour'
    AND s.is_demo = false;

  SELECT count(*)
  INTO v_alerts_24h
  FROM public.alerts a
  JOIN public.sites s ON s.id = a.site_id
  WHERE a.created_at > now() - interval '24 hours'
    AND s.is_demo = false;

  SELECT count(DISTINCT sess.user_id)
  INTO v_users_with_session_30min
  FROM auth.sessions sess
  WHERE sess.updated_at > now() - interval '30 minutes'
    AND NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.user_id = sess.user_id
        AND p.is_demo = true
    );

  v_alerts_size := pg_size_pretty(pg_total_relation_size('public.alerts'));
  v_db_size := pg_size_pretty(pg_database_size(current_database()));

  SELECT jsonb_agg(t) INTO v_top_tables FROM (
    SELECT
      relname AS table_name,
      pg_size_pretty(pg_total_relation_size(schemaname||'.'||relname)) AS size,
      n_live_tup AS rows
    FROM pg_stat_user_tables
    WHERE schemaname = 'public'
    ORDER BY pg_total_relation_size(schemaname||'.'||relname) DESC
    LIMIT 5
  ) t;

  RETURN jsonb_build_object(
    'now', now(),
    'connections', jsonb_build_object(
      'used', v_used_conns,
      'active', v_active_conns,
      'max', v_max_conns,
      'postgrest', v_postgrest_conns,
      'realtime', v_realtime_conns,
      'used_pct', round((v_used_conns::numeric / v_max_conns::numeric) * 100, 1)
    ),
    'auth_pool', jsonb_build_object(
      'absolute_limit', 10,
      'note', 'Límite por defecto del pool de Auth. Depende de la configuración de la instalación.'
    ),
    'webs', jsonb_build_object(
      'total', v_webs_total,
      'active', v_webs_active,
      'with_heartbeat_24h', v_webs_with_heartbeat_24h
    ),
    'activity', jsonb_build_object(
      'heartbeats_24h', v_heartbeats_24h,
      'heartbeats_per_hour', round(v_heartbeats_24h::numeric / 24, 1),
      'alerts_1h', v_alerts_1h,
      'alerts_24h', v_alerts_24h,
      'alerts_per_min_1h', round(v_alerts_1h::numeric / 60, 2)
    ),
    'sessions', jsonb_build_object(
      'users_active_30min', v_users_with_session_30min
    ),
    'storage', jsonb_build_object(
      'database_size', v_db_size,
      'alerts_table', v_alerts_size,
      'top_tables', v_top_tables
    ),
    'thresholds', jsonb_build_object(
      'connections_yellow_pct', 60,
      'connections_red_pct', 85,
      'webs_yellow', 80,
      'webs_red', 150,
      'alerts_per_min_yellow', 5,
      'alerts_per_min_red', 20,
      'users_active_yellow', 6,
      'users_active_red', 10
    )
  );
END;
$$;


ALTER FUNCTION "public"."get_capacity_metrics"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_capacity_metrics"() IS 'Metricas de capacidad para el panel /admin. Excluye datos marcados como demo.';



CREATE OR REPLACE FUNCTION "public"."get_manual_groups_with_alerts"("p_site_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("id" "uuid", "name" "text", "description" "text", "color" "text", "status" "text", "alert_count" integer, "created_at" timestamp with time zone, "updated_at" timestamp with time zone, "acknowledged_at" timestamp with time zone, "resolved_at" timestamp with time zone, "site_id" "uuid", "alerts" "jsonb")
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT
    mag.id,
    mag.name,
    mag.description,
    coalesce(mag.color, '#3b82f6') AS color,
    mag.status,
    coalesce(mag.alert_count, count(a.event_uuid)::integer) AS alert_count,
    mag.created_at,
    mag.updated_at,
    mag.acknowledged_at,
    mag.resolved_at,
    mag.site_id,
    coalesce(
      jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FILTER (WHERE a.event_uuid IS NOT NULL),
      '[]'::jsonb
    ) AS alerts
  FROM public.manual_alert_groups mag
  LEFT JOIN public.manual_alert_group_members magm ON magm.group_id = mag.id
  LEFT JOIN public.alerts a ON a.event_uuid = magm.alert_id
  WHERE mag.user_id = auth.uid()
    AND (p_site_id IS NULL OR mag.site_id = p_site_id)
  GROUP BY
    mag.id,
    mag.name,
    mag.description,
    mag.color,
    mag.status,
    mag.alert_count,
    mag.created_at,
    mag.updated_at,
    mag.acknowledged_at,
    mag.resolved_at,
    mag.site_id
  ORDER BY mag.created_at DESC;
$$;


ALTER FUNCTION "public"."get_manual_groups_with_alerts"("p_site_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_siem_alert_metrics"("p_site_id" "uuid" DEFAULT NULL::"uuid", "p_site_ids" "uuid"[] DEFAULT NULL::"uuid"[], "p_excluded_event_types" "text"[] DEFAULT ARRAY[]::"text"[]) RETURNS TABLE("total_alerts" integer, "critical_alerts" integer, "high_alerts" integer, "medium_alerts" integer, "low_alerts" integer, "info_alerts" integer, "open_alerts" integer, "resolved_alerts" integer, "alerts_last_24h" integer, "total_groups" integer)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_site_ids uuid[];
BEGIN
  SELECT array_agg(s.id)
  INTO v_site_ids
  FROM public.sites s
  WHERE s.user_id = auth.uid()
    AND (p_site_id IS NULL OR s.id = p_site_id)
    AND (p_site_ids IS NULL OR s.id = ANY(p_site_ids));

  IF coalesce(array_length(v_site_ids, 1), 0) = 0 THEN
    RETURN QUERY SELECT 0, 0, 0, 0, 0, 0, 0, 0, 0, 0;
    RETURN;
  END IF;

  RETURN QUERY
  WITH visible_alerts AS MATERIALIZED (
    SELECT a.severity, a.status, a.occurred_at
    FROM public.alerts a
    WHERE a.site_id = ANY(v_site_ids)
      AND (
        coalesce(array_length(p_excluded_event_types, 1), 0) = 0
        OR a.event_type <> ALL(p_excluded_event_types)
      )
      AND (a.severity <> 'info' OR a.event_type = 'auto_ip_block')
  )
  SELECT
    count(*)::integer AS total_alerts,
    count(*) FILTER (WHERE severity = 'critical')::integer AS critical_alerts,
    count(*) FILTER (WHERE severity = 'high')::integer AS high_alerts,
    count(*) FILTER (WHERE severity = 'medium')::integer AS medium_alerts,
    count(*) FILTER (WHERE severity = 'low')::integer AS low_alerts,
    count(*) FILTER (WHERE severity = 'info')::integer AS info_alerts,
    count(*) FILTER (WHERE status IN ('open', 'acknowledged'))::integer AS open_alerts,
    count(*) FILTER (WHERE status = 'resolved')::integer AS resolved_alerts,
    count(*) FILTER (WHERE occurred_at >= now() - interval '24 hours')::integer AS alerts_last_24h,
    (
      SELECT count(*)::integer
      FROM public.manual_alert_groups mag
      WHERE mag.user_id = auth.uid()
        AND mag.site_id = ANY(v_site_ids)
    ) AS total_groups
  FROM visible_alerts;
END;
$$;


ALTER FUNCTION "public"."get_siem_alert_metrics"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_excluded_event_types" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_siem_overview_data"("p_site_id" "uuid" DEFAULT NULL::"uuid", "p_site_ids" "uuid"[] DEFAULT NULL::"uuid"[], "p_date_from" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_date_to" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_excluded_event_types" "text"[] DEFAULT ARRAY[]::"text"[]) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_end timestamptz := coalesce(p_date_to, now());
  v_start timestamptz := coalesce(p_date_from, coalesce(p_date_to, now()) - interval '30 days');
BEGIN
  RETURN (
    WITH all_visible_alerts AS (
      SELECT a.*
      FROM public.alerts a
      WHERE (p_site_id IS NULL OR a.site_id = p_site_id)
        AND (p_site_ids IS NULL OR a.site_id = ANY(p_site_ids))
        AND (
          coalesce(array_length(p_excluded_event_types, 1), 0) = 0
          OR a.event_type <> ALL(p_excluded_event_types)
        )
        AND (a.severity <> 'info' OR a.event_type = 'auto_ip_block')
    ),
    ranged_alerts AS (
      SELECT *
      FROM all_visible_alerts
      WHERE created_at >= v_start
        AND created_at <= v_end
    ),
    day_series AS (
      SELECT generate_series(
        date_trunc('day', v_start),
        date_trunc('day', v_end),
        interval '1 day'
      )::date AS day
    ),
    alerts_by_day AS (
      SELECT
        created_at::date AS day,
        count(*) FILTER (WHERE severity = 'critical')::integer AS critical,
        count(*) FILTER (WHERE severity = 'high')::integer AS high,
        count(*) FILTER (WHERE severity = 'medium')::integer AS medium,
        count(*) FILTER (WHERE severity = 'low')::integer AS low
      FROM ranged_alerts
      GROUP BY created_at::date
    ),
    top_types AS (
      SELECT type_key AS type, count(*)::integer AS count
      FROM (
        SELECT
          CASE
            WHEN event_type = 'suspicious_query' THEN
              CASE
                WHEN lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%xss%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%cross-site%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%script%'
                  THEN 'suspicious_query: XSS'
                WHEN lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%sql%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%injection%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%union%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%select%'
                  THEN 'suspicious_query: SQL Injection'
                WHEN lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%traversal%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%path%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%../%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%directory%'
                  THEN 'suspicious_query: Path Traversal'
                WHEN lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%rfi%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%remote file%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%include%'
                  THEN 'suspicious_query: RFI'
                WHEN lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%lfi%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%local file%'
                  THEN 'suspicious_query: LFI'
                WHEN lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%command%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%cmd%'
                  OR lower(concat_ws(' ', details->>'pattern_name', details->>'pattern', details->>'attack_type', summary)) LIKE '%exec%'
                  THEN 'suspicious_query: Command Injection'
                ELSE 'suspicious_query: Other'
              END
            ELSE event_type
          END AS type_key
        FROM ranged_alerts
      ) typed
      GROUP BY type_key
      ORDER BY count(*) DESC
      LIMIT 10
    ),
    top_actors AS (
      SELECT ip, count(*)::integer AS count
      FROM (
        SELECT nullif(
          coalesce(
            details->>'ip_address',
            details->>'ip',
            details->>'source_ip',
            details->>'attacker_ip',
            source->>'ip',
            source->>'ip_address'
          ),
          'Unknown'
        ) AS ip
        FROM ranged_alerts
      ) actor_ips
      WHERE ip IS NOT NULL
      GROUP BY ip
      ORDER BY count(*) DESC
      LIMIT 5
    ),
    hourly_counts AS (
      SELECT extract(hour FROM created_at)::integer AS hour_num, count(*)::integer AS alerts
      FROM ranged_alerts
      GROUP BY extract(hour FROM created_at)::integer
    ),
    hourly_series AS (
      SELECT
        h AS hour_num,
        lpad(h::text, 2, '0') || ':00' AS hour,
        coalesce(hc.alerts, 0)::integer AS alerts
      FROM generate_series(0, 23) h
      LEFT JOIN hourly_counts hc ON hc.hour_num = h
    ),
    hourly_trends AS (
      SELECT
        hour,
        alerts,
        CASE
          WHEN alerts > lag(alerts, 1, alerts) OVER (ORDER BY hour_num) THEN 'up'
          WHEN alerts < lag(alerts, 1, alerts) OVER (ORDER BY hour_num) THEN 'down'
          ELSE 'stable'
        END AS trend
      FROM hourly_series
    ),
    severity_distribution AS (
      SELECT *
      FROM (
        VALUES
          ('Critical', (SELECT count(*)::integer FROM ranged_alerts WHERE status = 'open' AND severity = 'critical'), '#475569'),
          ('High', (SELECT count(*)::integer FROM ranged_alerts WHERE status = 'open' AND severity = 'high'), '#EF4444'),
          ('Medium', (SELECT count(*)::integer FROM ranged_alerts WHERE status = 'open' AND severity = 'medium'), '#FB923C'),
          ('Low', (SELECT count(*)::integer FROM ranged_alerts WHERE status = 'open' AND severity = 'low'), '#F59E0B')
      ) AS s(name, value, color)
      WHERE value > 0
    ),
    advanced_counts AS (
      SELECT
        count(*) FILTER (WHERE created_at >= v_end - interval '24 hours')::integer AS alerts_last_24h,
        count(*) FILTER (WHERE created_at >= v_end - interval '7 days')::integer AS alerts_last_7d,
        count(*) FILTER (
          WHERE created_at >= v_end - interval '48 hours'
            AND created_at < v_end - interval '24 hours'
        )::integer AS alerts_prev_24h,
        count(*)::integer AS total_alerts,
        count(*) FILTER (WHERE status = 'resolved')::integer AS resolved_alerts
      FROM all_visible_alerts
    )
    SELECT jsonb_build_object(
      'alertsOverTime',
        coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'date', ds.day::text,
              'critical', coalesce(abd.critical, 0),
              'high', coalesce(abd.high, 0),
              'medium', coalesce(abd.medium, 0),
              'low', coalesce(abd.low, 0)
            )
            ORDER BY ds.day
          )
          FROM day_series ds
          LEFT JOIN alerts_by_day abd ON abd.day = ds.day
        ), '[]'::jsonb),
      'topAlertTypes',
        coalesce((SELECT jsonb_agg(to_jsonb(top_types) ORDER BY count DESC) FROM top_types), '[]'::jsonb),
      'topActors',
        coalesce((SELECT jsonb_agg(to_jsonb(top_actors) ORDER BY count DESC) FROM top_actors), '[]'::jsonb),
      'hourlyTrends',
        coalesce((SELECT jsonb_agg(to_jsonb(hourly_trends) ORDER BY hour) FROM hourly_trends), '[]'::jsonb),
      'severityDistribution',
        coalesce((SELECT jsonb_agg(to_jsonb(severity_distribution)) FROM severity_distribution), '[]'::jsonb),
      'advancedKPIs',
        (
          SELECT jsonb_build_object(
            'alertsLast24h', alerts_last_24h,
            'alertsLast7d', alerts_last_7d,
            'avgResponseTime', NULL,
            'resolutionRate', CASE WHEN total_alerts > 0 THEN round((resolved_alerts::numeric / total_alerts::numeric) * 100)::integer ELSE 0 END,
            'criticalTrend', CASE WHEN alerts_last_24h > alerts_prev_24h THEN 'up' WHEN alerts_last_24h < alerts_prev_24h THEN 'down' ELSE 'stable' END,
            'alertVelocity', round((alerts_last_24h::numeric / 24.0), 1)
          )
          FROM advanced_counts
        )
    )
  );
END;
$$;


ALTER FUNCTION "public"."get_siem_overview_data"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_date_from" timestamp with time zone, "p_date_to" timestamp with time zone, "p_excluded_event_types" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_smtp_account_options"() RETURNS TABLE("id" "uuid", "organization_id" "uuid", "label" "text", "host" "text", "port" integer, "encryption" "text", "username" "text", "from_email" "text", "from_name" "text", "last_test_at" timestamp with time zone, "last_test_success" boolean, "created_at" timestamp with time zone, "updated_at" timestamp with time zone)
    LANGUAGE "sql" STABLE
    AS $$
  SELECT
    sa.id,
    sa.organization_id,
    sa.label,
    sa.host,
    sa.port,
    sa.encryption,
    sa.username,
    sa.from_email,
    sa.from_name,
    sa.last_test_at,
    sa.last_test_success,
    sa.created_at,
    sa.updated_at
  FROM public.smtp_accounts sa
  ORDER BY sa.created_at DESC;
$$;


ALTER FUNCTION "public"."get_smtp_account_options"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_support_conversation_members"("p_conversation_id" "uuid") RETURNS TABLE("user_id" "uuid", "full_name" "text", "email" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
DECLARE
  v_org_id uuid;
BEGIN
  SELECT c.organization_id INTO v_org_id
  FROM public.support_conversations c
  WHERE c.id = p_conversation_id;
  IF v_org_id IS NULL THEN RETURN; END IF;
  IF NOT public.is_member_of_org(v_org_id) THEN RETURN; END IF;
  RETURN QUERY
    SELECT p.user_id, p.full_name, p.email
    FROM public.profiles p
    WHERE p.organization_id = v_org_id;
END;
$$;


ALTER FUNCTION "public"."get_support_conversation_members"("p_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_support_conversation_members"("p_conversation_id" "uuid") IS 'Devuelve los miembros (user_id, full_name, email) de la organizacion de la conversacion. Solo accesible si el caller pertenece a la org (is_member_of_org).';



CREATE OR REPLACE FUNCTION "public"."get_unread_alert_counts"("site_ids" "uuid"[], "excluded_event_types" "text"[] DEFAULT '{}'::"text"[]) RETURNS TABLE("site_id" "uuid", "security_count" integer, "info_count" integer)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT
    a.site_id,
    COUNT(*) FILTER (WHERE a.severity <> 'info' OR a.event_type = 'auto_ip_block')::int AS security_count,
    COUNT(*) FILTER (WHERE a.severity = 'info')::int AS info_count
  FROM public.alerts a
  WHERE a.site_id = ANY(site_ids)
    AND a.status = 'open'
    AND (
      coalesce(array_length(excluded_event_types, 1), 0) = 0
      OR NOT (a.event_type = ANY(excluded_event_types))
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.alert_read_state r
      WHERE r.user_id = (SELECT auth.uid())
        AND r.alert_event_uuid = a.event_uuid
    )
  GROUP BY a.site_id;
$$;


ALTER FUNCTION "public"."get_unread_alert_counts"("site_ids" "uuid"[], "excluded_event_types" "text"[]) OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."sites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "name" "text" NOT NULL,
    "environment" "text" NOT NULL,
    "client" "text",
    "tags" "text"[],
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "api_key" "text" DEFAULT "encode"("extensions"."gen_random_bytes"(32), 'base64'::"text") NOT NULL,
    "pair_code" "text" DEFAULT "upper"("substring"("encode"("extensions"."gen_random_bytes"(16), 'base64'::"text"), 1, 8)) NOT NULL,
    "plugin_version" "text" DEFAULT '1.0.0'::"text",
    "last_heartbeat" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "signing_secret_revoked_at" timestamp with time zone,
    "unpaired_at" timestamp with time zone,
    "unpair_reason" character varying(50),
    "last_sync_error" "text",
    "last_sync_at" timestamp with time zone,
    "consecutive_failures" integer DEFAULT 0,
    "inactive_reason" "text",
    "avatar_url" "text",
    "description" "text",
    "contact_email" "text",
    "is_demo" boolean DEFAULT false NOT NULL,
    "mock_heartbeat_status" "text",
    CONSTRAINT "sites_environment_check" CHECK (("environment" = ANY (ARRAY['production'::"text", 'staging'::"text", 'development'::"text"]))),
    CONSTRAINT "sites_mock_heartbeat_status_check" CHECK ((("mock_heartbeat_status" IS NULL) OR ("mock_heartbeat_status" = ANY (ARRAY['active'::"text", 'warning'::"text", 'critical'::"text", 'disconnected'::"text"])))),
    CONSTRAINT "sites_mock_only_when_demo" CHECK ((("mock_heartbeat_status" IS NULL) OR ("is_demo" = true))),
    CONSTRAINT "sites_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'active'::"text", 'inactive'::"text", 'error'::"text"])))
);


ALTER TABLE "public"."sites" OWNER TO "postgres";


COMMENT ON COLUMN "public"."sites"."avatar_url" IS 'URL or path to the site logo/avatar image';



COMMENT ON COLUMN "public"."sites"."description" IS 'Optional description for the site';



CREATE OR REPLACE FUNCTION "public"."get_visible_sites"() RETURNS SETOF "public"."sites"
    LANGUAGE "sql" STABLE
    AS $$
  SELECT s.*
  FROM public.sites s
  ORDER BY s.created_at DESC;
$$;


ALTER FUNCTION "public"."get_visible_sites"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_roles
        WHERE user_id = _user_id
        AND role = _role
    )
$$;


ALTER FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."invoke_capacity_monitor_if_critical"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_last_invoke timestamptz;
BEGIN
  -- Antimartillo: si invocamos hace <15 min, no repetimos. Cualquier INSERT
  -- adicional en este intervalo se ignora.
  SELECT updated_at INTO v_last_invoke FROM public.capacity_alert_state WHERE id = true;
  IF v_last_invoke IS NOT NULL AND v_last_invoke > now() - interval '15 minutes' THEN
    RETURN NULL;
  END IF;

  PERFORM public.siemwp_invoke_function('capacity-alert-monitor', '{}'::jsonb, true);

  RETURN NULL;
END;
$$;


ALTER FUNCTION "public"."invoke_capacity_monitor_if_critical"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."invoke_capacity_monitor_if_critical"() IS 'Trigger statement-level que invoca capacity-alert-monitor en cada INSERT en alerts/heartbeats/sites, con antimartillo de 15 min. La edge function calcula el semaforo y manda email solo si hay cambio (verde -> amarillo, etc).';



CREATE OR REPLACE FUNCTION "public"."is_admin"("_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    SELECT public.has_role(_user_id, 'admin')
$$;


ALTER FUNCTION "public"."is_admin"("_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_member_of_org"("check_org_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE user_id = auth.uid()
      AND organization_id = check_org_id
  );
$$;


ALTER FUNCTION "public"."is_member_of_org"("check_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_siem_manager"("_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    SELECT public.has_role(_user_id, 'siem_manager')
$$;


ALTER FUNCTION "public"."is_siem_manager"("_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."manual_report_count"("_user_id" "uuid") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT COUNT(*)::integer
  FROM public.report_history
  WHERE user_id = _user_id
    AND generation_type IS DISTINCT FROM 'automated';
$$;


ALTER FUNCTION "public"."manual_report_count"("_user_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."manual_report_count"("_user_id" "uuid") IS 'Counts reports that consume report storage quota. Automated delivery history is excluded.';



CREATE OR REPLACE FUNCTION "public"."mark_alerts_read"("_event_uuids" "uuid"[]) RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  caller uuid := auth.uid();
  inserted_count integer;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'mark_alerts_read requires an authenticated caller';
  END IF;

  IF _event_uuids IS NULL OR array_length(_event_uuids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  WITH allowed AS (
    SELECT a.event_uuid
    FROM public.alerts a
    WHERE a.event_uuid = ANY(_event_uuids)
  ),
  inserted AS (
    INSERT INTO public.alert_read_state (user_id, alert_event_uuid)
    SELECT caller, allowed.event_uuid
    FROM allowed
    ON CONFLICT (user_id, alert_event_uuid) DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO inserted_count FROM inserted;

  RETURN inserted_count;
END;
$$;


ALTER FUNCTION "public"."mark_alerts_read"("_event_uuids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_all_notifications_read"("_user_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  updated_count INTEGER;
BEGIN
  UPDATE public.user_notifications
  SET is_read = true
  WHERE user_id = _user_id
    AND is_read = false;
  
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$$;


ALTER FUNCTION "public"."mark_all_notifications_read"("_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_inactive_domains_by_heartbeat"() RETURNS TABLE("site_id" "uuid", "domain" "text", "last_heartbeat" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  RETURN QUERY
  UPDATE sites
  SET 
    status = 'inactive',
    inactive_reason = 'heartbeat_timeout',
    updated_at = NOW()
  WHERE status = 'active'
    AND last_heartbeat < NOW() - INTERVAL '26 hours'
    AND last_heartbeat IS NOT NULL
  RETURNING id, sites.domain, sites.last_heartbeat;
END;
$$;


ALTER FUNCTION "public"."mark_inactive_domains_by_heartbeat"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_client_profile_sensitive_update"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  active_role text := COALESCE(auth.role()::text, '');
BEGIN
  IF jwt_role = 'service_role' OR active_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.email_verified IS DISTINCT FROM OLD.email_verified
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.pilot_company_id IS DISTINCT FROM OLD.pilot_company_id
    OR NEW.username IS DISTINCT FROM OLD.username
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Direct updates to protected profile fields are not allowed'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."prevent_client_profile_sensitive_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reactivate_domains_on_upgrade"("_user_id" "uuid", "_new_max_domains" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  current_active_count INTEGER;
  inactive_count INTEGER;
  reactivation_limit INTEGER;
  reactivated_domains TEXT[];
  reactivated_count INTEGER := 0;
BEGIN
  -- Contar dominios actualmente activos
  SELECT COUNT(*) INTO current_active_count
  FROM sites
  WHERE user_id = _user_id AND status = 'active';

  -- Calcular cuántos dominios podemos reactivar
  reactivation_limit := GREATEST(0, _new_max_domains - current_active_count);

  IF reactivation_limit <= 0 THEN
    RETURN jsonb_build_object(
      'reactivated', false,
      'message', 'No hay espacio para reactivar dominios',
      'current_active', current_active_count,
      'limit', _new_max_domains
    );
  END IF;

  -- Contar dominios inactivos disponibles
  SELECT COUNT(*) INTO inactive_count
  FROM sites
  WHERE user_id = _user_id AND status = 'inactive';

  IF inactive_count = 0 THEN
    RETURN jsonb_build_object(
      'reactivated', false,
      'message', 'No hay dominios inactivos para reactivar',
      'current_active', current_active_count
    );
  END IF;

  -- Reactivar dominios inactivos (priorizando los más recientes)
  WITH reactivated AS (
    UPDATE sites
    SET 
      status = 'pending',
      updated_at = NOW()
    WHERE id IN (
      SELECT id
      FROM sites
      WHERE user_id = _user_id AND status = 'inactive'
      ORDER BY created_at DESC
      LIMIT reactivation_limit
    )
    RETURNING domain
  )
  SELECT array_agg(domain) INTO reactivated_domains FROM reactivated;

  GET DIAGNOSTICS reactivated_count = ROW_COUNT;

  -- Log de la acción
  INSERT INTO system_activity_log (activity_type, description, metadata)
  VALUES (
    'domains_reactivated_on_upgrade',
    format('Reactivados %s dominios para usuario %s tras upgrade', reactivated_count, _user_id),
    jsonb_build_object(
      'user_id', _user_id,
      'new_max_domains', _new_max_domains,
      'reactivated_count', reactivated_count,
      'reactivated_domains', reactivated_domains
    )
  );

  RETURN jsonb_build_object(
    'reactivated', true,
    'count', reactivated_count,
    'domains', reactivated_domains,
    'new_active_total', current_active_count + reactivated_count,
    'limit', _new_max_domains
  );
END;
$$;


ALTER FUNCTION "public"."reactivate_domains_on_upgrade"("_user_id" "uuid", "_new_max_domains" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refresh_manual_reports_count"("_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  UPDATE public.user_subscriptions
  SET current_reports_count = public.manual_report_count(_user_id),
      updated_at = NOW()
  WHERE user_id = _user_id;
END;
$$;


ALTER FUNCTION "public"."refresh_manual_reports_count"("_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reset_demo_data"("target_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_catalog'
    AS $$
DECLARE
  v_is_demo boolean;
  v_site_ids uuid[];
  v_alert_event_uuids uuid[];
  v_template_ids uuid[];
  v_manual_group_ids uuid[];
  v_counts jsonb := '{}'::jsonb;
  v_deleted integer;
BEGIN
  SELECT p.is_demo
  INTO v_is_demo
  FROM public.profiles p
  WHERE p.user_id = target_user_id;

  IF v_is_demo IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'user is not flagged as demo';
  END IF;

  SELECT COALESCE(array_agg(s.id), ARRAY[]::uuid[])
  INTO v_site_ids
  FROM public.sites s
  WHERE s.user_id = target_user_id
    AND s.is_demo = true;

  SELECT COALESCE(array_agg(a.event_uuid), ARRAY[]::uuid[])
  INTO v_alert_event_uuids
  FROM public.alerts a
  WHERE a.site_id = ANY(v_site_ids);

  SELECT COALESCE(array_agg(rt.id), ARRAY[]::uuid[])
  INTO v_template_ids
  FROM public.report_templates rt
  WHERE rt.user_id = target_user_id;

  SELECT COALESCE(array_agg(mag.id), ARRAY[]::uuid[])
  INTO v_manual_group_ids
  FROM public.manual_alert_groups mag
  WHERE mag.site_id = ANY(v_site_ids)
     OR mag.user_id = target_user_id
     OR mag.assigned_to = target_user_id;

  IF COALESCE(array_length(v_manual_group_ids, 1), 0) > 0 THEN
    DELETE FROM public.manual_alert_group_members
    WHERE group_id = ANY(v_manual_group_ids)
       OR alert_id = ANY(v_alert_event_uuids);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('manual_alert_group_members', v_deleted);

    DELETE FROM public.manual_alert_groups
    WHERE id = ANY(v_manual_group_ids);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('manual_alert_groups', v_deleted);
  ELSE
    DELETE FROM public.manual_alert_group_members
    WHERE alert_id = ANY(v_alert_event_uuids);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('manual_alert_group_members', v_deleted);
    v_counts := v_counts || jsonb_build_object('manual_alert_groups', 0);
  END IF;

  DELETE FROM public.alert_dedup_cache
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('alert_dedup_cache', v_deleted);

  DELETE FROM public.alert_groups
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('alert_groups', v_deleted);

  DELETE FROM public.alerts
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('alerts', v_deleted);

  DELETE FROM public.heartbeats
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('heartbeats', v_deleted);

  DELETE FROM public.site_info
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('site_info', v_deleted);

  DELETE FROM public.site_configurations
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('site_configurations', v_deleted);

  DELETE FROM public.site_tokens
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('site_tokens', v_deleted);

  DELETE FROM public.blocked_ips
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('blocked_ips', v_deleted);

  DELETE FROM public.mitigation_logs
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('mitigation_logs', v_deleted);

  DELETE FROM public.report_history
  WHERE user_id = target_user_id
     OR template_id = ANY(v_template_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('report_history', v_deleted);

  DELETE FROM public.report_templates
  WHERE user_id = target_user_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('report_templates', v_deleted);

  RETURN jsonb_build_object(
    'success', true,
    'user_id', target_user_id,
    'site_count', COALESCE(array_length(v_site_ids, 1), 0),
    'deleted', v_counts
  );
END;
$$;


ALTER FUNCTION "public"."reset_demo_data"("target_user_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."reset_demo_data"("target_user_id" "uuid") IS 'Reset manual de datos demo. Requiere profile is_demo=true y no borra profiles ni sites.';



CREATE OR REPLACE FUNCTION "public"."restore_scheduled_alerts_for_domain"("p_domain" "text", "p_new_site_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  restored_count INTEGER;
BEGIN
  UPDATE public.alerts
  SET scheduled_deletion_at = NULL,
      site_id = p_new_site_id
  WHERE domain = p_domain
    AND scheduled_deletion_at IS NOT NULL
    AND scheduled_deletion_at > NOW();
  
  GET DIAGNOSTICS restored_count = ROW_COUNT;
  
  IF restored_count > 0 THEN
    INSERT INTO public.system_activity_log (activity_type, description, metadata)
    VALUES (
      'alerts_restored',
      format('Restauradas %s alertas para dominio %s re-registrado', restored_count, p_domain),
      jsonb_build_object(
        'domain', p_domain,
        'new_site_id', p_new_site_id,
        'alerts_restored', restored_count,
        'executed_at', NOW()
      )
    );
  END IF;
  
  RETURN restored_count;
END;
$$;


ALTER FUNCTION "public"."restore_scheduled_alerts_for_domain"("p_domain" "text", "p_new_site_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."same_organization"("user_id1" "uuid", "user_id2" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p1
    JOIN public.profiles p2 ON p1.organization_id = p2.organization_id
    WHERE p1.user_id = user_id1
      AND p2.user_id = user_id2
      AND p1.organization_id IS NOT NULL
  )
$$;


ALTER FUNCTION "public"."same_organization"("user_id1" "uuid", "user_id2" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."schedule_alerts_deletion_for_site"("p_site_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  affected_count INTEGER;
BEGIN
  UPDATE public.alerts
  SET scheduled_deletion_at = NOW() + INTERVAL '2 days'
  WHERE site_id = p_site_id
    AND scheduled_deletion_at IS NULL;
  
  GET DIAGNOSTICS affected_count = ROW_COUNT;
  
  INSERT INTO public.system_activity_log (activity_type, description, metadata)
  VALUES (
    'alerts_scheduled_deletion',
    format('Programada eliminación de %s alertas del sitio %s en 2 días', affected_count, p_site_id),
    jsonb_build_object(
      'site_id', p_site_id,
      'alerts_scheduled', affected_count,
      'deletion_date', (NOW() + INTERVAL '2 days')::text,
      'executed_at', NOW()
    )
  );
  
  RETURN affected_count;
END;
$$;


ALTER FUNCTION "public"."schedule_alerts_deletion_for_site"("p_site_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."support_attachment_conv_id"("object_name" "text") RETURNS "uuid"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
  SELECT NULLIF(split_part(object_name, '/', 1), '')::uuid;
$$;


ALTER FUNCTION "public"."support_attachment_conv_id"("object_name" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."support_attachment_conv_id"("object_name" "text") IS 'Extrae conversation_id (uuid) del primer segmento del object name (path) en bucket support-attachments.';



CREATE OR REPLACE FUNCTION "public"."trigger_cleanup_reports"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- Ejecutar limpieza automática de reportes al insertar uno nuevo
  PERFORM cleanup_reports_by_limit(NEW.user_id);
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."trigger_cleanup_reports"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."trigger_enforce_limits_on_tier_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- Only run if membership_tier_id actually changed
  IF OLD.membership_tier_id IS DISTINCT FROM NEW.membership_tier_id THEN
    PERFORM enforce_subscription_limits_for_user(NEW.user_id);
  END IF;
  
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."trigger_enforce_limits_on_tier_change"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."trigger_enforce_limits_on_tier_change"() IS 'Trigger function to auto-enforce limits when tier changes';



CREATE OR REPLACE FUNCTION "public"."update_ip_reputation_on_alert"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_ip TEXT;
  v_org_id UUID;
  v_domain TEXT;
BEGIN
  -- Extract IP
  v_ip := extract_ip_from_alert(NEW.details, NEW.source, NEW.description, NEW.summary);
  
  -- Skip if no IP found
  IF v_ip IS NULL OR v_ip = '' THEN
    RETURN NEW;
  END IF;

  -- Get organization_id from the site
  IF NEW.site_id IS NOT NULL THEN
    SELECT p.organization_id INTO v_org_id
    FROM sites s
    JOIN profiles p ON p.user_id = s.user_id
    WHERE s.id = NEW.site_id
    LIMIT 1;
  END IF;

  -- Skip if no org found
  IF v_org_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_domain := NEW.domain;

  -- Upsert into ip_reputation
  INSERT INTO ip_reputation (
    organization_id, ip_address, total_alerts, sites_affected,
    site_ids, domains, event_types,
    alerts_critical, alerts_high, alerts_medium, alerts_low,
    first_seen_at, last_seen_at
  ) VALUES (
    v_org_id, v_ip, 1, 1,
    CASE WHEN NEW.site_id IS NOT NULL THEN ARRAY[NEW.site_id] ELSE '{}' END,
    CASE WHEN v_domain IS NOT NULL THEN ARRAY[v_domain] ELSE '{}' END,
    ARRAY[NEW.event_type],
    CASE WHEN NEW.severity = 'critical' THEN 1 ELSE 0 END,
    CASE WHEN NEW.severity = 'high' THEN 1 ELSE 0 END,
    CASE WHEN NEW.severity = 'medium' THEN 1 ELSE 0 END,
    CASE WHEN NEW.severity = 'low' THEN 1 ELSE 0 END,
    COALESCE(NEW.occurred_at, now()),
    COALESCE(NEW.occurred_at, now())
  )
  ON CONFLICT (organization_id, ip_address) DO UPDATE SET
    total_alerts = ip_reputation.total_alerts + 1,
    site_ids = CASE 
      WHEN NEW.site_id IS NOT NULL AND NOT (ip_reputation.site_ids @> ARRAY[NEW.site_id])
      THEN array_append(ip_reputation.site_ids, NEW.site_id)
      ELSE ip_reputation.site_ids
    END,
    sites_affected = CASE 
      WHEN NEW.site_id IS NOT NULL AND NOT (ip_reputation.site_ids @> ARRAY[NEW.site_id])
      THEN ip_reputation.sites_affected + 1
      ELSE ip_reputation.sites_affected
    END,
    domains = CASE 
      WHEN v_domain IS NOT NULL AND NOT (ip_reputation.domains @> ARRAY[v_domain])
      THEN array_append(ip_reputation.domains, v_domain)
      ELSE ip_reputation.domains
    END,
    event_types = CASE 
      WHEN NOT (ip_reputation.event_types @> ARRAY[NEW.event_type])
      THEN array_append(ip_reputation.event_types, NEW.event_type)
      ELSE ip_reputation.event_types
    END,
    alerts_critical = ip_reputation.alerts_critical + CASE WHEN NEW.severity = 'critical' THEN 1 ELSE 0 END,
    alerts_high = ip_reputation.alerts_high + CASE WHEN NEW.severity = 'high' THEN 1 ELSE 0 END,
    alerts_medium = ip_reputation.alerts_medium + CASE WHEN NEW.severity = 'medium' THEN 1 ELSE 0 END,
    alerts_low = ip_reputation.alerts_low + CASE WHEN NEW.severity = 'low' THEN 1 ELSE 0 END,
    first_seen_at = LEAST(ip_reputation.first_seen_at, COALESCE(NEW.occurred_at, now())),
    last_seen_at = GREATEST(ip_reputation.last_seen_at, COALESCE(NEW.occurred_at, now())),
    updated_at = now();

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_ip_reputation_on_alert"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_manual_group_alert_count"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE manual_alert_groups
    SET alert_count = alert_count + 1, updated_at = NOW()
    WHERE id = NEW.group_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE manual_alert_groups
    SET alert_count = GREATEST(0, alert_count - 1), updated_at = NOW()
    WHERE id = OLD.group_id;
  END IF;
  RETURN NULL;
END;
$$;


ALTER FUNCTION "public"."update_manual_group_alert_count"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_popular_components_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_popular_components_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_reports_count_on_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  PERFORM public.refresh_manual_reports_count(OLD.user_id);
  RETURN OLD;
END;
$$;


ALTER FUNCTION "public"."update_reports_count_on_delete"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_reports_count_on_insert"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  PERFORM public.refresh_manual_reports_count(NEW.user_id);
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_reports_count_on_insert"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_reports_count_on_update"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  PERFORM public.refresh_manual_reports_count(OLD.user_id);

  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    PERFORM public.refresh_manual_reports_count(NEW.user_id);
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_reports_count_on_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_site_last_heartbeat_from_heartbeat"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- Actualizar last_heartbeat en sites cuando se inserta un nuevo heartbeat
  UPDATE public.sites
  SET 
    last_heartbeat = NEW.created_at,
    updated_at = NOW()
  WHERE id = NEW.site_id;
  
  -- Log para debugging
  RAISE NOTICE 'Trigger: Updated last_heartbeat for site % to %', NEW.site_id, NEW.created_at;
  
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_site_last_heartbeat_from_heartbeat"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."update_site_last_heartbeat_from_heartbeat"() IS 'Trigger function que actualiza automáticamente sites.last_heartbeat cuando se inserta un heartbeat. Esto es un respaldo en caso de que el edge function falle.';



CREATE OR REPLACE FUNCTION "public"."update_sites_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_sites_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at_column"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_updated_at_column"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_user_domain_count"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  limits JSONB;
BEGIN
  -- Validar límite de dominios antes de insertar
  IF TG_OP = 'INSERT' THEN
    limits := validate_membership_limits(NEW.user_id, 'add_domain');
    
    IF NOT (limits->>'allowed')::BOOLEAN THEN
      RAISE EXCEPTION 'Domain limit reached. Current: %, Limit: %',
        limits->>'current',
        limits->>'limit'
      USING HINT = 'The domain limit configured for this installation has been reached';
    END IF;
  END IF;

  -- Actualizar conteo de dominios activos
  UPDATE public.user_subscriptions 
  SET 
    active_domains = (
      SELECT COUNT(*) 
      FROM public.sites 
      WHERE user_id = COALESCE(NEW.user_id, OLD.user_id) 
      AND status != 'deleted'
    ),
    updated_at = NOW()
  WHERE user_id = COALESCE(NEW.user_id, OLD.user_id);
  
  -- Crear subscription si no existe
  INSERT INTO public.user_subscriptions (user_id, active_domains, membership_tier_id)
  SELECT COALESCE(NEW.user_id, OLD.user_id), 0, (SELECT id FROM membership_tiers WHERE tier_code = 'tier0')
  WHERE NOT EXISTS (
    SELECT 1 FROM public.user_subscriptions 
    WHERE user_id = COALESCE(NEW.user_id, OLD.user_id)
  );
  
  RETURN COALESCE(NEW, OLD);
END;
$$;


ALTER FUNCTION "public"."update_user_domain_count"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."user_in_current_org"("target_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p1
    CROSS JOIN public.profiles p2
    WHERE p1.user_id = auth.uid()
      AND p2.user_id = target_user_id
      AND p1.organization_id = p2.organization_id
      AND p1.organization_id IS NOT NULL
  )
$$;


ALTER FUNCTION "public"."user_in_current_org"("target_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_component_type"() RETURNS "trigger"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.component_type NOT IN ('plugin', 'theme') THEN
    RAISE EXCEPTION 'component_type must be plugin or theme';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."validate_component_type"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_membership_limits"("_user_id" "uuid", "_action" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  subscription RECORD;
  tier RECORD;
BEGIN
  -- Obtener suscripción y tier del usuario
  SELECT us.*, mt.tier_code, mt.tier_name, mt.tier_level, mt.max_domains, mt.max_reports, mt.alert_retention_days
  INTO subscription
  FROM user_subscriptions us
  JOIN membership_tiers mt ON mt.id = us.membership_tier_id
  WHERE us.user_id = _user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'No subscription found',
      'current', 0,
      'limit', 0
    );
  END IF;

  -- Validar según la acción
  IF _action = 'add_domain' THEN
    IF subscription.active_domains >= subscription.max_domains THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'Domain limit reached',
        'current', subscription.active_domains,
        'limit', subscription.max_domains,
        'tier_name', subscription.tier_name,
        'tier_code', subscription.tier_code,
        'requires_upgrade', true
      );
    ELSE
      RETURN jsonb_build_object(
        'allowed', true,
        'current', subscription.active_domains,
        'limit', subscription.max_domains
      );
    END IF;

  ELSIF _action = 'add_report' THEN
    IF subscription.current_reports_count >= subscription.max_reports THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'Report limit reached',
        'current', subscription.current_reports_count,
        'limit', subscription.max_reports,
        'tier_name', subscription.tier_name,
        'tier_code', subscription.tier_code,
        'requires_cleanup', true
      );
    ELSE
      RETURN jsonb_build_object(
        'allowed', true,
        'current', subscription.current_reports_count,
        'limit', subscription.max_reports
      );
    END IF;

  ELSE
    RETURN jsonb_build_object('allowed', false, 'reason', 'Invalid action');
  END IF;
END;
$$;


ALTER FUNCTION "public"."validate_membership_limits"("_user_id" "uuid", "_action" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_session_expiry"() RETURNS "trigger"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- Set session expiry to 30 days from creation if not set
  IF NEW.expires_at IS NULL THEN
    NEW.expires_at = NEW.created_at + INTERVAL '30 days';
  END IF;
  
  -- Mark session as terminated if expired
  IF NEW.expires_at < now() AND NEW.terminated_at IS NULL THEN
    NEW.terminated_at = now();
  END IF;
  
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."validate_session_expiry"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_single_email_per_org"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- Only validate if email is NOT NULL and organization_id is NOT NULL
  IF NEW.email IS NOT NULL AND NEW.organization_id IS NOT NULL THEN
    -- Check if another profile with the SAME email exists in this organization
    IF EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE organization_id = NEW.organization_id
        AND email = NEW.email
        AND user_id != NEW.user_id
    ) THEN
      RAISE EXCEPTION 'A user with this email already exists in the organization.';
    END IF;
  END IF;
  
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."validate_single_email_per_org"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."alert_correlations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "parent_alert_id" "uuid" NOT NULL,
    "child_alert_id" "uuid" NOT NULL,
    "correlation_type" "text" NOT NULL,
    "confidence_score" numeric(3,2) DEFAULT 0.5,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "alert_correlations_correlation_type_check" CHECK (("correlation_type" = ANY (ARRAY['duplicate'::"text", 'related'::"text", 'escalation'::"text"])))
);


ALTER TABLE "public"."alert_correlations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."alert_dedup_cache" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cache_key" "text" NOT NULL,
    "site_id" "uuid" NOT NULL,
    "alert_type" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.02');


ALTER TABLE "public"."alert_dedup_cache" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."alert_groups" (
    "dedup_key" "text" NOT NULL,
    "site_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "severity" "text" NOT NULL,
    "summary" "text" NOT NULL,
    "first_seen_at" timestamp with time zone NOT NULL,
    "last_seen_at" timestamp with time zone NOT NULL,
    "total_count" bigint DEFAULT 1,
    "sample_event_uuid" "uuid" NOT NULL,
    CONSTRAINT "alert_groups_severity_check" CHECK (("severity" = ANY (ARRAY['critical'::"text", 'high'::"text", 'medium'::"text", 'low'::"text", 'info'::"text"])))
);

ALTER TABLE ONLY "public"."alert_groups" REPLICA IDENTITY FULL;


ALTER TABLE "public"."alert_groups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."alert_read_state" (
    "user_id" "uuid" NOT NULL,
    "alert_event_uuid" "uuid" NOT NULL,
    "read_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."alert_read_state" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."alert_silences" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "site_id" "uuid",
    "alert_type" "text",
    "path" "text",
    "reason" "text" NOT NULL,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."alert_silences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."alerts" (
    "event_uuid" "uuid" NOT NULL,
    "dedup_key" "text" NOT NULL,
    "site_id" "uuid",
    "domain" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "severity" "text" NOT NULL,
    "summary" "text" NOT NULL,
    "description" "text" NOT NULL,
    "occurred_at" timestamp with time zone NOT NULL,
    "detected_at" timestamp with time zone NOT NULL,
    "metrics" "jsonb" DEFAULT '{}'::"jsonb",
    "source" "jsonb" DEFAULT '{}'::"jsonb",
    "details" "jsonb" DEFAULT '{}'::"jsonb",
    "remediation" "jsonb" NOT NULL,
    "ui" "jsonb" DEFAULT '{}'::"jsonb",
    "trace" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "last_seen_at" timestamp with time zone DEFAULT "now"(),
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "resolved_at" timestamp with time zone,
    "acknowledged_at" timestamp with time zone,
    "resolved_by" "uuid",
    "assigned_to" "uuid",
    "resolution_note" "text",
    "scheduled_deletion_at" timestamp with time zone,
    "ip_reputation_processed" boolean DEFAULT false NOT NULL,
    CONSTRAINT "alerts_severity_check" CHECK (("severity" = ANY (ARRAY['critical'::"text", 'high'::"text", 'medium'::"text", 'low'::"text", 'info'::"text"]))),
    CONSTRAINT "alerts_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'acknowledged'::"text", 'resolved'::"text"])))
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.02');

ALTER TABLE ONLY "public"."alerts" REPLICA IDENTITY FULL;


ALTER TABLE "public"."alerts" OWNER TO "postgres";


COMMENT ON COLUMN "public"."alerts"."assigned_to" IS 'ID del analista SOC asignado para investigar esta alerta';



CREATE TABLE IF NOT EXISTS "public"."announcement_dismissals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "announcement_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "dismissed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."announcement_dismissals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."api_keys" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "key_hash" "text" NOT NULL,
    "key_prefix" "text" NOT NULL,
    "permissions" "jsonb" DEFAULT '{"read": true, "write": false}'::"jsonb" NOT NULL,
    "last_used_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL
);


ALTER TABLE "public"."api_keys" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."api_usage_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "endpoint" "text" NOT NULL,
    "method" "text" NOT NULL,
    "status_code" integer,
    "response_time" integer,
    "ip_address" "inet",
    "user_agent" "text",
    "request_size" integer,
    "response_size" integer,
    "rate_limited" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."api_usage_logs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."backup_jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "backup_type" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "file_path" "text",
    "file_size" bigint,
    "tables_included" "text"[],
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '30 days'::interval) NOT NULL,
    CONSTRAINT "backup_jobs_backup_type_check" CHECK (("backup_type" = ANY (ARRAY['full'::"text", 'incremental'::"text", 'table_specific'::"text"]))),
    CONSTRAINT "backup_jobs_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'completed'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."backup_jobs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."blocked_ips" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "ip_address" "inet" NOT NULL,
    "site_id" "uuid",
    "blocked_by_user_id" "uuid" NOT NULL,
    "blocked_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "reason" "text" DEFAULT 'Brute force attack'::"text" NOT NULL,
    "block_duration" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "alert_id" "text",
    "duration_seconds" integer,
    "unblock_reason" "text"
);


ALTER TABLE "public"."blocked_ips" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bulk_pairing_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "site_id" "uuid",
    "domain" "text" NOT NULL,
    "status" "text" NOT NULL,
    "error_code" "text",
    "message" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "bulk_pairing_attempts_status_check" CHECK (("status" = ANY (ARRAY['connected'::"text", 'skipped'::"text", 'error'::"text"])))
);


ALTER TABLE "public"."bulk_pairing_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bulk_pairing_batches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "organization_id" "uuid",
    "name" "text" DEFAULT 'Bulk deployment'::"text" NOT NULL,
    "key_hash" "text" NOT NULL,
    "key_preview" "text" NOT NULL,
    "max_sites" integer DEFAULT 100 NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "allowed_domains" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "allowed_ip_cidrs" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "template_id" "uuid",
    CONSTRAINT "bulk_pairing_batches_max_sites_check" CHECK ((("max_sites" > 0) AND ("max_sites" <= 5000))),
    CONSTRAINT "bulk_pairing_batches_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'revoked'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."bulk_pairing_batches" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."capacity_alert_state" (
    "id" boolean DEFAULT true NOT NULL,
    "current_status" "text" DEFAULT 'green'::"text" NOT NULL,
    "last_alerted_at" timestamp with time zone,
    "last_alert_status" "text",
    "last_metrics" "jsonb",
    "alerts_sent_total" integer DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "singleton" CHECK (("id" = true))
);


ALTER TABLE "public"."capacity_alert_state" OWNER TO "postgres";


COMMENT ON TABLE "public"."capacity_alert_state" IS 'Singleton (id=true) que guarda el último estado del monitor de capacidad para evitar spam de emails.';



CREATE TABLE IF NOT EXISTS "public"."domain_templates" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "organization_id" "uuid",
    "name" "text" NOT NULL,
    "description" "text",
    "is_default" boolean DEFAULT false NOT NULL,
    "mitigation_rules" "jsonb" DEFAULT '[]'::"jsonb",
    "hardening_config" "jsonb" DEFAULT '{}'::"jsonb",
    "include_blocked_ips" boolean DEFAULT false NOT NULL,
    "include_whitelist" boolean DEFAULT false NOT NULL,
    "blocked_ips_snapshot" "jsonb" DEFAULT '[]'::"jsonb",
    "whitelist_snapshot" "jsonb" DEFAULT '[]'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."domain_templates" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."email_verifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "code" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "verified" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."email_verifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."encrypted_data" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "data_type" "text" NOT NULL,
    "reference_id" "uuid" NOT NULL,
    "encrypted_value" "text" NOT NULL,
    "key_version" integer DEFAULT 1,
    "encryption_algorithm" "text" DEFAULT 'AES-256-GCM'::"text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "encrypted_data_data_type_check" CHECK (("data_type" = ANY (ARRAY['cve_description'::"text", 'api_token'::"text", 'user_credential'::"text", 'backup_file'::"text", 'configuration'::"text"])))
);


ALTER TABLE "public"."encrypted_data" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."external_resources" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "url" "text" NOT NULL,
    "is_online" boolean DEFAULT true NOT NULL,
    "last_checked_at" timestamp with time zone,
    "last_online_at" timestamp with time zone,
    "last_offline_at" timestamp with time zone,
    "consecutive_failures" integer DEFAULT 0 NOT NULL,
    "notification_sent" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."external_resources" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."heartbeats" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid" NOT NULL,
    "status" "text" NOT NULL,
    "latency_ms" integer,
    "plugin_version" "text",
    "wordpress_version" "text",
    "php_version" "text",
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "heartbeats_status_check" CHECK (("status" = ANY (ARRAY['online'::"text", 'offline'::"text", 'error'::"text"])))
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.02');


ALTER TABLE "public"."heartbeats" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ip_reputation" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "ip_address" "text" NOT NULL,
    "total_alerts" integer DEFAULT 0 NOT NULL,
    "sites_affected" integer DEFAULT 0 NOT NULL,
    "site_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "domains" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "event_types" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "alerts_critical" integer DEFAULT 0 NOT NULL,
    "alerts_high" integer DEFAULT 0 NOT NULL,
    "alerts_medium" integer DEFAULT 0 NOT NULL,
    "alerts_low" integer DEFAULT 0 NOT NULL,
    "first_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."ip_reputation" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."join_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reviewed_at" timestamp with time zone,
    "reviewed_by" "uuid",
    "deny_reason" "text"
);


ALTER TABLE "public"."join_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."login_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "identifier" "text" NOT NULL,
    "attempt_type" "text" NOT NULL,
    "success" boolean DEFAULT false NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb"
);


ALTER TABLE "public"."login_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."manual_alert_group_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "alert_id" "uuid" NOT NULL,
    "added_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."manual_alert_group_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."manual_alert_groups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "color" "text" DEFAULT '#3b82f6'::"text",
    "user_id" "uuid" NOT NULL,
    "site_id" "uuid",
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "alert_count" integer DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "resolved_at" timestamp with time zone,
    "acknowledged_at" timestamp with time zone,
    "assigned_to" "uuid",
    "auto_group_key" "text",
    "auto_group_kind" "text",
    "first_seen_at" timestamp with time zone,
    "last_seen_at" timestamp with time zone,
    CONSTRAINT "manual_alert_groups_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'acknowledged'::"text", 'resolved'::"text"])))
);


ALTER TABLE "public"."manual_alert_groups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."membership_tiers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tier_code" "text" NOT NULL,
    "tier_name" "text" NOT NULL,
    "tier_level" integer NOT NULL,
    "max_domains" integer NOT NULL,
    "max_reports" integer NOT NULL,
    "alert_retention_days" integer NOT NULL,
    "base_price" numeric(10,2) DEFAULT 0.00 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."membership_tiers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."mitigation_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid",
    "alert_id" "text",
    "ip_address" "inet" NOT NULL,
    "action" "text" NOT NULL,
    "duration" "text",
    "duration_seconds" integer,
    "executed_by" "text",
    "details" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."mitigation_logs" OWNER TO "postgres";


COMMENT ON TABLE "public"."mitigation_logs" IS 'Security mitigation logs with RLS enabled. Users can only view logs for their own sites. System can create/update logs via edge functions.';



CREATE TABLE IF NOT EXISTS "public"."notification_rules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "rule_type" "text" NOT NULL,
    "smtp_account_id" "uuid" NOT NULL,
    "recipients" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "conditions" "jsonb" DEFAULT '{"site_ids": [], "severities": [], "alert_types": []}'::"jsonb" NOT NULL,
    "digest_frequency" "text",
    "digest_hour" integer,
    "digest_day" integer,
    "last_digest_run" timestamp with time zone,
    "next_digest_run" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "email_subject" "text" DEFAULT 'Alerta de seguridad - {dominio} - {severidad}'::"text",
    "email_body" "text" DEFAULT 'Se ha detectado una alerta de seguridad en {dominio}.

Severidad: {severidad}
Tipo: {tipo}
Descripción: {descripcion}

Accede al SIEM para más detalles.'::"text",
    CONSTRAINT "notification_rules_digest_day_check" CHECK ((("digest_day" >= 0) AND ("digest_day" <= 6))),
    CONSTRAINT "notification_rules_digest_frequency_check" CHECK (("digest_frequency" = ANY (ARRAY['daily'::"text", 'weekly'::"text"]))),
    CONSTRAINT "notification_rules_digest_hour_check" CHECK ((("digest_hour" >= 0) AND ("digest_hour" <= 23))),
    CONSTRAINT "notification_rules_rule_type_check" CHECK (("rule_type" = ANY (ARRAY['realtime'::"text", 'digest'::"text"])))
);


ALTER TABLE "public"."notification_rules" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."organization_access_waitlist" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "email" "text",
    "full_name" "text",
    "attempted_organization_name" "text",
    "active_organizations" integer DEFAULT 0 NOT NULL,
    "max_active_organizations" integer DEFAULT 10 NOT NULL,
    "source" "text" DEFAULT 'create_organization_cap'::"text" NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notified_at" timestamp with time zone
);


ALTER TABLE "public"."organization_access_waitlist" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."organization_settings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "setting_key" "text" NOT NULL,
    "setting_value" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."organization_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."organizations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "siem_id" "text" NOT NULL,
    "join_password" "text" DEFAULT "upper"(SUBSTRING("md5"(("random"())::"text") FROM 1 FOR 10)) NOT NULL
);


ALTER TABLE "public"."organizations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."password_resets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_email" "text" NOT NULL,
    "token_hash" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "used" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "used_at" timestamp with time zone,
    "ip_address" "inet"
);


ALTER TABLE "public"."password_resets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pilot_access_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "pilot_company_id" "uuid" NOT NULL,
    "session_token" "text" NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone
);


ALTER TABLE "public"."pilot_access_sessions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pilot_companies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_name" "text" NOT NULL,
    "company_code" "text" NOT NULL,
    "password_hash" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "max_users" integer DEFAULT 5 NOT NULL,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "notes" "text"
);


ALTER TABLE "public"."pilot_companies" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."polar_webhook_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_id" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "status" "text" DEFAULT 'received'::"text" NOT NULL,
    "payload" "jsonb",
    "error" "text",
    "processed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."polar_webhook_logs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pricing_tiers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "min_domains" integer NOT NULL,
    "max_domains" integer NOT NULL,
    "price_per_domain" numeric(5,2) NOT NULL,
    "tier_name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."pricing_tiers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "email" "text",
    "full_name" "text",
    "company" "text",
    "position" "text",
    "phone" "text",
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "email_verified" boolean DEFAULT false NOT NULL,
    "organization_id" "uuid",
    "username" "text",
    "pilot_company_id" "uuid",
    "language" "text" DEFAULT 'es'::"text" NOT NULL,
    "is_demo" boolean DEFAULT false NOT NULL,
    CONSTRAINT "profiles_language_check" CHECK (("language" = ANY (ARRAY['es'::"text", 'en'::"text"]))),
    CONSTRAINT "profiles_username_or_email_required" CHECK ((("username" IS NOT NULL) OR ("email" IS NOT NULL)))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."public_pricing_summary" WITH ("security_invoker"='true') AS
 SELECT "tier_name",
    "min_domains",
    "max_domains",
    "price_per_domain"
   FROM "public"."pricing_tiers"
  ORDER BY "min_domains";


ALTER VIEW "public"."public_pricing_summary" OWNER TO "postgres";


COMMENT ON VIEW "public"."public_pricing_summary" IS 'Public pricing view with SECURITY INVOKER enabled - respects querying user RLS policies, not creator privileges';



CREATE TABLE IF NOT EXISTS "public"."report_automations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "organization_id" "uuid",
    "template_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "site_ids" "uuid"[] DEFAULT '{}'::"uuid"[],
    "frequency" "text" DEFAULT 'monthly'::"text" NOT NULL,
    "day_of_execution" integer DEFAULT 1,
    "hour_of_execution" integer DEFAULT 9,
    "timezone" "text" DEFAULT 'Europe/Madrid'::"text",
    "period_type" "text" DEFAULT 'previous_month'::"text",
    "email_enabled" boolean DEFAULT true,
    "recipients" "text"[] DEFAULT '{}'::"text"[],
    "email_subject" "text",
    "email_body" "text",
    "enabled" boolean DEFAULT true,
    "last_run" timestamp with time zone,
    "next_run" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "minute_of_execution" smallint DEFAULT 0,
    "report_format" "text" DEFAULT 'pdf'::"text",
    "report_filename" "text" DEFAULT 'informe-seguridad-{sitio}-{periodo}'::"text",
    "smtp_account_id" "uuid",
    CONSTRAINT "report_automations_frequency_check" CHECK (("frequency" = ANY (ARRAY['weekly'::"text", 'monthly'::"text", 'quarterly'::"text", 'custom'::"text"])))
);


ALTER TABLE "public"."report_automations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."report_delivery_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "automation_id" "uuid",
    "report_name" "text" NOT NULL,
    "report_format" "text" DEFAULT 'pdf'::"text" NOT NULL,
    "period_start" timestamp with time zone,
    "period_end" timestamp with time zone,
    "sites_filter" "uuid"[],
    "recipients" "text"[] DEFAULT '{}'::"text"[],
    "send_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "error_message" "text",
    "file_size" integer,
    "generation_params" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "download_url" "text"
);


ALTER TABLE "public"."report_delivery_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."report_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "scheduled_report_id" "uuid",
    "name" "text" NOT NULL,
    "report_type" "text" NOT NULL,
    "file_format" "text" DEFAULT 'pdf'::"text" NOT NULL,
    "file_size" integer,
    "generated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "parameters" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'completed'::"text" NOT NULL,
    "error_message" "text",
    "download_url" "text",
    "branding_config" "jsonb" DEFAULT '{}'::"jsonb",
    "sections_config" "jsonb" DEFAULT '{}'::"jsonb",
    "date_range_start" timestamp with time zone,
    "date_range_end" timestamp with time zone,
    "sites_filter" "text"[],
    "severity_filter" "text"[],
    "status_filter" "text"[],
    "event_types_filter" "text"[],
    "template_id" "uuid",
    "automation_id" "uuid",
    "generation_type" "text" DEFAULT 'manual'::"text",
    "recipients_sent" "text"[] DEFAULT '{}'::"text"[],
    "send_status" "text" DEFAULT 'not_sent'::"text",
    "period_start" timestamp with time zone,
    "period_end" timestamp with time zone,
    CONSTRAINT "report_history_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'generating'::"text", 'completed'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."report_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."report_templates" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "organization_id" "uuid",
    "name" "text" NOT NULL,
    "description" "text",
    "logo_url" "text",
    "company_name" "text",
    "primary_color" "text" DEFAULT '#0F172A'::"text",
    "secondary_color" "text" DEFAULT '#325FE8'::"text",
    "footer_text" "text",
    "cover_title" "text",
    "cover_subtitle" "text",
    "language" "text" DEFAULT 'es'::"text" NOT NULL,
    "date_format" "text" DEFAULT 'dd/MM/yyyy'::"text" NOT NULL,
    "sections" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "custom_observations" "text",
    "is_default" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."report_templates" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduled_plan_changes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "target_tier_code" "text" NOT NULL,
    "target_domains" integer NOT NULL,
    "timing" "text" NOT NULL,
    "effective_on" timestamp with time zone NOT NULL,
    "status" "text" DEFAULT 'scheduled'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "keep_domain_ids" "jsonb",
    "keep_report_ids" "jsonb",
    "paused_reason" "text",
    "notification_3d_sent_at" timestamp with time zone,
    "target_billing_interval" "text",
    CONSTRAINT "scheduled_plan_changes_status_check" CHECK (("status" = ANY (ARRAY['scheduled'::"text", 'pending_payment'::"text", 'paused_past_due'::"text", 'applied'::"text", 'cancelled'::"text", 'failed'::"text"]))),
    CONSTRAINT "scheduled_plan_changes_target_billing_interval_check" CHECK ((("target_billing_interval" IS NULL) OR ("target_billing_interval" = ANY (ARRAY['monthly'::"text", 'annual'::"text"])))),
    CONSTRAINT "scheduled_plan_changes_target_domains_check" CHECK (("target_domains" > 0)),
    CONSTRAINT "scheduled_plan_changes_target_tier_code_check" CHECK (("target_tier_code" = ANY (ARRAY['tier0'::"text", 'tier1'::"text", 'tier2'::"text"]))),
    CONSTRAINT "scheduled_plan_changes_timing_check" CHECK (("timing" = ANY (ARRAY['now'::"text", 'end_of_period'::"text"])))
);


ALTER TABLE "public"."scheduled_plan_changes" OWNER TO "postgres";


COMMENT ON COLUMN "public"."scheduled_plan_changes"."keep_domain_ids" IS 'Array of domain IDs to keep when plan changes';



COMMENT ON COLUMN "public"."scheduled_plan_changes"."keep_report_ids" IS 'Array of report IDs to keep when plan changes';



CREATE TABLE IF NOT EXISTS "public"."scheduled_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "report_type" "text" NOT NULL,
    "schedule_cron" "text" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "last_run" timestamp with time zone,
    "next_run" timestamp with time zone,
    "config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "recipients" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "template_config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "scheduled_reports_report_type_check" CHECK (("report_type" = ANY (ARRAY['executive'::"text", 'technical'::"text", 'cve'::"text"])))
);


ALTER TABLE "public"."scheduled_reports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."security_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "action_type" "text" NOT NULL,
    "resource_type" "text",
    "resource_id" "uuid",
    "ip_address" "inet",
    "user_agent" "text",
    "risk_score" integer DEFAULT 0,
    "correlation_id" "text",
    "session_id" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "security_audit_log_action_type_check" CHECK (("action_type" = ANY (ARRAY['login'::"text", 'logout'::"text", 'data_access'::"text", 'config_change'::"text", 'token_issue'::"text", 'token_revoke'::"text", 'backup_create'::"text", 'backup_restore'::"text", 'alert_create'::"text", 'alert_update'::"text", 'site_create'::"text", 'site_update'::"text", 'site_delete'::"text"]))),
    CONSTRAINT "security_audit_log_resource_type_check" CHECK (("resource_type" = ANY (ARRAY['user'::"text", 'site'::"text", 'alert'::"text", 'backup'::"text", 'token'::"text", 'config'::"text", 'system'::"text"]))),
    CONSTRAINT "security_audit_log_risk_score_check" CHECK ((("risk_score" >= 0) AND ("risk_score" <= 100)))
);


ALTER TABLE "public"."security_audit_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."security_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_type" "text" NOT NULL,
    "severity" "text" DEFAULT 'medium'::"text" NOT NULL,
    "source_ip" "inet",
    "user_id" "uuid",
    "description" "text" NOT NULL,
    "auto_resolved" boolean DEFAULT false,
    "resolved_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "security_events_event_type_check" CHECK (("event_type" = ANY (ARRAY['suspicious_login'::"text", 'brute_force'::"text", 'rate_limit_exceeded'::"text", 'anomalous_access'::"text", 'ddos_attempt'::"text", 'token_abuse'::"text", 'data_breach_attempt'::"text"]))),
    CONSTRAINT "security_events_severity_check" CHECK (("severity" = ANY (ARRAY['low'::"text", 'medium'::"text", 'high'::"text", 'critical'::"text"])))
);


ALTER TABLE "public"."security_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."siem_credentials" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "username" "text" NOT NULL,
    "password_hash" "text" NOT NULL,
    "created_by_user_id" "uuid" NOT NULL,
    "is_used" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "failed_attempts" integer DEFAULT 0,
    "locked_until" timestamp with time zone,
    "last_failed_attempt" timestamp with time zone
);


ALTER TABLE "public"."siem_credentials" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_auto_update_config" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid" NOT NULL,
    "auto_update_plugins" boolean DEFAULT false NOT NULL,
    "auto_update_themes" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."site_auto_update_config" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_configurations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid" NOT NULL,
    "config_key" "text" NOT NULL,
    "config_value" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."site_configurations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_info" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid" NOT NULL,
    "wordpress_version" "text" NOT NULL,
    "php_version" "text",
    "mysql_version" "text",
    "plugins" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "themes" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "last_scan" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE ONLY "public"."site_info" REPLICA IDENTITY FULL;


ALTER TABLE "public"."site_info" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_tokens" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid" NOT NULL,
    "token_hash" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."site_tokens" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_update_exclusions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid" NOT NULL,
    "component_slug" "text" NOT NULL,
    "component_type" "text" NOT NULL,
    "reason" "text",
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."site_update_exclusions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."smtp_accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "label" "text" NOT NULL,
    "host" "text" NOT NULL,
    "port" integer DEFAULT 587 NOT NULL,
    "encryption" "text" DEFAULT 'starttls'::"text" NOT NULL,
    "username" "text",
    "password" "text",
    "from_email" "text" NOT NULL,
    "from_name" "text",
    "last_test_at" timestamp with time zone,
    "last_test_success" boolean,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."smtp_accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stripe_webhook_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_type" "text" NOT NULL,
    "event_id" "text" NOT NULL,
    "status" "text" NOT NULL,
    "error_message" "text",
    "payload" "jsonb",
    "processed_at" timestamp with time zone DEFAULT "now"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "stripe_webhook_logs_status_check" CHECK (("status" = ANY (ARRAY['processing'::"text", 'processed'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."stripe_webhook_logs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."support_close_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "message_id" "uuid",
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '48:00:00'::interval) NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "resolved_at" timestamp with time zone,
    CONSTRAINT "support_close_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'accepted'::"text", 'declined'::"text", 'cancelled'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."support_close_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."support_conversations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "opened_by" "uuid" NOT NULL,
    "notification_email" "text" NOT NULL,
    "subject" "text" NOT NULL,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "opened_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "closed_at" timestamp with time zone,
    "closed_by" "text",
    "last_message_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "unread_for_user" integer DEFAULT 0 NOT NULL,
    "unread_for_admin" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "support_conversations_closed_by_check" CHECK (("closed_by" = ANY (ARRAY['user'::"text", 'admin'::"text"]))),
    CONSTRAINT "support_conversations_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'awaiting_user'::"text", 'awaiting_admin'::"text", 'resolved'::"text"])))
);


ALTER TABLE "public"."support_conversations" OWNER TO "postgres";


COMMENT ON TABLE "public"."support_conversations" IS 'Support tickets. One active per org.';



CREATE TABLE IF NOT EXISTS "public"."support_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "sender_type" "text" NOT NULL,
    "sender_user_id" "uuid",
    "body" "text" DEFAULT ''::"text" NOT NULL,
    "attachments" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_auto" boolean DEFAULT false NOT NULL,
    "message_type" "text" DEFAULT 'text'::"text" NOT NULL,
    CONSTRAINT "support_messages_message_type_check" CHECK (("message_type" = ANY (ARRAY['text'::"text", 'close_request'::"text"]))),
    CONSTRAINT "support_messages_sender_type_check" CHECK (("sender_type" = ANY (ARRAY['user'::"text", 'admin'::"text"])))
);


ALTER TABLE "public"."support_messages" OWNER TO "postgres";


COMMENT ON TABLE "public"."support_messages" IS 'Chat messages within a support conversation.';



COMMENT ON COLUMN "public"."support_messages"."is_auto" IS 'TRUE si el mensaje fue generado automaticamente por el sistema (ej. acuse de recibo). FALSE para mensajes humanos.';



CREATE TABLE IF NOT EXISTS "public"."support_settings" (
    "organization_id" "uuid" NOT NULL,
    "notification_email" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notification_emails" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    CONSTRAINT "support_settings_emails_not_empty" CHECK (("array_length"("notification_emails", 1) >= 1))
);


ALTER TABLE "public"."support_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."support_settings" IS 'Per-org support config (notification email picked once).';



COMMENT ON COLUMN "public"."support_settings"."notification_emails" IS 'Lista de emails que reciben notificaciones de soporte. Reemplaza a notification_email (que queda como hint del primario). Limite logico aplicado en edge function: 1..5 emails.';



CREATE TABLE IF NOT EXISTS "public"."system_activity_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "activity_type" "text" NOT NULL,
    "description" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.02');


ALTER TABLE "public"."system_activity_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."system_configurations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "config_key" "text" NOT NULL,
    "config_value" "text" NOT NULL,
    "description" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."system_configurations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."terms_acceptances" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "email" "text" NOT NULL,
    "terms_version" "text" DEFAULT '2025-10-09'::"text" NOT NULL,
    "accepted_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."terms_acceptances" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tier_domain_pricing" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "membership_tier_id" "uuid" NOT NULL,
    "min_domains" integer NOT NULL,
    "max_domains" integer NOT NULL,
    "price_per_domain" numeric(10,2) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."tier_domain_pricing" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."token_audit" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "token_id" "text" NOT NULL,
    "site_id" "uuid",
    "action" "text" NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "anomaly_score" integer DEFAULT 0,
    "correlation_id" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "token_audit_action_check" CHECK (("action" = ANY (ARRAY['issued'::"text", 'used'::"text", 'revoked'::"text", 'expired'::"text", 'validated'::"text", 'failed_validation'::"text"]))),
    CONSTRAINT "token_audit_anomaly_score_check" CHECK ((("anomaly_score" >= 0) AND ("anomaly_score" <= 100)))
);


ALTER TABLE "public"."token_audit" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tutorial_video_views" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tutorial_video_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "organization_id" "uuid",
    "action" "text" DEFAULT 'open'::"text" NOT NULL,
    "viewed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "tutorial_video_views_action_check" CHECK (("action" = ANY (ARRAY['open'::"text", 'play'::"text", 'youtube'::"text"])))
);


ALTER TABLE "public"."tutorial_video_views" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tutorial_videos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "youtube_url" "text" NOT NULL,
    "youtube_video_id" "text" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "category" "text" DEFAULT 'General'::"text" NOT NULL,
    "tags" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "thumbnail_url" "text",
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_published" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."tutorial_videos" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."update_announcements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "version" "text",
    "content" "text" NOT NULL,
    "announcement_type" "text" DEFAULT 'general'::"text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "published_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."update_announcements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_feedback" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "email" "text",
    "feedback_type" "text" NOT NULL,
    "feedback_value" "text" NOT NULL,
    "feedback_detail" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."user_feedback" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "notification_type" "text" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "reference_id" "text",
    "is_read" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.02');


ALTER TABLE "public"."user_notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_roles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "public"."app_role" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."user_roles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "session_id" "text" NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "location" "text",
    "is_current" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_activity" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "terminated_at" timestamp with time zone,
    "security_flags" "jsonb" DEFAULT '{}'::"jsonb",
    "login_attempts" integer DEFAULT 0,
    "last_failed_login" timestamp with time zone
);


ALTER TABLE "public"."user_sessions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "stripe_customer_id" "text",
    "stripe_subscription_id" "text",
    "active_domains" integer DEFAULT 0 NOT NULL,
    "max_domains" integer DEFAULT 1 NOT NULL,
    "monthly_cost" numeric(10,2) DEFAULT 0.00 NOT NULL,
    "billing_cycle_start" "date" DEFAULT CURRENT_DATE NOT NULL,
    "billing_cycle_end" "date" DEFAULT (CURRENT_DATE + '1 mon'::interval) NOT NULL,
    "subscription_status" "text" DEFAULT 'active'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "membership_tier_id" "uuid" NOT NULL,
    "current_reports_count" integer DEFAULT 0 NOT NULL,
    "current_period_start" timestamp with time zone,
    "current_period_end" timestamp with time zone,
    "cancel_at_period_end" boolean DEFAULT false,
    "cancelled_at" timestamp with time zone,
    "billing_provider" "text" DEFAULT 'stripe'::"text" NOT NULL,
    "polar_customer_id" "text",
    "polar_subscription_id" "text",
    "billing_status_source" "text",
    "last_billing_sync_at" timestamp with time zone,
    "migration_status" "text" DEFAULT 'none'::"text" NOT NULL,
    "billing_interval" "text" DEFAULT 'monthly'::"text" NOT NULL,
    CONSTRAINT "user_subscriptions_billing_interval_check" CHECK (("billing_interval" = ANY (ARRAY['monthly'::"text", 'annual'::"text"]))),
    CONSTRAINT "user_subscriptions_billing_provider_check" CHECK (("billing_provider" = ANY (ARRAY['stripe'::"text", 'polar'::"text"]))),
    CONSTRAINT "user_subscriptions_migration_status_check" CHECK (("migration_status" = ANY (ARRAY['none'::"text", 'polar_checkout_pending'::"text", 'polar_trial_active'::"text", 'completed'::"text", 'expired_unpaid'::"text"])))
);


ALTER TABLE "public"."user_subscriptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."siemwp_blacklist" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "ip_address" "inet" NOT NULL,
    "reason" "text" NOT NULL,
    "category" "text" DEFAULT 'malicious'::"text" NOT NULL,
    "severity" "text" DEFAULT 'high'::"text" NOT NULL,
    "added_by" "uuid",
    "is_active" boolean DEFAULT true NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."siemwp_blacklist" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."waitlist_subscribers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "name" "text" NOT NULL,
    "locale" "text" DEFAULT 'es'::"text" NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notified_at" timestamp with time zone,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL
);


ALTER TABLE "public"."waitlist_subscribers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wordpress_alerts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_id" "uuid" NOT NULL,
    "alert_type" "text" NOT NULL,
    "severity" "text" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "metadata" "jsonb",
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "mitigation_status" "text" DEFAULT 'none'::"text",
    "mitigation_duration" "text",
    "mitigation_executed_at" timestamp with time zone,
    "assigned_to" "uuid",
    "resolution_note" "text",
    CONSTRAINT "wordpress_alerts_severity_check" CHECK (("severity" = ANY (ARRAY['low'::"text", 'medium'::"text", 'high'::"text", 'critical'::"text"]))),
    CONSTRAINT "wordpress_alerts_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'acknowledged'::"text", 'resolved'::"text", 'muted'::"text"])))
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.02');


ALTER TABLE "public"."wordpress_alerts" OWNER TO "postgres";


COMMENT ON TABLE "public"."wordpress_alerts" IS 'Not written to: all alerts use the "alerts" table.';



ALTER TABLE ONLY "public"."alert_correlations"
    ADD CONSTRAINT "alert_correlations_parent_alert_id_child_alert_id_key" UNIQUE ("parent_alert_id", "child_alert_id");



ALTER TABLE ONLY "public"."alert_correlations"
    ADD CONSTRAINT "alert_correlations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."alert_dedup_cache"
    ADD CONSTRAINT "alert_dedup_cache_cache_key_key" UNIQUE ("cache_key");



ALTER TABLE ONLY "public"."alert_dedup_cache"
    ADD CONSTRAINT "alert_dedup_cache_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."alert_groups"
    ADD CONSTRAINT "alert_groups_pkey" PRIMARY KEY ("dedup_key");



ALTER TABLE ONLY "public"."alert_read_state"
    ADD CONSTRAINT "alert_read_state_pkey" PRIMARY KEY ("user_id", "alert_event_uuid");



ALTER TABLE ONLY "public"."alert_silences"
    ADD CONSTRAINT "alert_silences_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_pkey" PRIMARY KEY ("event_uuid");



ALTER TABLE ONLY "public"."announcement_dismissals"
    ADD CONSTRAINT "announcement_dismissals_announcement_id_user_id_key" UNIQUE ("announcement_id", "user_id");



ALTER TABLE ONLY "public"."announcement_dismissals"
    ADD CONSTRAINT "announcement_dismissals_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."api_usage_logs"
    ADD CONSTRAINT "api_usage_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."backup_jobs"
    ADD CONSTRAINT "backup_jobs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."blocked_ips"
    ADD CONSTRAINT "blocked_ips_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bulk_pairing_attempts"
    ADD CONSTRAINT "bulk_pairing_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bulk_pairing_batches"
    ADD CONSTRAINT "bulk_pairing_batches_key_hash_key" UNIQUE ("key_hash");



ALTER TABLE ONLY "public"."bulk_pairing_batches"
    ADD CONSTRAINT "bulk_pairing_batches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."capacity_alert_state"
    ADD CONSTRAINT "capacity_alert_state_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."domain_templates"
    ADD CONSTRAINT "domain_templates_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."email_verifications"
    ADD CONSTRAINT "email_verifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."encrypted_data"
    ADD CONSTRAINT "encrypted_data_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."external_resources"
    ADD CONSTRAINT "external_resources_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."heartbeats"
    ADD CONSTRAINT "heartbeats_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ip_reputation"
    ADD CONSTRAINT "ip_reputation_organization_id_ip_address_key" UNIQUE ("organization_id", "ip_address");



ALTER TABLE ONLY "public"."ip_reputation"
    ADD CONSTRAINT "ip_reputation_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."join_requests"
    ADD CONSTRAINT "join_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."join_requests"
    ADD CONSTRAINT "join_requests_user_id_organization_id_key" UNIQUE ("user_id", "organization_id");



ALTER TABLE ONLY "public"."login_attempts"
    ADD CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."manual_alert_group_members"
    ADD CONSTRAINT "manual_alert_group_members_group_id_alert_id_key" UNIQUE ("group_id", "alert_id");



ALTER TABLE ONLY "public"."manual_alert_group_members"
    ADD CONSTRAINT "manual_alert_group_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."manual_alert_groups"
    ADD CONSTRAINT "manual_alert_groups_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."membership_tiers"
    ADD CONSTRAINT "membership_tiers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."membership_tiers"
    ADD CONSTRAINT "membership_tiers_tier_code_key" UNIQUE ("tier_code");



ALTER TABLE ONLY "public"."membership_tiers"
    ADD CONSTRAINT "membership_tiers_tier_level_key" UNIQUE ("tier_level");



ALTER TABLE ONLY "public"."mitigation_logs"
    ADD CONSTRAINT "mitigation_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notification_rules"
    ADD CONSTRAINT "notification_rules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organization_access_waitlist"
    ADD CONSTRAINT "organization_access_waitlist_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organization_settings"
    ADD CONSTRAINT "organization_settings_organization_id_setting_key_key" UNIQUE ("organization_id", "setting_key");



ALTER TABLE ONLY "public"."organization_settings"
    ADD CONSTRAINT "organization_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_siem_id_key" UNIQUE ("siem_id");



ALTER TABLE ONLY "public"."password_resets"
    ADD CONSTRAINT "password_resets_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pilot_access_sessions"
    ADD CONSTRAINT "pilot_access_sessions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pilot_access_sessions"
    ADD CONSTRAINT "pilot_access_sessions_session_token_key" UNIQUE ("session_token");



ALTER TABLE ONLY "public"."pilot_companies"
    ADD CONSTRAINT "pilot_companies_company_code_key" UNIQUE ("company_code");



ALTER TABLE ONLY "public"."pilot_companies"
    ADD CONSTRAINT "pilot_companies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."polar_webhook_logs"
    ADD CONSTRAINT "polar_webhook_logs_event_id_key" UNIQUE ("event_id");



ALTER TABLE ONLY "public"."polar_webhook_logs"
    ADD CONSTRAINT "polar_webhook_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pricing_tiers"
    ADD CONSTRAINT "pricing_tiers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_username_key" UNIQUE ("username");



ALTER TABLE ONLY "public"."report_automations"
    ADD CONSTRAINT "report_automations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."report_delivery_log"
    ADD CONSTRAINT "report_delivery_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."report_history"
    ADD CONSTRAINT "report_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."report_templates"
    ADD CONSTRAINT "report_templates_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduled_plan_changes"
    ADD CONSTRAINT "scheduled_plan_changes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduled_reports"
    ADD CONSTRAINT "scheduled_reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."security_audit_log"
    ADD CONSTRAINT "security_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."security_events"
    ADD CONSTRAINT "security_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."siem_credentials"
    ADD CONSTRAINT "siem_credentials_organization_id_username_key" UNIQUE ("organization_id", "username");



ALTER TABLE ONLY "public"."siem_credentials"
    ADD CONSTRAINT "siem_credentials_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_auto_update_config"
    ADD CONSTRAINT "site_auto_update_config_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_auto_update_config"
    ADD CONSTRAINT "site_auto_update_config_site_id_key" UNIQUE ("site_id");



ALTER TABLE ONLY "public"."site_configurations"
    ADD CONSTRAINT "site_configurations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_configurations"
    ADD CONSTRAINT "site_configurations_site_id_config_key_key" UNIQUE ("site_id", "config_key");



ALTER TABLE ONLY "public"."site_info"
    ADD CONSTRAINT "site_info_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_tokens"
    ADD CONSTRAINT "site_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_tokens"
    ADD CONSTRAINT "site_tokens_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."site_update_exclusions"
    ADD CONSTRAINT "site_update_exclusions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_update_exclusions"
    ADD CONSTRAINT "site_update_exclusions_site_id_component_slug_component_typ_key" UNIQUE ("site_id", "component_slug", "component_type");



ALTER TABLE ONLY "public"."sites"
    ADD CONSTRAINT "sites_domain_user_unique" UNIQUE ("domain", "user_id");



ALTER TABLE ONLY "public"."sites"
    ADD CONSTRAINT "sites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."smtp_accounts"
    ADD CONSTRAINT "smtp_accounts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stripe_webhook_logs"
    ADD CONSTRAINT "stripe_webhook_logs_event_id_key" UNIQUE ("event_id");



ALTER TABLE ONLY "public"."stripe_webhook_logs"
    ADD CONSTRAINT "stripe_webhook_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."support_close_requests"
    ADD CONSTRAINT "support_close_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."support_conversations"
    ADD CONSTRAINT "support_conversations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."support_messages"
    ADD CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."support_settings"
    ADD CONSTRAINT "support_settings_pkey" PRIMARY KEY ("organization_id");



ALTER TABLE ONLY "public"."system_activity_log"
    ADD CONSTRAINT "system_activity_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."system_configurations"
    ADD CONSTRAINT "system_configurations_config_key_key" UNIQUE ("config_key");



ALTER TABLE ONLY "public"."system_configurations"
    ADD CONSTRAINT "system_configurations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."terms_acceptances"
    ADD CONSTRAINT "terms_acceptances_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tier_domain_pricing"
    ADD CONSTRAINT "tier_domain_pricing_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."token_audit"
    ADD CONSTRAINT "token_audit_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tutorial_video_views"
    ADD CONSTRAINT "tutorial_video_views_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tutorial_videos"
    ADD CONSTRAINT "tutorial_videos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."update_announcements"
    ADD CONSTRAINT "update_announcements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_feedback"
    ADD CONSTRAINT "user_feedback_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_notifications"
    ADD CONSTRAINT "user_notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_user_id_role_key" UNIQUE ("user_id", "role");



ALTER TABLE ONLY "public"."user_sessions"
    ADD CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."siemwp_blacklist"
    ADD CONSTRAINT "siemwp_blacklist_ip_address_key" UNIQUE ("ip_address");



ALTER TABLE ONLY "public"."siemwp_blacklist"
    ADD CONSTRAINT "siemwp_blacklist_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."waitlist_subscribers"
    ADD CONSTRAINT "waitlist_subscribers_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."waitlist_subscribers"
    ADD CONSTRAINT "waitlist_subscribers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wordpress_alerts"
    ADD CONSTRAINT "wordpress_alerts_pkey" PRIMARY KEY ("id");



CREATE INDEX "idx_alert_correlations_child" ON "public"."alert_correlations" USING "btree" ("child_alert_id");



CREATE INDEX "idx_alert_correlations_parent" ON "public"."alert_correlations" USING "btree" ("parent_alert_id");



CREATE INDEX "idx_alert_dedup_cache_expires" ON "public"."alert_dedup_cache" USING "btree" ("expires_at");



CREATE INDEX "idx_alert_dedup_cache_key" ON "public"."alert_dedup_cache" USING "btree" ("cache_key");



CREATE INDEX "idx_alert_groups_event_type" ON "public"."alert_groups" USING "btree" ("event_type");



CREATE INDEX "idx_alert_groups_site_id" ON "public"."alert_groups" USING "btree" ("site_id");



CREATE INDEX "idx_alert_read_state_user" ON "public"."alert_read_state" USING "btree" ("user_id");



CREATE INDEX "idx_alert_silences_site_id" ON "public"."alert_silences" USING "btree" ("site_id");



CREATE INDEX "idx_alerts_assigned_to" ON "public"."alerts" USING "btree" ("assigned_to");



CREATE INDEX "idx_alerts_domain" ON "public"."alerts" USING "btree" ("domain");



CREATE INDEX "idx_alerts_domain_detected_at" ON "public"."alerts" USING "btree" ("domain", "detected_at" DESC);



CREATE INDEX "idx_alerts_event_type" ON "public"."alerts" USING "btree" ("event_type");



CREATE INDEX "idx_alerts_event_type_severity" ON "public"."alerts" USING "btree" ("event_type", "severity");



CREATE INDEX "idx_alerts_ip_reputation_pending" ON "public"."alerts" USING "btree" ("created_at") WHERE ("ip_reputation_processed" = false);



CREATE INDEX "idx_alerts_occurred_at" ON "public"."alerts" USING "btree" ("occurred_at" DESC);



CREATE INDEX "idx_alerts_scheduled_deletion" ON "public"."alerts" USING "btree" ("scheduled_deletion_at") WHERE ("scheduled_deletion_at" IS NOT NULL);



CREATE INDEX "idx_alerts_severity" ON "public"."alerts" USING "btree" ("severity");



CREATE INDEX "idx_alerts_site_id" ON "public"."alerts" USING "btree" ("site_id");



CREATE INDEX "idx_alerts_site_id_created_at" ON "public"."alerts" USING "btree" ("site_id", "created_at" DESC);



CREATE INDEX "idx_alerts_site_occurred" ON "public"."alerts" USING "btree" ("site_id", "occurred_at" DESC);



CREATE INDEX "idx_alerts_site_status" ON "public"."alerts" USING "btree" ("site_id", "status");



CREATE INDEX "idx_alerts_site_status_open" ON "public"."alerts" USING "btree" ("site_id", "status") WHERE ("status" = 'open'::"text");



CREATE INDEX "idx_alerts_status" ON "public"."alerts" USING "btree" ("status");



CREATE INDEX "idx_announcement_dismissals_user_id" ON "public"."announcement_dismissals" USING "btree" ("user_id");



CREATE INDEX "idx_api_keys_active" ON "public"."api_keys" USING "btree" ("user_id", "is_active") WHERE ("is_active" = true);



CREATE INDEX "idx_api_keys_user_id" ON "public"."api_keys" USING "btree" ("user_id");



CREATE INDEX "idx_api_usage_logs_created_at" ON "public"."api_usage_logs" USING "btree" ("created_at");



CREATE INDEX "idx_backup_jobs_status" ON "public"."backup_jobs" USING "btree" ("status");



CREATE INDEX "idx_blocked_ips_active" ON "public"."blocked_ips" USING "btree" ("is_active", "expires_at");



CREATE INDEX "idx_blocked_ips_site_ip" ON "public"."blocked_ips" USING "btree" ("site_id", "ip_address");



CREATE INDEX "idx_bulk_pairing_attempts_batch_created" ON "public"."bulk_pairing_attempts" USING "btree" ("batch_id", "created_at" DESC);



CREATE UNIQUE INDEX "idx_bulk_pairing_attempts_batch_domain" ON "public"."bulk_pairing_attempts" USING "btree" ("batch_id", "domain");



CREATE INDEX "idx_bulk_pairing_batches_user_created" ON "public"."bulk_pairing_batches" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "idx_delivery_log_org_created" ON "public"."report_delivery_log" USING "btree" ("organization_id", "created_at" DESC);



CREATE INDEX "idx_domain_templates_organization_id" ON "public"."domain_templates" USING "btree" ("organization_id");



CREATE INDEX "idx_domain_templates_user_id" ON "public"."domain_templates" USING "btree" ("user_id");



CREATE INDEX "idx_email_verifications_email_code" ON "public"."email_verifications" USING "btree" ("email", "code");



CREATE INDEX "idx_email_verifications_expires_at" ON "public"."email_verifications" USING "btree" ("expires_at");



CREATE INDEX "idx_group_members_alert_id" ON "public"."manual_alert_group_members" USING "btree" ("alert_id");



CREATE INDEX "idx_group_members_group_id" ON "public"."manual_alert_group_members" USING "btree" ("group_id");



CREATE INDEX "idx_heartbeats_created_at" ON "public"."heartbeats" USING "btree" ("created_at");



CREATE INDEX "idx_heartbeats_site_id" ON "public"."heartbeats" USING "btree" ("site_id");



CREATE INDEX "idx_ip_reputation_org_last_seen" ON "public"."ip_reputation" USING "btree" ("organization_id", "last_seen_at" DESC);



CREATE INDEX "idx_ip_reputation_org_total" ON "public"."ip_reputation" USING "btree" ("organization_id", "total_alerts" DESC);



CREATE INDEX "idx_join_requests_organization_id" ON "public"."join_requests" USING "btree" ("organization_id");



CREATE INDEX "idx_login_attempts_identifier_time" ON "public"."login_attempts" USING "btree" ("identifier", "created_at" DESC);



CREATE UNIQUE INDEX "idx_manual_alert_group_members_group_alert" ON "public"."manual_alert_group_members" USING "btree" ("group_id", "alert_id");



CREATE INDEX "idx_manual_alert_groups_assigned_to" ON "public"."manual_alert_groups" USING "btree" ("assigned_to");



CREATE UNIQUE INDEX "idx_manual_alert_groups_auto_group_key" ON "public"."manual_alert_groups" USING "btree" ("auto_group_key") WHERE ("auto_group_key" IS NOT NULL);



CREATE INDEX "idx_manual_alert_groups_auto_kind_site" ON "public"."manual_alert_groups" USING "btree" ("auto_group_kind", "site_id", "last_seen_at" DESC) WHERE ("auto_group_kind" IS NOT NULL);



CREATE INDEX "idx_manual_groups_site_id" ON "public"."manual_alert_groups" USING "btree" ("site_id");



CREATE INDEX "idx_manual_groups_user_id" ON "public"."manual_alert_groups" USING "btree" ("user_id");



CREATE INDEX "idx_mitigation_logs_action" ON "public"."mitigation_logs" USING "btree" ("action");



CREATE INDEX "idx_mitigation_logs_created" ON "public"."mitigation_logs" USING "btree" ("created_at");



CREATE INDEX "idx_mitigation_logs_site" ON "public"."mitigation_logs" USING "btree" ("site_id");



CREATE INDEX "idx_notification_rules_next_digest" ON "public"."notification_rules" USING "btree" ("next_digest_run") WHERE (("rule_type" = 'digest'::"text") AND ("enabled" = true));



CREATE INDEX "idx_notification_rules_org" ON "public"."notification_rules" USING "btree" ("organization_id");



CREATE INDEX "idx_notification_rules_smtp_account_id" ON "public"."notification_rules" USING "btree" ("smtp_account_id");



CREATE INDEX "idx_notification_rules_type" ON "public"."notification_rules" USING "btree" ("rule_type", "enabled");



CREATE INDEX "idx_pilot_access_sessions_pilot_company_id" ON "public"."pilot_access_sessions" USING "btree" ("pilot_company_id");



CREATE INDEX "idx_pilot_companies_active" ON "public"."pilot_companies" USING "btree" ("is_active");



CREATE INDEX "idx_pilot_companies_code" ON "public"."pilot_companies" USING "btree" ("company_code");



CREATE INDEX "idx_pilot_companies_created_by" ON "public"."pilot_companies" USING "btree" ("created_by");



CREATE INDEX "idx_pilot_sessions_token" ON "public"."pilot_access_sessions" USING "btree" ("session_token");



CREATE INDEX "idx_polar_webhook_logs_event_type" ON "public"."polar_webhook_logs" USING "btree" ("event_type");



CREATE INDEX "idx_polar_webhook_logs_processed_at" ON "public"."polar_webhook_logs" USING "btree" ("processed_at" DESC);



CREATE INDEX "idx_profiles_organization_id" ON "public"."profiles" USING "btree" ("organization_id");



CREATE INDEX "idx_profiles_real_only" ON "public"."profiles" USING "btree" ("user_id") WHERE ("is_demo" = false);



CREATE INDEX "idx_report_automations_organization_id" ON "public"."report_automations" USING "btree" ("organization_id");



CREATE INDEX "idx_report_automations_smtp_account_id" ON "public"."report_automations" USING "btree" ("smtp_account_id");



CREATE INDEX "idx_report_automations_template_id" ON "public"."report_automations" USING "btree" ("template_id");



CREATE INDEX "idx_report_automations_user_id" ON "public"."report_automations" USING "btree" ("user_id");



CREATE INDEX "idx_report_delivery_log_automation_id" ON "public"."report_delivery_log" USING "btree" ("automation_id");



CREATE INDEX "idx_report_history_automation_id" ON "public"."report_history" USING "btree" ("automation_id");



CREATE INDEX "idx_report_history_scheduled_report_id" ON "public"."report_history" USING "btree" ("scheduled_report_id");



CREATE INDEX "idx_report_history_status" ON "public"."report_history" USING "btree" ("status");



CREATE INDEX "idx_report_history_template_id" ON "public"."report_history" USING "btree" ("template_id");



CREATE INDEX "idx_report_history_user_id" ON "public"."report_history" USING "btree" ("user_id");



CREATE INDEX "idx_report_history_user_id_generated_at" ON "public"."report_history" USING "btree" ("user_id", "generated_at" DESC);



CREATE INDEX "idx_report_templates_organization_id" ON "public"."report_templates" USING "btree" ("organization_id");



CREATE INDEX "idx_report_templates_user_id" ON "public"."report_templates" USING "btree" ("user_id");



CREATE INDEX "idx_scheduled_changes_notify_3d" ON "public"."scheduled_plan_changes" USING "btree" ("effective_on") WHERE (("status" = 'scheduled'::"text") AND ("notification_3d_sent_at" IS NULL));



CREATE INDEX "idx_scheduled_changes_user_status" ON "public"."scheduled_plan_changes" USING "btree" ("user_id", "status");



CREATE INDEX "idx_security_audit_log_created_at" ON "public"."security_audit_log" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_security_events_created_at" ON "public"."security_events" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_security_events_event_type" ON "public"."security_events" USING "btree" ("event_type");



CREATE INDEX "idx_siem_credentials_created_by_user_id" ON "public"."siem_credentials" USING "btree" ("created_by_user_id");



CREATE INDEX "idx_siem_credentials_org_username" ON "public"."siem_credentials" USING "btree" ("organization_id", "username");



CREATE INDEX "idx_site_configurations_site_id" ON "public"."site_configurations" USING "btree" ("site_id");



CREATE INDEX "idx_site_info_site_id" ON "public"."site_info" USING "btree" ("site_id");



CREATE INDEX "idx_site_tokens_expires_at" ON "public"."site_tokens" USING "btree" ("expires_at");



CREATE INDEX "idx_site_tokens_site_id" ON "public"."site_tokens" USING "btree" ("site_id");



CREATE INDEX "idx_sites_domain" ON "public"."sites" USING "btree" ("domain");



CREATE INDEX "idx_sites_real_only" ON "public"."sites" USING "btree" ("id") WHERE ("is_demo" = false);



CREATE INDEX "idx_sites_status" ON "public"."sites" USING "btree" ("status");



CREATE INDEX "idx_sites_user_id" ON "public"."sites" USING "btree" ("user_id");



CREATE INDEX "idx_sites_user_id_id" ON "public"."sites" USING "btree" ("user_id", "id");



CREATE INDEX "idx_smtp_accounts_organization_id" ON "public"."smtp_accounts" USING "btree" ("organization_id");



CREATE INDEX "idx_support_close_requests_status_expires" ON "public"."support_close_requests" USING "btree" ("status", "expires_at") WHERE ("status" = 'pending'::"text");



CREATE INDEX "idx_support_conversations_org_status" ON "public"."support_conversations" USING "btree" ("organization_id", "status", "last_message_at" DESC);



CREATE INDEX "idx_support_conversations_status_closed_at" ON "public"."support_conversations" USING "btree" ("status", "closed_at") WHERE ("status" = 'resolved'::"text");



CREATE INDEX "idx_support_messages_conv_created" ON "public"."support_messages" USING "btree" ("conversation_id", "created_at");



CREATE INDEX "idx_system_activity_log_created_at" ON "public"."system_activity_log" USING "btree" ("created_at");



CREATE INDEX "idx_system_activity_log_type" ON "public"."system_activity_log" USING "btree" ("activity_type");



CREATE INDEX "idx_terms_email" ON "public"."terms_acceptances" USING "btree" ("email");



CREATE INDEX "idx_terms_user_id" ON "public"."terms_acceptances" USING "btree" ("user_id");



CREATE INDEX "idx_tier_domain_pricing_membership_tier_id" ON "public"."tier_domain_pricing" USING "btree" ("membership_tier_id");



CREATE INDEX "idx_token_audit_created_at" ON "public"."token_audit" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_token_audit_site_id" ON "public"."token_audit" USING "btree" ("site_id");



CREATE INDEX "idx_tutorial_video_views_user" ON "public"."tutorial_video_views" USING "btree" ("user_id", "viewed_at" DESC);



CREATE INDEX "idx_tutorial_video_views_video" ON "public"."tutorial_video_views" USING "btree" ("tutorial_video_id", "viewed_at" DESC);



CREATE INDEX "idx_tutorial_videos_published_order" ON "public"."tutorial_videos" USING "btree" ("is_published", "sort_order", "created_at" DESC);



CREATE INDEX "idx_user_notifications_created" ON "public"."user_notifications" USING "btree" ("user_id", "created_at" DESC);



CREATE UNIQUE INDEX "idx_user_notifications_no_dupes" ON "public"."user_notifications" USING "btree" ("user_id", "notification_type", "reference_id") WHERE ("reference_id" IS NOT NULL);



CREATE INDEX "idx_user_notifications_user_unread" ON "public"."user_notifications" USING "btree" ("user_id", "is_read") WHERE ("is_read" = false);



CREATE INDEX "idx_user_sessions_active" ON "public"."user_sessions" USING "btree" ("user_id", "terminated_at") WHERE ("terminated_at" IS NULL);



CREATE INDEX "idx_user_sessions_user_id" ON "public"."user_sessions" USING "btree" ("user_id");



CREATE INDEX "idx_user_subscriptions_billing_provider" ON "public"."user_subscriptions" USING "btree" ("billing_provider");



CREATE INDEX "idx_user_subscriptions_membership_tier_id" ON "public"."user_subscriptions" USING "btree" ("membership_tier_id");



CREATE INDEX "idx_user_subscriptions_migration_status" ON "public"."user_subscriptions" USING "btree" ("migration_status");



CREATE UNIQUE INDEX "idx_user_subscriptions_polar_customer_id" ON "public"."user_subscriptions" USING "btree" ("polar_customer_id") WHERE ("polar_customer_id" IS NOT NULL);



CREATE UNIQUE INDEX "idx_user_subscriptions_polar_subscription_id" ON "public"."user_subscriptions" USING "btree" ("polar_subscription_id") WHERE ("polar_subscription_id" IS NOT NULL);



CREATE INDEX "idx_user_subscriptions_user_updated" ON "public"."user_subscriptions" USING "btree" ("user_id", "updated_at" DESC);



CREATE INDEX "idx_siemwp_blacklist_active" ON "public"."siemwp_blacklist" USING "btree" ("is_active") WHERE ("is_active" = true);



CREATE INDEX "idx_siemwp_blacklist_added_by" ON "public"."siemwp_blacklist" USING "btree" ("added_by");



CREATE INDEX "idx_waitlist_subscribers_created_at" ON "public"."waitlist_subscribers" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_waitlist_subscribers_ip_created" ON "public"."waitlist_subscribers" USING "btree" ("ip_address", "created_at" DESC);



CREATE INDEX "idx_webhook_logs_created_at" ON "public"."stripe_webhook_logs" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_wordpress_alerts_assigned_to" ON "public"."wordpress_alerts" USING "btree" ("assigned_to");



CREATE INDEX "idx_wordpress_alerts_severity" ON "public"."wordpress_alerts" USING "btree" ("severity");



CREATE INDEX "idx_wordpress_alerts_site_id" ON "public"."wordpress_alerts" USING "btree" ("site_id");



CREATE INDEX "idx_wordpress_alerts_status" ON "public"."wordpress_alerts" USING "btree" ("status");



CREATE UNIQUE INDEX "organization_access_waitlist_pending_user_idx" ON "public"."organization_access_waitlist" USING "btree" ("user_id") WHERE (("user_id" IS NOT NULL) AND ("status" = 'pending'::"text"));



CREATE INDEX "organization_access_waitlist_status_created_idx" ON "public"."organization_access_waitlist" USING "btree" ("status", "created_at" DESC);



CREATE INDEX "profiles_organization_real_user_idx" ON "public"."profiles" USING "btree" ("organization_id", "user_id") WHERE (("organization_id" IS NOT NULL) AND ("is_demo" = false));



CREATE INDEX "sites_user_real_status_idx" ON "public"."sites" USING "btree" ("user_id", "status") WHERE ("is_demo" = false);



CREATE UNIQUE INDEX "uniq_support_close_requests_pending_per_conv" ON "public"."support_close_requests" USING "btree" ("conversation_id") WHERE ("status" = 'pending'::"text");



CREATE UNIQUE INDEX "uniq_support_conversations_active_per_org" ON "public"."support_conversations" USING "btree" ("organization_id") WHERE ("status" <> 'resolved'::"text");



CREATE OR REPLACE TRIGGER "after_insert_report_cleanup" AFTER INSERT ON "public"."report_history" FOR EACH ROW EXECUTE FUNCTION "public"."trigger_cleanup_reports"();



CREATE OR REPLACE TRIGGER "ensure_user_organization" BEFORE INSERT ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."create_organization_for_user"();



CREATE OR REPLACE TRIGGER "prevent_client_profile_sensitive_update" BEFORE UPDATE OF "id", "user_id", "email", "email_verified", "is_active", "organization_id", "pilot_company_id", "username", "created_at" ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_client_profile_sensitive_update"();



CREATE OR REPLACE TRIGGER "tg_alerts_capacity_check" AFTER INSERT ON "public"."alerts" FOR EACH STATEMENT EXECUTE FUNCTION "public"."invoke_capacity_monitor_if_critical"();



CREATE OR REPLACE TRIGGER "tg_heartbeats_capacity_check" AFTER INSERT ON "public"."heartbeats" FOR EACH STATEMENT EXECUTE FUNCTION "public"."invoke_capacity_monitor_if_critical"();



CREATE OR REPLACE TRIGGER "tg_sites_capacity_check" AFTER INSERT ON "public"."sites" FOR EACH STATEMENT EXECUTE FUNCTION "public"."invoke_capacity_monitor_if_critical"();



CREATE OR REPLACE TRIGGER "trg_validate_component_type" BEFORE INSERT OR UPDATE ON "public"."site_update_exclusions" FOR EACH ROW EXECUTE FUNCTION "public"."validate_component_type"();



CREATE OR REPLACE TRIGGER "trigger_update_group_count_on_member_delete" AFTER DELETE ON "public"."manual_alert_group_members" FOR EACH ROW EXECUTE FUNCTION "public"."update_manual_group_alert_count"();



CREATE OR REPLACE TRIGGER "trigger_update_group_count_on_member_insert" AFTER INSERT ON "public"."manual_alert_group_members" FOR EACH ROW EXECUTE FUNCTION "public"."update_manual_group_alert_count"();



CREATE OR REPLACE TRIGGER "trigger_update_site_last_heartbeat" AFTER INSERT ON "public"."heartbeats" FOR EACH ROW EXECUTE FUNCTION "public"."update_site_last_heartbeat_from_heartbeat"();



CREATE OR REPLACE TRIGGER "update_alert_silences_updated_at" BEFORE UPDATE ON "public"."alert_silences" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_blocked_ips_updated_at" BEFORE UPDATE ON "public"."blocked_ips" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_domain_count_on_site_delete" AFTER DELETE ON "public"."sites" FOR EACH ROW EXECUTE FUNCTION "public"."update_user_domain_count"();



CREATE OR REPLACE TRIGGER "update_domain_count_on_site_insert" AFTER INSERT ON "public"."sites" FOR EACH ROW EXECUTE FUNCTION "public"."update_user_domain_count"();



CREATE OR REPLACE TRIGGER "update_domain_count_on_site_update" AFTER UPDATE ON "public"."sites" FOR EACH ROW EXECUTE FUNCTION "public"."update_user_domain_count"();



CREATE OR REPLACE TRIGGER "update_domain_templates_updated_at" BEFORE UPDATE ON "public"."domain_templates" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_encrypted_data_updated_at" BEFORE UPDATE ON "public"."encrypted_data" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_manual_groups_updated_at" BEFORE UPDATE ON "public"."manual_alert_groups" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_notification_rules_updated_at" BEFORE UPDATE ON "public"."notification_rules" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_profiles_updated_at" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_report_automations_updated_at" BEFORE UPDATE ON "public"."report_automations" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_report_count_on_delete" AFTER DELETE ON "public"."report_history" FOR EACH ROW EXECUTE FUNCTION "public"."update_reports_count_on_delete"();



CREATE OR REPLACE TRIGGER "update_report_count_on_insert" AFTER INSERT ON "public"."report_history" FOR EACH ROW EXECUTE FUNCTION "public"."update_reports_count_on_insert"();



CREATE OR REPLACE TRIGGER "update_report_count_on_update" AFTER UPDATE OF "user_id", "generation_type" ON "public"."report_history" FOR EACH ROW EXECUTE FUNCTION "public"."update_reports_count_on_update"();



CREATE OR REPLACE TRIGGER "update_report_templates_updated_at" BEFORE UPDATE ON "public"."report_templates" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_scheduled_plan_changes_updated_at" BEFORE UPDATE ON "public"."scheduled_plan_changes" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_scheduled_reports_updated_at" BEFORE UPDATE ON "public"."scheduled_reports" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_site_auto_update_config_updated_at" BEFORE UPDATE ON "public"."site_auto_update_config" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_site_configurations_updated_at" BEFORE UPDATE ON "public"."site_configurations" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_site_info_updated_at" BEFORE UPDATE ON "public"."site_info" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_sites_updated_at" BEFORE UPDATE ON "public"."sites" FOR EACH ROW EXECUTE FUNCTION "public"."update_sites_updated_at"();



CREATE OR REPLACE TRIGGER "update_system_configurations_updated_at" BEFORE UPDATE ON "public"."system_configurations" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_user_subscriptions_updated_at" BEFORE UPDATE ON "public"."user_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_siemwp_blacklist_updated_at" BEFORE UPDATE ON "public"."siemwp_blacklist" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_wordpress_alerts_updated_at" BEFORE UPDATE ON "public"."wordpress_alerts" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "validate_session_expiry_trigger" BEFORE INSERT OR UPDATE ON "public"."user_sessions" FOR EACH ROW EXECUTE FUNCTION "public"."validate_session_expiry"();



CREATE OR REPLACE TRIGGER "validate_single_email_per_org_trigger" BEFORE INSERT OR UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."validate_single_email_per_org"();



ALTER TABLE ONLY "public"."alert_read_state"
    ADD CONSTRAINT "alert_read_state_alert_event_uuid_fkey" FOREIGN KEY ("alert_event_uuid") REFERENCES "public"."alerts"("event_uuid") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."alert_read_state"
    ADD CONSTRAINT "alert_read_state_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."alert_silences"
    ADD CONSTRAINT "alert_silences_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."announcement_dismissals"
    ADD CONSTRAINT "announcement_dismissals_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "public"."update_announcements"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_dismissals"
    ADD CONSTRAINT "announcement_dismissals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."blocked_ips"
    ADD CONSTRAINT "blocked_ips_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bulk_pairing_attempts"
    ADD CONSTRAINT "bulk_pairing_attempts_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."bulk_pairing_batches"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bulk_pairing_attempts"
    ADD CONSTRAINT "bulk_pairing_attempts_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."bulk_pairing_batches"
    ADD CONSTRAINT "bulk_pairing_batches_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "public"."domain_templates"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."domain_templates"
    ADD CONSTRAINT "domain_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."domain_templates"
    ADD CONSTRAINT "domain_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."alert_correlations"
    ADD CONSTRAINT "fk_alert_correlations_child" FOREIGN KEY ("child_alert_id") REFERENCES "public"."alerts"("event_uuid") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."alert_correlations"
    ADD CONSTRAINT "fk_alert_correlations_parent" FOREIGN KEY ("parent_alert_id") REFERENCES "public"."alerts"("event_uuid") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_history"
    ADD CONSTRAINT "fk_scheduled_report" FOREIGN KEY ("scheduled_report_id") REFERENCES "public"."scheduled_reports"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "fk_user_id" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "fk_user_roles_user_id" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."heartbeats"
    ADD CONSTRAINT "heartbeats_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ip_reputation"
    ADD CONSTRAINT "ip_reputation_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."join_requests"
    ADD CONSTRAINT "join_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."manual_alert_group_members"
    ADD CONSTRAINT "manual_alert_group_members_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "public"."alerts"("event_uuid") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."manual_alert_group_members"
    ADD CONSTRAINT "manual_alert_group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."manual_alert_groups"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."manual_alert_groups"
    ADD CONSTRAINT "manual_alert_groups_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "public"."profiles"("user_id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."manual_alert_groups"
    ADD CONSTRAINT "manual_alert_groups_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mitigation_logs"
    ADD CONSTRAINT "mitigation_logs_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_rules"
    ADD CONSTRAINT "notification_rules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_rules"
    ADD CONSTRAINT "notification_rules_smtp_account_id_fkey" FOREIGN KEY ("smtp_account_id") REFERENCES "public"."smtp_accounts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organization_access_waitlist"
    ADD CONSTRAINT "organization_access_waitlist_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."organization_settings"
    ADD CONSTRAINT "organization_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."pilot_access_sessions"
    ADD CONSTRAINT "pilot_access_sessions_pilot_company_id_fkey" FOREIGN KEY ("pilot_company_id") REFERENCES "public"."pilot_companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."pilot_companies"
    ADD CONSTRAINT "pilot_companies_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pilot_company_id_fkey" FOREIGN KEY ("pilot_company_id") REFERENCES "public"."pilot_companies"("id");



ALTER TABLE ONLY "public"."report_automations"
    ADD CONSTRAINT "report_automations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_automations"
    ADD CONSTRAINT "report_automations_smtp_account_id_fkey" FOREIGN KEY ("smtp_account_id") REFERENCES "public"."smtp_accounts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."report_automations"
    ADD CONSTRAINT "report_automations_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "public"."report_templates"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_automations"
    ADD CONSTRAINT "report_automations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_delivery_log"
    ADD CONSTRAINT "report_delivery_log_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "public"."report_automations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."report_delivery_log"
    ADD CONSTRAINT "report_delivery_log_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_history"
    ADD CONSTRAINT "report_history_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "public"."report_automations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."report_history"
    ADD CONSTRAINT "report_history_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "public"."report_templates"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."report_templates"
    ADD CONSTRAINT "report_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."report_templates"
    ADD CONSTRAINT "report_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."scheduled_plan_changes"
    ADD CONSTRAINT "scheduled_plan_changes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."siem_credentials"
    ADD CONSTRAINT "siem_credentials_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."profiles"("user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."siem_credentials"
    ADD CONSTRAINT "siem_credentials_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_auto_update_config"
    ADD CONSTRAINT "site_auto_update_config_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_configurations"
    ADD CONSTRAINT "site_configurations_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_info"
    ADD CONSTRAINT "site_info_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_tokens"
    ADD CONSTRAINT "site_tokens_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_update_exclusions"
    ADD CONSTRAINT "site_update_exclusions_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."smtp_accounts"
    ADD CONSTRAINT "smtp_accounts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."support_close_requests"
    ADD CONSTRAINT "support_close_requests_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."support_conversations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."support_close_requests"
    ADD CONSTRAINT "support_close_requests_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "public"."support_messages"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."support_conversations"
    ADD CONSTRAINT "support_conversations_opened_by_fkey" FOREIGN KEY ("opened_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."support_conversations"
    ADD CONSTRAINT "support_conversations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."support_messages"
    ADD CONSTRAINT "support_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."support_conversations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."support_settings"
    ADD CONSTRAINT "support_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."terms_acceptances"
    ADD CONSTRAINT "terms_acceptances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tier_domain_pricing"
    ADD CONSTRAINT "tier_domain_pricing_membership_tier_id_fkey" FOREIGN KEY ("membership_tier_id") REFERENCES "public"."membership_tiers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."token_audit"
    ADD CONSTRAINT "token_audit_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tutorial_video_views"
    ADD CONSTRAINT "tutorial_video_views_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tutorial_video_views"
    ADD CONSTRAINT "tutorial_video_views_tutorial_video_id_fkey" FOREIGN KEY ("tutorial_video_id") REFERENCES "public"."tutorial_videos"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tutorial_video_views"
    ADD CONSTRAINT "tutorial_video_views_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_notifications"
    ADD CONSTRAINT "user_notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_sessions"
    ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_membership_tier_id_fkey" FOREIGN KEY ("membership_tier_id") REFERENCES "public"."membership_tiers"("id");



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."siemwp_blacklist"
    ADD CONSTRAINT "siemwp_blacklist_added_by_fkey" FOREIGN KEY ("added_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."wordpress_alerts"
    ADD CONSTRAINT "wordpress_alerts_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "public"."profiles"("user_id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."wordpress_alerts"
    ADD CONSTRAINT "wordpress_alerts_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE CASCADE;



CREATE POLICY "Admins can create profiles" ON "public"."profiles" FOR INSERT TO "authenticated" WITH CHECK ("public"."is_admin"("auth"."uid"()));



CREATE POLICY "Admins can delete org settings" ON "public"."organization_settings" FOR DELETE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Admins can manage SIEM credentials in their org" ON "public"."siem_credentials" USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("organization_id" = "public"."current_user_org_id"()))) WITH CHECK (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("organization_id" = "public"."current_user_org_id"())));



CREATE POLICY "Admins can manage org settings" ON "public"."organization_settings" FOR INSERT TO "authenticated" WITH CHECK (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Admins can manage pilot companies" ON "public"."pilot_companies" USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))) WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Admins can manage roles" ON "public"."user_roles" TO "authenticated" USING ("public"."is_admin"("auth"."uid"()));



CREATE POLICY "Admins can update org settings" ON "public"."organization_settings" FOR UPDATE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"())) WITH CHECK (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Admins can update security events" ON "public"."security_events" FOR UPDATE USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Admins can update their organization" ON "public"."organizations" FOR UPDATE USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("id" = "public"."current_user_org_id"()))) WITH CHECK (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("id" = "public"."current_user_org_id"())));



CREATE POLICY "Admins can view all profiles" ON "public"."profiles" FOR SELECT TO "authenticated" USING ("public"."is_admin"("auth"."uid"()));



CREATE POLICY "Admins can view all roles" ON "public"."user_roles" FOR SELECT TO "authenticated" USING ("public"."is_admin"("auth"."uid"()));



CREATE POLICY "Admins can view all security events" ON "public"."security_events" FOR SELECT USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Admins can view system activity log" ON "public"."system_activity_log" FOR SELECT USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Admins can view webhook logs" ON "public"."stripe_webhook_logs" FOR SELECT TO "authenticated" USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Anyone can create verification codes" ON "public"."email_verifications" FOR INSERT WITH CHECK (true);



CREATE POLICY "Anyone can insert feedback" ON "public"."user_feedback" FOR INSERT WITH CHECK (true);



CREATE POLICY "Anyone can update verification status" ON "public"."email_verifications" FOR UPDATE USING (true);



CREATE POLICY "Anyone can verify email codes" ON "public"."email_verifications" FOR SELECT USING (true);



CREATE POLICY "Authenticated users can read active announcements" ON "public"."update_announcements" FOR SELECT TO "authenticated" USING (("is_active" = true));



CREATE POLICY "Authenticated users can read latest plugin version" ON "public"."system_configurations" FOR SELECT TO "authenticated" USING (("config_key" = 'latest_siemwp_plugin_version'::"text"));



CREATE POLICY "Authenticated users can view published tutorials" ON "public"."tutorial_videos" FOR SELECT TO "authenticated" USING (("is_published" = true));



CREATE POLICY "Authenticated users can view tier domain pricing" ON "public"."tier_domain_pricing" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Members can delete org notification rules" ON "public"."notification_rules" FOR DELETE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Members can insert org notification rules" ON "public"."notification_rules" FOR INSERT TO "authenticated" WITH CHECK (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Members can update org notification rules" ON "public"."notification_rules" FOR UPDATE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Members can view org notification rules" ON "public"."notification_rules" FOR SELECT TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Only admins can insert system configurations" ON "public"."system_configurations" FOR INSERT WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Only admins can update system configurations" ON "public"."system_configurations" FOR UPDATE USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Only admins can view system configurations" ON "public"."system_configurations" FOR SELECT USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Service role can insert notifications" ON "public"."user_notifications" FOR INSERT WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR ((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text")));



CREATE POLICY "Service role can manage dedup cache" ON "public"."alert_dedup_cache" USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text")) WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "Service role can manage encrypted data" ON "public"."encrypted_data" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Service role can manage polar webhook logs" ON "public"."polar_webhook_logs" USING (("auth"."role"() = 'service_role'::"text")) WITH CHECK (("auth"."role"() = 'service_role'::"text"));



CREATE POLICY "Service role can manage site info" ON "public"."site_info" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Service role can manage tokens" ON "public"."site_tokens" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Service role can read feedback" ON "public"."user_feedback" FOR SELECT USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "Service role manages pilot sessions" ON "public"."pilot_access_sessions" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "System can create webhook logs" ON "public"."stripe_webhook_logs" FOR INSERT WITH CHECK (true);



CREATE POLICY "System can manage IP reputation" ON "public"."ip_reputation" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Users and SIEM managers can create silences" ON "public"."alert_silences" FOR INSERT WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Users and SIEM managers can create sites in their org" ON "public"."sites" FOR INSERT WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR ("public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("profiles"."organization_id" = ( SELECT "profiles_1"."organization_id"
           FROM "public"."profiles" "profiles_1"
          WHERE ("profiles_1"."user_id" = "sites"."user_id")))))))));



CREATE POLICY "Users and SIEM managers can delete silences" ON "public"."alert_silences" FOR DELETE USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Users and SIEM managers can delete sites in their org" ON "public"."sites" FOR DELETE USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR ("public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."profiles" "p1",
    "public"."profiles" "p2"
  WHERE (("p1"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p2"."user_id" = "sites"."user_id") AND ("p1"."organization_id" = "p2"."organization_id") AND ("p1"."organization_id" IS NOT NULL)))))));



CREATE POLICY "Users and SIEM managers can manage scheduled reports" ON "public"."scheduled_reports" USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Users and SIEM managers can manage site configs" ON "public"."site_configurations" USING ((EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "site_configurations"."site_id") AND (("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Users and SIEM managers can update silences" ON "public"."alert_silences" FOR UPDATE USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Users and SIEM managers can update sites in their org" ON "public"."sites" FOR UPDATE USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR ("public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."profiles" "p1",
    "public"."profiles" "p2"
  WHERE (("p1"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p2"."user_id" = "sites"."user_id") AND ("p1"."organization_id" = "p2"."organization_id") AND ("p1"."organization_id" IS NOT NULL)))))));



CREATE POLICY "Users and SIEM managers can view silences" ON "public"."alert_silences" FOR SELECT USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Users can add members to their groups" ON "public"."manual_alert_group_members" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."manual_alert_groups"
  WHERE (("manual_alert_groups"."id" = "manual_alert_group_members"."group_id") AND ("manual_alert_groups"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can create templates" ON "public"."domain_templates" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND ("organization_id" = "public"."current_user_org_id"())));



CREATE POLICY "Users can create their own manual groups" ON "public"."manual_alert_groups" FOR INSERT WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can delete exclusions for their org sites" ON "public"."site_update_exclusions" FOR DELETE TO "authenticated" USING (("site_id" IN ( SELECT "s"."id"
   FROM ("public"."sites" "s"
     JOIN "public"."profiles" "p" ON (("p"."user_id" = "s"."user_id")))
  WHERE ("p"."organization_id" = "public"."current_user_org_id"()))));



CREATE POLICY "Users can delete own notifications" ON "public"."user_notifications" FOR DELETE USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can delete own templates" ON "public"."domain_templates" FOR DELETE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can delete their org automations" ON "public"."report_automations" FOR DELETE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can delete their org templates" ON "public"."report_templates" FOR DELETE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can delete their own manual groups" ON "public"."manual_alert_groups" FOR DELETE USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can insert auto-update config for org sites" ON "public"."site_auto_update_config" FOR INSERT TO "authenticated" WITH CHECK (("site_id" IN ( SELECT "s"."id"
   FROM ("public"."sites" "s"
     JOIN "public"."profiles" "p" ON (("p"."user_id" = "s"."user_id")))
  WHERE ("p"."organization_id" = "public"."current_user_org_id"()))));



CREATE POLICY "Users can insert automations" ON "public"."report_automations" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND ("organization_id" = "public"."current_user_org_id"())));



CREATE POLICY "Users can insert exclusions for their org sites" ON "public"."site_update_exclusions" FOR INSERT TO "authenticated" WITH CHECK ((("site_id" IN ( SELECT "s"."id"
   FROM ("public"."sites" "s"
     JOIN "public"."profiles" "p" ON (("p"."user_id" = "s"."user_id")))
  WHERE ("p"."organization_id" = "public"."current_user_org_id"()))) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Users can insert own dismissals" ON "public"."announcement_dismissals" FOR INSERT TO "authenticated" WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Users can insert templates" ON "public"."report_templates" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND ("organization_id" = "public"."current_user_org_id"())));



CREATE POLICY "Users can manage own org smtp accounts" ON "public"."smtp_accounts" TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"())) WITH CHECK (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can manage their own API keys" ON "public"."api_keys" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can read own dismissals" ON "public"."announcement_dismissals" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Users can record own tutorial views" ON "public"."tutorial_video_views" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = "auth"."uid"()) AND (("organization_id" IS NULL) OR ("organization_id" = "public"."current_user_org_id"()))));



CREATE POLICY "Users can remove members from their groups" ON "public"."manual_alert_group_members" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."manual_alert_groups"
  WHERE (("manual_alert_groups"."id" = "manual_alert_group_members"."group_id") AND ("manual_alert_groups"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can update auto-update config for org sites" ON "public"."site_auto_update_config" FOR UPDATE TO "authenticated" USING (("site_id" IN ( SELECT "s"."id"
   FROM ("public"."sites" "s"
     JOIN "public"."profiles" "p" ON (("p"."user_id" = "s"."user_id")))
  WHERE ("p"."organization_id" = "public"."current_user_org_id"()))));



CREATE POLICY "Users can update own notifications" ON "public"."user_notifications" FOR UPDATE USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update own templates" ON "public"."domain_templates" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update their org automations" ON "public"."report_automations" FOR UPDATE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can update their org templates" ON "public"."report_templates" FOR UPDATE TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can update their own manual groups" ON "public"."manual_alert_groups" FOR UPDATE USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update their own profile" ON "public"."profiles" FOR UPDATE TO "authenticated" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view IP reputation in their org" ON "public"."ip_reputation" FOR SELECT TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can view auto-update config for org sites" ON "public"."site_auto_update_config" FOR SELECT TO "authenticated" USING (("site_id" IN ( SELECT "s"."id"
   FROM ("public"."sites" "s"
     JOIN "public"."profiles" "p" ON (("p"."user_id" = "s"."user_id")))
  WHERE ("p"."organization_id" = "public"."current_user_org_id"()))));



CREATE POLICY "Users can view automations in their org" ON "public"."report_automations" FOR SELECT TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can view exclusions for their org sites" ON "public"."site_update_exclusions" FOR SELECT TO "authenticated" USING (("site_id" IN ( SELECT "s"."id"
   FROM ("public"."sites" "s"
     JOIN "public"."profiles" "p" ON (("p"."user_id" = "s"."user_id")))
  WHERE ("p"."organization_id" = "public"."current_user_org_id"()))));



CREATE POLICY "Users can view org templates" ON "public"."domain_templates" FOR SELECT TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can view own bulk pairing attempts" ON "public"."bulk_pairing_attempts" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."bulk_pairing_batches" "b"
  WHERE (("b"."id" = "bulk_pairing_attempts"."batch_id") AND ("b"."user_id" = "auth"."uid"())))));



CREATE POLICY "Users can view own bulk pairing batches" ON "public"."bulk_pairing_batches" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own notifications" ON "public"."user_notifications" FOR SELECT USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can view own org settings" ON "public"."organization_settings" FOR SELECT TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can view own tutorial views" ON "public"."tutorial_video_views" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Users can view site info for their sites" ON "public"."site_info" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "site_info"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can view templates in their org" ON "public"."report_templates" FOR SELECT TO "authenticated" USING (("organization_id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can view their own organization" ON "public"."organizations" FOR SELECT USING (("id" = "public"."current_user_org_id"()));



CREATE POLICY "Users can view their own profile" ON "public"."profiles" FOR SELECT TO "authenticated" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view their own roles" ON "public"."user_roles" FOR SELECT TO "authenticated" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view their own sessions" ON "public"."user_sessions" FOR SELECT USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can view tokens for their sites" ON "public"."site_tokens" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "site_tokens"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



ALTER TABLE "public"."alert_correlations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "alert_correlations_delete" ON "public"."alert_correlations" FOR DELETE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "alert_correlations_insert" ON "public"."alert_correlations" FOR INSERT WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "alert_correlations_select" ON "public"."alert_correlations" FOR SELECT USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM ("public"."wordpress_alerts" "wa"
     JOIN "public"."sites" "s" ON (("s"."id" = "wa"."site_id")))
  WHERE ((("wa"."id" = "alert_correlations"."parent_alert_id") OR ("wa"."id" = "alert_correlations"."child_alert_id")) AND ("s"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "alert_correlations_update" ON "public"."alert_correlations" FOR UPDATE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text")) WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



ALTER TABLE "public"."alert_dedup_cache" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."alert_groups" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "alert_groups_delete" ON "public"."alert_groups" FOR DELETE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "alert_groups_insert" ON "public"."alert_groups" FOR INSERT WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "alert_groups_select" ON "public"."alert_groups" FOR SELECT USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM (("public"."sites" "s"
     JOIN "public"."profiles" "p1" ON (("p1"."user_id" = "s"."user_id")))
     JOIN "public"."profiles" "p2" ON (("p2"."organization_id" = "p1"."organization_id")))
  WHERE (("s"."id" = "alert_groups"."site_id") AND ("p2"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p1"."organization_id" IS NOT NULL)))) OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "alert_groups"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "alert_groups_update" ON "public"."alert_groups" FOR UPDATE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text")) WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



ALTER TABLE "public"."alert_read_state" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "alert_read_state_delete_own" ON "public"."alert_read_state" FOR DELETE TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "alert_read_state_insert_own" ON "public"."alert_read_state" FOR INSERT TO "authenticated" WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "alert_read_state_select_own" ON "public"."alert_read_state" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."alert_silences" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."alerts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "alerts_delete" ON "public"."alerts" FOR DELETE USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM (("public"."sites" "s"
     JOIN "public"."profiles" "p1" ON (("p1"."user_id" = "s"."user_id")))
     JOIN "public"."profiles" "p2" ON (("p2"."organization_id" = "p1"."organization_id")))
  WHERE (("s"."id" = "alerts"."site_id") AND ("p2"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p1"."organization_id" IS NOT NULL)))) OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "alerts"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "alerts_insert" ON "public"."alerts" FOR INSERT WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "alerts_select" ON "public"."alerts" FOR SELECT USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM (("public"."sites" "s"
     JOIN "public"."profiles" "p1" ON (("p1"."user_id" = "s"."user_id")))
     JOIN "public"."profiles" "p2" ON (("p2"."organization_id" = "p1"."organization_id")))
  WHERE (("s"."id" = "alerts"."site_id") AND ("p2"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p1"."organization_id" IS NOT NULL)))) OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "alerts"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "alerts_update" ON "public"."alerts" FOR UPDATE USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM (("public"."sites" "s"
     JOIN "public"."profiles" "p1" ON (("p1"."user_id" = "s"."user_id")))
     JOIN "public"."profiles" "p2" ON (("p2"."organization_id" = "p1"."organization_id")))
  WHERE (("s"."id" = "alerts"."site_id") AND ("p2"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p1"."organization_id" IS NOT NULL)))) OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "alerts"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))) WITH CHECK ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM (("public"."sites" "s"
     JOIN "public"."profiles" "p1" ON (("p1"."user_id" = "s"."user_id")))
     JOIN "public"."profiles" "p2" ON (("p2"."organization_id" = "p1"."organization_id")))
  WHERE (("s"."id" = "alerts"."site_id") AND ("p2"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p1"."organization_id" IS NOT NULL)))) OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "alerts"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



ALTER TABLE "public"."announcement_dismissals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."api_keys" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."api_usage_logs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "api_usage_logs_insert_authenticated" ON "public"."api_usage_logs" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" IS NULL) OR ("user_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "api_usage_logs_select" ON "public"."api_usage_logs" FOR SELECT USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) OR (( SELECT "auth"."uid"() AS "uid") = "user_id")));



ALTER TABLE "public"."backup_jobs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "backup_jobs_insert" ON "public"."backup_jobs" FOR INSERT WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "backup_jobs_select" ON "public"."backup_jobs" FOR SELECT USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "backup_jobs_update" ON "public"."backup_jobs" FOR UPDATE USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))));



ALTER TABLE "public"."blocked_ips" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "blocked_ips_delete_service" ON "public"."blocked_ips" FOR DELETE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "blocked_ips_insert" ON "public"."blocked_ips" FOR INSERT WITH CHECK ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "blocked_ips"."site_id") AND (("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))))))));



CREATE POLICY "blocked_ips_select" ON "public"."blocked_ips" FOR SELECT USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "blocked_ips"."site_id") AND (("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))))))));



CREATE POLICY "blocked_ips_update" ON "public"."blocked_ips" FOR UPDATE USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "blocked_ips"."site_id") AND (("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid"))))))));



ALTER TABLE "public"."bulk_pairing_attempts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bulk_pairing_batches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."capacity_alert_state" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "capacity_alert_state_delete" ON "public"."capacity_alert_state" FOR DELETE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "capacity_alert_state_insert" ON "public"."capacity_alert_state" FOR INSERT WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "capacity_alert_state_select" ON "public"."capacity_alert_state" FOR SELECT USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR "public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "capacity_alert_state_update" ON "public"."capacity_alert_state" FOR UPDATE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text")) WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



ALTER TABLE "public"."domain_templates" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."email_verifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."encrypted_data" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."external_resources" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."heartbeats" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "heartbeats_select_site_scope" ON "public"."heartbeats" FOR SELECT TO "authenticated" USING ("public"."current_user_can_read_site"("site_id"));



ALTER TABLE "public"."ip_reputation" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."join_requests" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "join_requests_delete" ON "public"."join_requests" FOR DELETE USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("status" = 'pending'::"text"))));



CREATE POLICY "join_requests_insert" ON "public"."join_requests" FOR INSERT WITH CHECK ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR ("user_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "join_requests_select" ON "public"."join_requests" FOR SELECT USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (("organization_id" = "public"."current_user_org_id"()) AND "public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))) OR ("user_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "join_requests_update" ON "public"."join_requests" FOR UPDATE USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (("organization_id" = "public"."current_user_org_id"()) AND "public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (("organization_id" = "public"."current_user_org_id"()) AND "public"."is_admin"(( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."login_attempts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."manual_alert_group_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "manual_alert_group_members_select" ON "public"."manual_alert_group_members" FOR SELECT USING (((EXISTS ( SELECT 1
   FROM (("public"."manual_alert_groups" "mag"
     JOIN "public"."profiles" "p1" ON (("p1"."user_id" = "mag"."user_id")))
     JOIN "public"."profiles" "p2" ON (("p2"."organization_id" = "p1"."organization_id")))
  WHERE (("mag"."id" = "manual_alert_group_members"."group_id") AND ("p2"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p1"."organization_id" IS NOT NULL)))) OR (EXISTS ( SELECT 1
   FROM "public"."manual_alert_groups"
  WHERE (("manual_alert_groups"."id" = "manual_alert_group_members"."group_id") AND ("manual_alert_groups"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



ALTER TABLE "public"."manual_alert_groups" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "manual_alert_groups_select" ON "public"."manual_alert_groups" FOR SELECT USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR (EXISTS ( SELECT 1
   FROM ("public"."profiles" "p1"
     CROSS JOIN "public"."profiles" "p2")
  WHERE (("p1"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p2"."user_id" = "manual_alert_groups"."user_id") AND ("p1"."organization_id" = "p2"."organization_id") AND ("p1"."organization_id" IS NOT NULL))))));



ALTER TABLE "public"."membership_tiers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "membership_tiers_delete" ON "public"."membership_tiers" FOR DELETE TO "authenticated" USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "membership_tiers_insert" ON "public"."membership_tiers" FOR INSERT TO "authenticated" WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "membership_tiers_select" ON "public"."membership_tiers" FOR SELECT TO "authenticated" USING ((("is_active" = true) OR "public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "membership_tiers_update" ON "public"."membership_tiers" FOR UPDATE TO "authenticated" USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))) WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."mitigation_logs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "mitigation_logs_select_site_scope" ON "public"."mitigation_logs" FOR SELECT TO "authenticated" USING ((("site_id" IS NOT NULL) AND "public"."current_user_can_read_site"("site_id")));



ALTER TABLE "public"."notification_rules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organization_access_waitlist" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organization_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organizations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "organizations_insert_authenticated" ON "public"."organizations" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") IS NOT NULL));



ALTER TABLE "public"."password_resets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pilot_access_sessions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pilot_companies" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."polar_webhook_logs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pricing_tiers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "pricing_tiers_delete" ON "public"."pricing_tiers" FOR DELETE USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "pricing_tiers_insert" ON "public"."pricing_tiers" FOR INSERT WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "pricing_tiers_select" ON "public"."pricing_tiers" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "pricing_tiers_update" ON "public"."pricing_tiers" FOR UPDATE USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))) WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "profiles_delete_admin" ON "public"."profiles" FOR DELETE TO "authenticated" USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("organization_id" = "public"."current_user_org_id"())));



CREATE POLICY "profiles_insert" ON "public"."profiles" FOR INSERT TO "authenticated" WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "profiles_select" ON "public"."profiles" FOR SELECT TO "authenticated" USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR (("organization_id" = "public"."current_user_org_id"()) AND ("user_id" <> ( SELECT "auth"."uid"() AS "uid"))) OR ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("organization_id" = "public"."current_user_org_id"()))));



CREATE POLICY "profiles_update" ON "public"."profiles" FOR UPDATE TO "authenticated" USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("organization_id" = "public"."current_user_org_id"())))) WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND ("organization_id" = "public"."current_user_org_id"()))));



ALTER TABLE "public"."report_automations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."report_delivery_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "report_delivery_log_delete" ON "public"."report_delivery_log" FOR DELETE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "report_delivery_log_insert" ON "public"."report_delivery_log" FOR INSERT WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "report_delivery_log_select" ON "public"."report_delivery_log" FOR SELECT TO "authenticated" USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR ("organization_id" = "public"."current_user_org_id"())));



CREATE POLICY "report_delivery_log_update" ON "public"."report_delivery_log" FOR UPDATE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text")) WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



ALTER TABLE "public"."report_history" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "report_history_delete_scope" ON "public"."report_history" FOR DELETE TO "authenticated" USING ("public"."current_user_can_manage_report_history"("user_id", "automation_id", "scheduled_report_id", "sites_filter"));



CREATE POLICY "report_history_insert_own_scope" ON "public"."report_history" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND "public"."current_user_can_manage_report_history"("user_id", "automation_id", "scheduled_report_id", "sites_filter")));



CREATE POLICY "report_history_select_scope" ON "public"."report_history" FOR SELECT TO "authenticated" USING ("public"."current_user_can_read_report_history"("user_id", "automation_id", "scheduled_report_id", "sites_filter"));



CREATE POLICY "report_history_update_scope" ON "public"."report_history" FOR UPDATE TO "authenticated" USING ("public"."current_user_can_manage_report_history"("user_id", "automation_id", "scheduled_report_id", "sites_filter")) WITH CHECK ("public"."current_user_can_manage_report_history"("user_id", "automation_id", "scheduled_report_id", "sites_filter"));



ALTER TABLE "public"."report_templates" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scheduled_plan_changes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "scheduled_plan_changes_delete_service" ON "public"."scheduled_plan_changes" FOR DELETE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "scheduled_plan_changes_insert_service" ON "public"."scheduled_plan_changes" FOR INSERT WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



CREATE POLICY "scheduled_plan_changes_select" ON "public"."scheduled_plan_changes" FOR SELECT USING ((((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text") OR (( SELECT "auth"."uid"() AS "uid") = "user_id")));



CREATE POLICY "scheduled_plan_changes_update_service" ON "public"."scheduled_plan_changes" FOR UPDATE USING (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text")) WITH CHECK (((( SELECT "auth"."jwt"() AS "jwt") ->> 'role'::"text") = 'service_role'::"text"));



ALTER TABLE "public"."scheduled_reports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."security_audit_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "security_audit_log_insert_authenticated" ON "public"."security_audit_log" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" IS NULL) OR ("user_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "security_audit_log_select" ON "public"."security_audit_log" FOR SELECT USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) OR (( SELECT "auth"."uid"() AS "uid") = "user_id")));



ALTER TABLE "public"."security_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "security_events_insert_authenticated" ON "public"."security_events" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" IS NULL) OR ("user_id" = ( SELECT "auth"."uid"() AS "uid"))));



ALTER TABLE "public"."siem_credentials" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_auto_update_config" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_configurations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_info" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_update_exclusions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."sites" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "sites_select" ON "public"."sites" FOR SELECT USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR (EXISTS ( SELECT 1
   FROM ("public"."profiles" "p1"
     JOIN "public"."profiles" "p2" ON (("p2"."organization_id" = "p1"."organization_id")))
  WHERE (("p1"."user_id" = "sites"."user_id") AND ("p2"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p1"."organization_id" IS NOT NULL)))) OR ("public"."can_manage_siem"(( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."profiles" "p1",
    "public"."profiles" "p2"
  WHERE (("p1"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("p2"."user_id" = "sites"."user_id") AND ("p1"."organization_id" = "p2"."organization_id") AND ("p1"."organization_id" IS NOT NULL)))) AND (( SELECT "auth"."uid"() AS "uid") <> "user_id"))));



ALTER TABLE "public"."smtp_accounts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."stripe_webhook_logs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."support_close_requests" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "support_close_requests_select_own_org" ON "public"."support_close_requests" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."support_conversations" "c"
  WHERE (("c"."id" = "support_close_requests"."conversation_id") AND "public"."is_member_of_org"("c"."organization_id")))));



ALTER TABLE "public"."support_conversations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "support_conversations_select_own_org" ON "public"."support_conversations" FOR SELECT TO "authenticated" USING ("public"."is_member_of_org"("organization_id"));



ALTER TABLE "public"."support_messages" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "support_messages_select_own_org" ON "public"."support_messages" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."support_conversations" "c"
  WHERE (("c"."id" = "support_messages"."conversation_id") AND "public"."is_member_of_org"("c"."organization_id")))));



ALTER TABLE "public"."support_settings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "support_settings_select_own_org" ON "public"."support_settings" FOR SELECT TO "authenticated" USING ("public"."is_member_of_org"("organization_id"));



ALTER TABLE "public"."system_activity_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "system_activity_log_insert_authenticated" ON "public"."system_activity_log" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") IS NOT NULL));



ALTER TABLE "public"."system_configurations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."terms_acceptances" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "terms_acceptances_claim_after_signup" ON "public"."terms_acceptances" FOR UPDATE TO "authenticated" USING ((("user_id" IS NULL) AND ("lower"("email") = "lower"(COALESCE(("auth"."jwt"() ->> 'email'::"text"), ''::"text"))))) WITH CHECK ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("lower"("email") = "lower"(COALESCE(("auth"."jwt"() ->> 'email'::"text"), ''::"text")))));



CREATE POLICY "terms_acceptances_insert_pre_signup" ON "public"."terms_acceptances" FOR INSERT TO "authenticated", "anon" WITH CHECK ((("user_id" IS NULL) AND ("email" IS NOT NULL) AND (("length"("btrim"("email")) >= 3) AND ("length"("btrim"("email")) <= 320))));



CREATE POLICY "terms_acceptances_select" ON "public"."terms_acceptances" FOR SELECT USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) OR (( SELECT "auth"."uid"() AS "uid") = "user_id")));



ALTER TABLE "public"."tier_domain_pricing" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."token_audit" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "token_audit_insert_authenticated" ON "public"."token_audit" FOR INSERT TO "authenticated" WITH CHECK ((("site_id" IS NULL) OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "token_audit"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "token_audit_select" ON "public"."token_audit" FOR SELECT USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) OR (EXISTS ( SELECT 1
   FROM "public"."sites"
  WHERE (("sites"."id" = "token_audit"."site_id") AND ("sites"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



ALTER TABLE "public"."tutorial_video_views" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tutorial_videos" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."update_announcements" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_feedback" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_roles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "user_roles_delete" ON "public"."user_roles" FOR DELETE TO "authenticated" USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND "public"."user_in_current_org"("user_id")));



CREATE POLICY "user_roles_insert" ON "public"."user_roles" FOR INSERT TO "authenticated" WITH CHECK (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND "public"."user_in_current_org"("user_id")));



CREATE POLICY "user_roles_select" ON "public"."user_roles" FOR SELECT TO "authenticated" USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND "public"."user_in_current_org"("user_id"))));



CREATE POLICY "user_roles_update" ON "public"."user_roles" FOR UPDATE TO "authenticated" USING (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND "public"."user_in_current_org"("user_id"))) WITH CHECK (("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")) AND "public"."user_in_current_org"("user_id")));



ALTER TABLE "public"."user_sessions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "user_sessions_delete_own" ON "public"."user_sessions" FOR DELETE TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "user_sessions_insert_own" ON "public"."user_sessions" FOR INSERT TO "authenticated" WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "user_sessions_update_own" ON "public"."user_sessions" FOR UPDATE TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid"))) WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."user_subscriptions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "user_subscriptions_select_own" ON "public"."user_subscriptions" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



ALTER TABLE "public"."siemwp_blacklist" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "siemwp_blacklist_delete" ON "public"."siemwp_blacklist" FOR DELETE USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "siemwp_blacklist_insert" ON "public"."siemwp_blacklist" FOR INSERT WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "siemwp_blacklist_select" ON "public"."siemwp_blacklist" FOR SELECT USING ((("is_active" = true) OR "public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "siemwp_blacklist_update" ON "public"."siemwp_blacklist" FOR UPDATE USING ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid"))) WITH CHECK ("public"."is_admin"(( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."waitlist_subscribers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wordpress_alerts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "wordpress_alerts_select_site_scope" ON "public"."wordpress_alerts" FOR SELECT TO "authenticated" USING ("public"."current_user_can_read_site"("site_id"));



CREATE POLICY "wordpress_alerts_update_site_scope" ON "public"."wordpress_alerts" FOR UPDATE TO "authenticated" USING ("public"."current_user_can_manage_site"("site_id")) WITH CHECK ("public"."current_user_can_manage_site"("site_id"));





ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";






ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."alert_groups";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."alerts";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."site_info";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."support_close_requests";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."support_conversations";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."support_messages";






GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";














































































































































































GRANT ALL ON FUNCTION "public"."admin_organization_summaries"() TO "service_role";



GRANT ALL ON FUNCTION "public"."apply_scheduled_domain_changes"() TO "anon";
GRANT ALL ON FUNCTION "public"."apply_scheduled_domain_changes"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."apply_scheduled_domain_changes"() TO "service_role";



GRANT ALL ON FUNCTION "public"."batch_upsert_ip_reputation"("p_org_id" "uuid", "p_ip" "text", "p_total" integer, "p_site_ids" "uuid"[], "p_domains" "text"[], "p_event_types" "text"[], "p_critical" integer, "p_high" integer, "p_medium" integer, "p_low" integer, "p_first_seen" timestamp with time zone, "p_last_seen" timestamp with time zone) TO "anon";
GRANT ALL ON FUNCTION "public"."batch_upsert_ip_reputation"("p_org_id" "uuid", "p_ip" "text", "p_total" integer, "p_site_ids" "uuid"[], "p_domains" "text"[], "p_event_types" "text"[], "p_critical" integer, "p_high" integer, "p_medium" integer, "p_low" integer, "p_first_seen" timestamp with time zone, "p_last_seen" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."batch_upsert_ip_reputation"("p_org_id" "uuid", "p_ip" "text", "p_total" integer, "p_site_ids" "uuid"[], "p_domains" "text"[], "p_event_types" "text"[], "p_critical" integer, "p_high" integer, "p_medium" integer, "p_low" integer, "p_first_seen" timestamp with time zone, "p_last_seen" timestamp with time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."calculate_domain_pricing"("domain_count" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."calculate_domain_pricing"("domain_count" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."calculate_domain_pricing"("domain_count" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."calculate_subscription_cost"("_user_id" "uuid", "_target_domains" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."calculate_subscription_cost"("_user_id" "uuid", "_target_domains" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."calculate_subscription_cost"("_user_id" "uuid", "_target_domains" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."calculate_tier_domain_pricing"("p_tier_code" "text", "p_domain_count" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."calculate_tier_domain_pricing"("p_tier_code" "text", "p_domain_count" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."calculate_tier_domain_pricing"("p_tier_code" "text", "p_domain_count" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."can_manage_siem"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."can_manage_siem"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_manage_siem"("_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_alerts_by_retention"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_alerts_by_retention"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_alerts_by_retention"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_expired_backups"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_expired_backups"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_expired_backups"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cleanup_expired_close_requests"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cleanup_expired_close_requests"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_expired_dedup_cache"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_expired_dedup_cache"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_expired_dedup_cache"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_expired_ip_blocks"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_expired_ip_blocks"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_expired_ip_blocks"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_expired_pilot_sessions"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_expired_pilot_sessions"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_expired_pilot_sessions"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_expired_silences"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_expired_silences"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_expired_silences"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_ip_reputation_stale"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_ip_reputation_stale"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_ip_reputation_stale"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_old_audit_logs"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_old_audit_logs"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_old_audit_logs"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_old_heartbeats"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_old_heartbeats"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_old_heartbeats"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_old_login_attempts"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_old_login_attempts"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_old_login_attempts"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_old_system_activity_log"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_old_system_activity_log"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_old_system_activity_log"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cleanup_orphan_support_attachments"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cleanup_orphan_support_attachments"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_reports_by_limit"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_reports_by_limit"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_reports_by_limit"("_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cleanup_resolved_support_conversations"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cleanup_resolved_support_conversations"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_scheduled_alert_deletions"() TO "anon";
GRANT ALL ON FUNCTION "public"."cleanup_scheduled_alert_deletions"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cleanup_scheduled_alert_deletions"() TO "service_role";



GRANT ALL ON FUNCTION "public"."create_organization_for_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."create_organization_for_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_organization_for_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."create_user_profile"() TO "anon";
GRANT ALL ON FUNCTION "public"."create_user_profile"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_user_profile"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."current_user_can_access_report_sites"("p_sites_filter" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_can_access_report_sites"("p_sites_filter" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_user_can_access_report_sites"("p_sites_filter" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."current_user_can_manage_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_can_manage_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_user_can_manage_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."current_user_can_manage_site"("p_site_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_can_manage_site"("p_site_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_user_can_manage_site"("p_site_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."current_user_can_read_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_can_read_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_user_can_read_report_history"("p_user_id" "uuid", "p_automation_id" "uuid", "p_scheduled_report_id" "uuid", "p_sites_filter" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."current_user_can_read_site"("p_site_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_can_read_site"("p_site_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_user_can_read_site"("p_site_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."current_user_org_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."current_user_org_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_user_org_id"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_all_subscription_limits"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_all_subscription_limits"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_all_subscription_limits"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_subscription_limits_for_user"("_user_id" "uuid", "_force" boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_subscription_limits_for_user"("_user_id" "uuid", "_force" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_subscription_limits_for_user"("_user_id" "uuid", "_force" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."extract_ip_from_alert"("p_details" "jsonb", "p_source" "jsonb", "p_description" "text", "p_summary" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."extract_ip_from_alert"("p_details" "jsonb", "p_source" "jsonb", "p_description" "text", "p_summary" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."extract_ip_from_alert"("p_details" "jsonb", "p_source" "jsonb", "p_description" "text", "p_summary" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_siem_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."generate_siem_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_siem_id"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_capacity_metrics"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_capacity_metrics"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_capacity_metrics"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_manual_groups_with_alerts"("p_site_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_manual_groups_with_alerts"("p_site_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_manual_groups_with_alerts"("p_site_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_siem_alert_metrics"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_excluded_event_types" "text"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."get_siem_alert_metrics"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_excluded_event_types" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_siem_alert_metrics"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_excluded_event_types" "text"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_siem_overview_data"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_date_from" timestamp with time zone, "p_date_to" timestamp with time zone, "p_excluded_event_types" "text"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."get_siem_overview_data"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_date_from" timestamp with time zone, "p_date_to" timestamp with time zone, "p_excluded_event_types" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_siem_overview_data"("p_site_id" "uuid", "p_site_ids" "uuid"[], "p_date_from" timestamp with time zone, "p_date_to" timestamp with time zone, "p_excluded_event_types" "text"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_smtp_account_options"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_smtp_account_options"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_support_conversation_members"("p_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_support_conversation_members"("p_conversation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_support_conversation_members"("p_conversation_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_unread_alert_counts"("site_ids" "uuid"[], "excluded_event_types" "text"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."get_unread_alert_counts"("site_ids" "uuid"[], "excluded_event_types" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_unread_alert_counts"("site_ids" "uuid"[], "excluded_event_types" "text"[]) TO "service_role";



GRANT ALL ON TABLE "public"."sites" TO "anon";
GRANT ALL ON TABLE "public"."sites" TO "authenticated";
GRANT ALL ON TABLE "public"."sites" TO "service_role";



GRANT ALL ON FUNCTION "public"."get_visible_sites"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_visible_sites"() TO "service_role";



GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "anon";
GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "service_role";



GRANT ALL ON FUNCTION "public"."invoke_capacity_monitor_if_critical"() TO "anon";
GRANT ALL ON FUNCTION "public"."invoke_capacity_monitor_if_critical"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."invoke_capacity_monitor_if_critical"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_admin"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_admin"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_admin"("_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_member_of_org"("check_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_member_of_org"("check_org_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_member_of_org"("check_org_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_siem_manager"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_siem_manager"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_siem_manager"("_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."manual_report_count"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."manual_report_count"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."manual_report_count"("_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."mark_alerts_read"("_event_uuids" "uuid"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."mark_alerts_read"("_event_uuids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."mark_alerts_read"("_event_uuids" "uuid"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."mark_all_notifications_read"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."mark_all_notifications_read"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."mark_all_notifications_read"("_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."mark_inactive_domains_by_heartbeat"() TO "anon";
GRANT ALL ON FUNCTION "public"."mark_inactive_domains_by_heartbeat"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."mark_inactive_domains_by_heartbeat"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_client_profile_sensitive_update"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_client_profile_sensitive_update"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_client_profile_sensitive_update"() TO "service_role";



GRANT ALL ON FUNCTION "public"."reactivate_domains_on_upgrade"("_user_id" "uuid", "_new_max_domains" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."reactivate_domains_on_upgrade"("_user_id" "uuid", "_new_max_domains" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."reactivate_domains_on_upgrade"("_user_id" "uuid", "_new_max_domains" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."refresh_manual_reports_count"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."refresh_manual_reports_count"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."refresh_manual_reports_count"("_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."reset_demo_data"("target_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reset_demo_data"("target_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."restore_scheduled_alerts_for_domain"("p_domain" "text", "p_new_site_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."restore_scheduled_alerts_for_domain"("p_domain" "text", "p_new_site_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."restore_scheduled_alerts_for_domain"("p_domain" "text", "p_new_site_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."same_organization"("user_id1" "uuid", "user_id2" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."same_organization"("user_id1" "uuid", "user_id2" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."same_organization"("user_id1" "uuid", "user_id2" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."schedule_alerts_deletion_for_site"("p_site_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."schedule_alerts_deletion_for_site"("p_site_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."schedule_alerts_deletion_for_site"("p_site_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."support_attachment_conv_id"("object_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."support_attachment_conv_id"("object_name" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."support_attachment_conv_id"("object_name" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."trigger_cleanup_reports"() TO "anon";
GRANT ALL ON FUNCTION "public"."trigger_cleanup_reports"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."trigger_cleanup_reports"() TO "service_role";



GRANT ALL ON FUNCTION "public"."trigger_enforce_limits_on_tier_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."trigger_enforce_limits_on_tier_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."trigger_enforce_limits_on_tier_change"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_ip_reputation_on_alert"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_ip_reputation_on_alert"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_ip_reputation_on_alert"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_manual_group_alert_count"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_manual_group_alert_count"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_manual_group_alert_count"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_popular_components_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_popular_components_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_popular_components_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_reports_count_on_delete"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_reports_count_on_delete"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_reports_count_on_delete"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_reports_count_on_insert"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_reports_count_on_insert"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_reports_count_on_insert"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_reports_count_on_update"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_reports_count_on_update"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_reports_count_on_update"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_site_last_heartbeat_from_heartbeat"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_site_last_heartbeat_from_heartbeat"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_site_last_heartbeat_from_heartbeat"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_sites_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_sites_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_sites_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_user_domain_count"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_user_domain_count"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_user_domain_count"() TO "service_role";



GRANT ALL ON FUNCTION "public"."user_in_current_org"("target_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."user_in_current_org"("target_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."user_in_current_org"("target_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_component_type"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_component_type"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_component_type"() TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_membership_limits"("_user_id" "uuid", "_action" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."validate_membership_limits"("_user_id" "uuid", "_action" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_membership_limits"("_user_id" "uuid", "_action" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_session_expiry"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_session_expiry"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_session_expiry"() TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_single_email_per_org"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_single_email_per_org"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_single_email_per_org"() TO "service_role";
























GRANT ALL ON TABLE "public"."alert_correlations" TO "anon";
GRANT ALL ON TABLE "public"."alert_correlations" TO "authenticated";
GRANT ALL ON TABLE "public"."alert_correlations" TO "service_role";



GRANT ALL ON TABLE "public"."alert_dedup_cache" TO "anon";
GRANT ALL ON TABLE "public"."alert_dedup_cache" TO "authenticated";
GRANT ALL ON TABLE "public"."alert_dedup_cache" TO "service_role";



GRANT ALL ON TABLE "public"."alert_groups" TO "anon";
GRANT ALL ON TABLE "public"."alert_groups" TO "authenticated";
GRANT ALL ON TABLE "public"."alert_groups" TO "service_role";



GRANT ALL ON TABLE "public"."alert_read_state" TO "anon";
GRANT ALL ON TABLE "public"."alert_read_state" TO "authenticated";
GRANT ALL ON TABLE "public"."alert_read_state" TO "service_role";



GRANT ALL ON TABLE "public"."alert_silences" TO "anon";
GRANT ALL ON TABLE "public"."alert_silences" TO "authenticated";
GRANT ALL ON TABLE "public"."alert_silences" TO "service_role";



GRANT ALL ON TABLE "public"."alerts" TO "anon";
GRANT ALL ON TABLE "public"."alerts" TO "authenticated";
GRANT ALL ON TABLE "public"."alerts" TO "service_role";



GRANT ALL ON TABLE "public"."announcement_dismissals" TO "anon";
GRANT ALL ON TABLE "public"."announcement_dismissals" TO "authenticated";
GRANT ALL ON TABLE "public"."announcement_dismissals" TO "service_role";



GRANT ALL ON TABLE "public"."api_keys" TO "anon";
GRANT ALL ON TABLE "public"."api_keys" TO "authenticated";
GRANT ALL ON TABLE "public"."api_keys" TO "service_role";



GRANT ALL ON TABLE "public"."api_usage_logs" TO "anon";
GRANT ALL ON TABLE "public"."api_usage_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."api_usage_logs" TO "service_role";



GRANT ALL ON TABLE "public"."backup_jobs" TO "anon";
GRANT ALL ON TABLE "public"."backup_jobs" TO "authenticated";
GRANT ALL ON TABLE "public"."backup_jobs" TO "service_role";



GRANT ALL ON TABLE "public"."blocked_ips" TO "anon";
GRANT ALL ON TABLE "public"."blocked_ips" TO "authenticated";
GRANT ALL ON TABLE "public"."blocked_ips" TO "service_role";



GRANT ALL ON TABLE "public"."bulk_pairing_attempts" TO "anon";
GRANT ALL ON TABLE "public"."bulk_pairing_attempts" TO "authenticated";
GRANT ALL ON TABLE "public"."bulk_pairing_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."bulk_pairing_batches" TO "anon";
GRANT ALL ON TABLE "public"."bulk_pairing_batches" TO "authenticated";
GRANT ALL ON TABLE "public"."bulk_pairing_batches" TO "service_role";



GRANT ALL ON TABLE "public"."capacity_alert_state" TO "anon";
GRANT ALL ON TABLE "public"."capacity_alert_state" TO "authenticated";
GRANT ALL ON TABLE "public"."capacity_alert_state" TO "service_role";



GRANT ALL ON TABLE "public"."domain_templates" TO "anon";
GRANT ALL ON TABLE "public"."domain_templates" TO "authenticated";
GRANT ALL ON TABLE "public"."domain_templates" TO "service_role";



GRANT ALL ON TABLE "public"."email_verifications" TO "anon";
GRANT ALL ON TABLE "public"."email_verifications" TO "authenticated";
GRANT ALL ON TABLE "public"."email_verifications" TO "service_role";



GRANT ALL ON TABLE "public"."encrypted_data" TO "anon";
GRANT ALL ON TABLE "public"."encrypted_data" TO "authenticated";
GRANT ALL ON TABLE "public"."encrypted_data" TO "service_role";



GRANT ALL ON TABLE "public"."external_resources" TO "anon";
GRANT ALL ON TABLE "public"."external_resources" TO "authenticated";
GRANT ALL ON TABLE "public"."external_resources" TO "service_role";



GRANT ALL ON TABLE "public"."heartbeats" TO "anon";
GRANT ALL ON TABLE "public"."heartbeats" TO "authenticated";
GRANT ALL ON TABLE "public"."heartbeats" TO "service_role";



GRANT ALL ON TABLE "public"."ip_reputation" TO "anon";
GRANT ALL ON TABLE "public"."ip_reputation" TO "authenticated";
GRANT ALL ON TABLE "public"."ip_reputation" TO "service_role";



GRANT ALL ON TABLE "public"."join_requests" TO "anon";
GRANT ALL ON TABLE "public"."join_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."join_requests" TO "service_role";



GRANT ALL ON TABLE "public"."login_attempts" TO "anon";
GRANT ALL ON TABLE "public"."login_attempts" TO "authenticated";
GRANT ALL ON TABLE "public"."login_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."manual_alert_group_members" TO "anon";
GRANT ALL ON TABLE "public"."manual_alert_group_members" TO "authenticated";
GRANT ALL ON TABLE "public"."manual_alert_group_members" TO "service_role";



GRANT ALL ON TABLE "public"."manual_alert_groups" TO "anon";
GRANT ALL ON TABLE "public"."manual_alert_groups" TO "authenticated";
GRANT ALL ON TABLE "public"."manual_alert_groups" TO "service_role";



GRANT ALL ON TABLE "public"."membership_tiers" TO "anon";
GRANT ALL ON TABLE "public"."membership_tiers" TO "authenticated";
GRANT ALL ON TABLE "public"."membership_tiers" TO "service_role";



GRANT ALL ON TABLE "public"."mitigation_logs" TO "anon";
GRANT ALL ON TABLE "public"."mitigation_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."mitigation_logs" TO "service_role";



GRANT ALL ON TABLE "public"."notification_rules" TO "anon";
GRANT ALL ON TABLE "public"."notification_rules" TO "authenticated";
GRANT ALL ON TABLE "public"."notification_rules" TO "service_role";



GRANT ALL ON TABLE "public"."organization_access_waitlist" TO "service_role";



GRANT ALL ON TABLE "public"."organization_settings" TO "anon";
GRANT ALL ON TABLE "public"."organization_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."organization_settings" TO "service_role";



GRANT ALL ON TABLE "public"."organizations" TO "anon";
GRANT ALL ON TABLE "public"."organizations" TO "authenticated";
GRANT ALL ON TABLE "public"."organizations" TO "service_role";



GRANT ALL ON TABLE "public"."password_resets" TO "anon";
GRANT ALL ON TABLE "public"."password_resets" TO "authenticated";
GRANT ALL ON TABLE "public"."password_resets" TO "service_role";



GRANT ALL ON TABLE "public"."pilot_access_sessions" TO "anon";
GRANT ALL ON TABLE "public"."pilot_access_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."pilot_access_sessions" TO "service_role";



GRANT ALL ON TABLE "public"."pilot_companies" TO "anon";
GRANT ALL ON TABLE "public"."pilot_companies" TO "authenticated";
GRANT ALL ON TABLE "public"."pilot_companies" TO "service_role";



GRANT ALL ON TABLE "public"."polar_webhook_logs" TO "anon";
GRANT ALL ON TABLE "public"."polar_webhook_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."polar_webhook_logs" TO "service_role";



GRANT ALL ON TABLE "public"."pricing_tiers" TO "anon";
GRANT ALL ON TABLE "public"."pricing_tiers" TO "authenticated";
GRANT ALL ON TABLE "public"."pricing_tiers" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."public_pricing_summary" TO "anon";
GRANT ALL ON TABLE "public"."public_pricing_summary" TO "authenticated";
GRANT ALL ON TABLE "public"."public_pricing_summary" TO "service_role";



GRANT ALL ON TABLE "public"."report_automations" TO "anon";
GRANT ALL ON TABLE "public"."report_automations" TO "authenticated";
GRANT ALL ON TABLE "public"."report_automations" TO "service_role";



GRANT ALL ON TABLE "public"."report_delivery_log" TO "anon";
GRANT ALL ON TABLE "public"."report_delivery_log" TO "authenticated";
GRANT ALL ON TABLE "public"."report_delivery_log" TO "service_role";



GRANT ALL ON TABLE "public"."report_history" TO "anon";
GRANT ALL ON TABLE "public"."report_history" TO "authenticated";
GRANT ALL ON TABLE "public"."report_history" TO "service_role";



GRANT ALL ON TABLE "public"."report_templates" TO "anon";
GRANT ALL ON TABLE "public"."report_templates" TO "authenticated";
GRANT ALL ON TABLE "public"."report_templates" TO "service_role";



GRANT ALL ON TABLE "public"."scheduled_plan_changes" TO "anon";
GRANT ALL ON TABLE "public"."scheduled_plan_changes" TO "authenticated";
GRANT ALL ON TABLE "public"."scheduled_plan_changes" TO "service_role";



GRANT ALL ON TABLE "public"."scheduled_reports" TO "anon";
GRANT ALL ON TABLE "public"."scheduled_reports" TO "authenticated";
GRANT ALL ON TABLE "public"."scheduled_reports" TO "service_role";



GRANT ALL ON TABLE "public"."security_audit_log" TO "anon";
GRANT ALL ON TABLE "public"."security_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."security_audit_log" TO "service_role";



GRANT ALL ON TABLE "public"."security_events" TO "anon";
GRANT ALL ON TABLE "public"."security_events" TO "authenticated";
GRANT ALL ON TABLE "public"."security_events" TO "service_role";



GRANT ALL ON TABLE "public"."siem_credentials" TO "anon";
GRANT ALL ON TABLE "public"."siem_credentials" TO "authenticated";
GRANT ALL ON TABLE "public"."siem_credentials" TO "service_role";



GRANT ALL ON TABLE "public"."site_auto_update_config" TO "anon";
GRANT ALL ON TABLE "public"."site_auto_update_config" TO "authenticated";
GRANT ALL ON TABLE "public"."site_auto_update_config" TO "service_role";



GRANT ALL ON TABLE "public"."site_configurations" TO "anon";
GRANT ALL ON TABLE "public"."site_configurations" TO "authenticated";
GRANT ALL ON TABLE "public"."site_configurations" TO "service_role";



GRANT ALL ON TABLE "public"."site_info" TO "anon";
GRANT ALL ON TABLE "public"."site_info" TO "authenticated";
GRANT ALL ON TABLE "public"."site_info" TO "service_role";



GRANT ALL ON TABLE "public"."site_tokens" TO "anon";
GRANT ALL ON TABLE "public"."site_tokens" TO "authenticated";
GRANT ALL ON TABLE "public"."site_tokens" TO "service_role";



GRANT ALL ON TABLE "public"."site_update_exclusions" TO "anon";
GRANT ALL ON TABLE "public"."site_update_exclusions" TO "authenticated";
GRANT ALL ON TABLE "public"."site_update_exclusions" TO "service_role";



GRANT ALL ON TABLE "public"."smtp_accounts" TO "anon";
GRANT ALL ON TABLE "public"."smtp_accounts" TO "authenticated";
GRANT ALL ON TABLE "public"."smtp_accounts" TO "service_role";



GRANT ALL ON TABLE "public"."stripe_webhook_logs" TO "anon";
GRANT ALL ON TABLE "public"."stripe_webhook_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."stripe_webhook_logs" TO "service_role";



GRANT ALL ON TABLE "public"."support_close_requests" TO "anon";
GRANT ALL ON TABLE "public"."support_close_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."support_close_requests" TO "service_role";



GRANT ALL ON TABLE "public"."support_conversations" TO "anon";
GRANT ALL ON TABLE "public"."support_conversations" TO "authenticated";
GRANT ALL ON TABLE "public"."support_conversations" TO "service_role";



GRANT ALL ON TABLE "public"."support_messages" TO "anon";
GRANT ALL ON TABLE "public"."support_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."support_messages" TO "service_role";



GRANT ALL ON TABLE "public"."support_settings" TO "anon";
GRANT ALL ON TABLE "public"."support_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."support_settings" TO "service_role";



GRANT ALL ON TABLE "public"."system_activity_log" TO "anon";
GRANT ALL ON TABLE "public"."system_activity_log" TO "authenticated";
GRANT ALL ON TABLE "public"."system_activity_log" TO "service_role";



GRANT ALL ON TABLE "public"."system_configurations" TO "anon";
GRANT ALL ON TABLE "public"."system_configurations" TO "authenticated";
GRANT ALL ON TABLE "public"."system_configurations" TO "service_role";



GRANT ALL ON TABLE "public"."terms_acceptances" TO "anon";
GRANT ALL ON TABLE "public"."terms_acceptances" TO "authenticated";
GRANT ALL ON TABLE "public"."terms_acceptances" TO "service_role";



GRANT ALL ON TABLE "public"."tier_domain_pricing" TO "anon";
GRANT ALL ON TABLE "public"."tier_domain_pricing" TO "authenticated";
GRANT ALL ON TABLE "public"."tier_domain_pricing" TO "service_role";



GRANT ALL ON TABLE "public"."token_audit" TO "anon";
GRANT ALL ON TABLE "public"."token_audit" TO "authenticated";
GRANT ALL ON TABLE "public"."token_audit" TO "service_role";



GRANT ALL ON TABLE "public"."tutorial_video_views" TO "anon";
GRANT ALL ON TABLE "public"."tutorial_video_views" TO "authenticated";
GRANT ALL ON TABLE "public"."tutorial_video_views" TO "service_role";



GRANT ALL ON TABLE "public"."tutorial_videos" TO "anon";
GRANT ALL ON TABLE "public"."tutorial_videos" TO "authenticated";
GRANT ALL ON TABLE "public"."tutorial_videos" TO "service_role";



GRANT ALL ON TABLE "public"."update_announcements" TO "anon";
GRANT ALL ON TABLE "public"."update_announcements" TO "authenticated";
GRANT ALL ON TABLE "public"."update_announcements" TO "service_role";



GRANT ALL ON TABLE "public"."user_feedback" TO "anon";
GRANT ALL ON TABLE "public"."user_feedback" TO "authenticated";
GRANT ALL ON TABLE "public"."user_feedback" TO "service_role";



GRANT ALL ON TABLE "public"."user_notifications" TO "anon";
GRANT ALL ON TABLE "public"."user_notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."user_notifications" TO "service_role";



GRANT ALL ON TABLE "public"."user_roles" TO "anon";
GRANT ALL ON TABLE "public"."user_roles" TO "authenticated";
GRANT ALL ON TABLE "public"."user_roles" TO "service_role";



GRANT ALL ON TABLE "public"."user_sessions" TO "anon";
GRANT ALL ON TABLE "public"."user_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."user_sessions" TO "service_role";



GRANT ALL ON TABLE "public"."user_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."user_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."user_subscriptions" TO "service_role";



GRANT ALL ON TABLE "public"."siemwp_blacklist" TO "anon";
GRANT ALL ON TABLE "public"."siemwp_blacklist" TO "authenticated";
GRANT ALL ON TABLE "public"."siemwp_blacklist" TO "service_role";



GRANT ALL ON TABLE "public"."waitlist_subscribers" TO "anon";
GRANT ALL ON TABLE "public"."waitlist_subscribers" TO "authenticated";
GRANT ALL ON TABLE "public"."waitlist_subscribers" TO "service_role";



GRANT ALL ON TABLE "public"."wordpress_alerts" TO "anon";
GRANT ALL ON TABLE "public"."wordpress_alerts" TO "authenticated";
GRANT ALL ON TABLE "public"."wordpress_alerts" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";






























