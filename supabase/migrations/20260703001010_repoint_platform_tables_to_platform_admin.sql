-- Las tablas de PLATAFORMA/AUDITORÍA se gobiernan con is_platform_admin.
-- Se conservan intactas las demás ramas (propio user_id, is_active público, service_role,
-- lectura pública de la versión del plugin). Los INSERT self-scoped no se tocan.

-- stripe_webhook_logs: solo administradores de la plataforma
DROP POLICY IF EXISTS "Admins can view webhook logs" ON public.stripe_webhook_logs;
CREATE POLICY "Admins can view webhook logs" ON public.stripe_webhook_logs
  FOR SELECT TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)));

-- security_audit_log: mantiene lectura propia
DROP POLICY IF EXISTS "security_audit_log_select" ON public.security_audit_log;
CREATE POLICY "security_audit_log_select" ON public.security_audit_log
  FOR SELECT TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)) OR (( SELECT auth.uid() AS uid) = user_id));

-- api_usage_logs: mantiene lectura propia
DROP POLICY IF EXISTS "api_usage_logs_select" ON public.api_usage_logs;
CREATE POLICY "api_usage_logs_select" ON public.api_usage_logs
  FOR SELECT TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)) OR (( SELECT auth.uid() AS uid) = user_id));

-- token_audit: mantiene lectura por site propio
DROP POLICY IF EXISTS "token_audit_select" ON public.token_audit;
CREATE POLICY "token_audit_select" ON public.token_audit
  FOR SELECT TO public
  USING (
    public.is_platform_admin(( SELECT auth.uid() AS uid))
    OR (EXISTS ( SELECT 1 FROM public.sites
                 WHERE sites.id = token_audit.site_id
                   AND sites.user_id = ( SELECT auth.uid() AS uid)))
  );

-- terms_acceptances: mantiene lectura propia (insert/update self/anon intactos)
DROP POLICY IF EXISTS "terms_acceptances_select" ON public.terms_acceptances;
CREATE POLICY "terms_acceptances_select" ON public.terms_acceptances
  FOR SELECT TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)) OR (( SELECT auth.uid() AS uid) = user_id));

-- system_activity_log: lectura solo staff (insert self intacto)
DROP POLICY IF EXISTS "Admins can view system activity log" ON public.system_activity_log;
CREATE POLICY "Admins can view system activity log" ON public.system_activity_log
  FOR SELECT TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)));

-- capacity_alert_state: mantiene rama service_role
DROP POLICY IF EXISTS "capacity_alert_state_select" ON public.capacity_alert_state;
CREATE POLICY "capacity_alert_state_select" ON public.capacity_alert_state
  FOR SELECT TO public
  USING (
    ((( SELECT auth.jwt() AS jwt) ->> 'role'::text) = 'service_role'::text)
    OR public.is_platform_admin(( SELECT auth.uid() AS uid))
  );

-- pilot_companies: gestión solo staff
DROP POLICY IF EXISTS "Admins can manage pilot companies" ON public.pilot_companies;
CREATE POLICY "Admins can manage pilot companies" ON public.pilot_companies
  FOR ALL TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));

-- security_events: lectura staff + AÑADE rama propia (antes ni el dueño leía sus eventos)
DROP POLICY IF EXISTS "Admins can view all security events" ON public.security_events;
CREATE POLICY "Admins can view all security events" ON public.security_events
  FOR SELECT TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)) OR (( SELECT auth.uid() AS uid) = user_id));
DROP POLICY IF EXISTS "Admins can update security events" ON public.security_events;
CREATE POLICY "Admins can update security events" ON public.security_events
  FOR UPDATE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)));

-- membership_tiers: mantiene lectura pública de las filas activas; escrituras solo staff
DROP POLICY IF EXISTS "membership_tiers_select" ON public.membership_tiers;
CREATE POLICY "membership_tiers_select" ON public.membership_tiers
  FOR SELECT TO public
  USING ((is_active = true) OR public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "membership_tiers_insert" ON public.membership_tiers;
CREATE POLICY "membership_tiers_insert" ON public.membership_tiers
  FOR INSERT TO public
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "membership_tiers_update" ON public.membership_tiers;
CREATE POLICY "membership_tiers_update" ON public.membership_tiers
  FOR UPDATE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "membership_tiers_delete" ON public.membership_tiers;
CREATE POLICY "membership_tiers_delete" ON public.membership_tiers
  FOR DELETE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)));

-- pricing_tiers: SELECT público (true) intacto; escrituras solo staff
DROP POLICY IF EXISTS "pricing_tiers_insert" ON public.pricing_tiers;
CREATE POLICY "pricing_tiers_insert" ON public.pricing_tiers
  FOR INSERT TO public
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "pricing_tiers_update" ON public.pricing_tiers;
CREATE POLICY "pricing_tiers_update" ON public.pricing_tiers
  FOR UPDATE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "pricing_tiers_delete" ON public.pricing_tiers;
CREATE POLICY "pricing_tiers_delete" ON public.pricing_tiers
  FOR DELETE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)));

-- system_configurations: mantiene la lectura pública de latest_siemwp_plugin_version;
-- lectura general + escrituras solo staff
DROP POLICY IF EXISTS "Only admins can view system configurations" ON public.system_configurations;
CREATE POLICY "Only admins can view system configurations" ON public.system_configurations
  FOR SELECT TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "Only admins can insert system configurations" ON public.system_configurations;
CREATE POLICY "Only admins can insert system configurations" ON public.system_configurations
  FOR INSERT TO public
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "Only admins can update system configurations" ON public.system_configurations;
CREATE POLICY "Only admins can update system configurations" ON public.system_configurations
  FOR UPDATE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));

-- siemwp_blacklist: mantiene lectura pública de entradas activas; escrituras solo staff
DROP POLICY IF EXISTS "siemwp_blacklist_select" ON public.siemwp_blacklist;
CREATE POLICY "siemwp_blacklist_select" ON public.siemwp_blacklist
  FOR SELECT TO public
  USING ((is_active = true) OR public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "siemwp_blacklist_insert" ON public.siemwp_blacklist;
CREATE POLICY "siemwp_blacklist_insert" ON public.siemwp_blacklist
  FOR INSERT TO public
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "siemwp_blacklist_update" ON public.siemwp_blacklist;
CREATE POLICY "siemwp_blacklist_update" ON public.siemwp_blacklist
  FOR UPDATE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (public.is_platform_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "siemwp_blacklist_delete" ON public.siemwp_blacklist;
CREATE POLICY "siemwp_blacklist_delete" ON public.siemwp_blacklist
  FOR DELETE TO public
  USING (public.is_platform_admin(( SELECT auth.uid() AS uid)));
