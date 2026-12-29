-- Scope the "SIEM manager" policies by organization. can_manage_siem() only
-- checks a role, so these policies also require the row to belong to the caller:
-- own rows, or rows of the caller's organization when the caller manages SIEM.

CREATE OR REPLACE FUNCTION public.same_org_user(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = p_user_id AND p.organization_id IS NOT NULL AND p.organization_id = public.current_user_org_id()
  );
$$;
REVOKE ALL ON FUNCTION public.same_org_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.same_org_user(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.same_org_site(p_site_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT p_site_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.sites s
    WHERE s.id = p_site_id AND s.organization_id IS NOT NULL AND s.organization_id = public.current_user_org_id()
  );
$$;
REVOKE ALL ON FUNCTION public.same_org_site(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.same_org_site(uuid) TO authenticated, service_role;

-- alert_silences
DROP POLICY IF EXISTS "Users and SIEM managers can view silences" ON public.alert_silences;
DROP POLICY IF EXISTS "Users and SIEM managers can create silences" ON public.alert_silences;
DROP POLICY IF EXISTS "Users and SIEM managers can update silences" ON public.alert_silences;
DROP POLICY IF EXISTS "Users and SIEM managers can delete silences" ON public.alert_silences;
CREATE POLICY "alert_silences_select_org" ON public.alert_silences FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND (public.same_org_user(user_id) OR public.same_org_site(site_id))));
CREATE POLICY "alert_silences_insert_org" ON public.alert_silences FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (site_id IS NULL OR public.same_org_site(site_id)));
CREATE POLICY "alert_silences_update_org" ON public.alert_silences FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND (public.same_org_user(user_id) OR public.same_org_site(site_id))))
  WITH CHECK (site_id IS NULL OR public.same_org_site(site_id));
CREATE POLICY "alert_silences_delete_org" ON public.alert_silences FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND (public.same_org_user(user_id) OR public.same_org_site(site_id))));

-- scheduled_reports
DROP POLICY IF EXISTS "Users and SIEM managers can manage scheduled reports" ON public.scheduled_reports;
CREATE POLICY "scheduled_reports_manage_org" ON public.scheduled_reports FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND public.same_org_user(user_id)))
  WITH CHECK (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND public.same_org_user(user_id)));

-- backup_jobs
DROP POLICY IF EXISTS "backup_jobs_select" ON public.backup_jobs;
DROP POLICY IF EXISTS "backup_jobs_insert" ON public.backup_jobs;
DROP POLICY IF EXISTS "backup_jobs_update" ON public.backup_jobs;
CREATE POLICY "backup_jobs_select_org" ON public.backup_jobs FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND public.same_org_user(user_id)));
CREATE POLICY "backup_jobs_insert_org" ON public.backup_jobs FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND public.same_org_user(user_id)));
CREATE POLICY "backup_jobs_update_org" ON public.backup_jobs FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND public.same_org_user(user_id)))
  WITH CHECK (user_id = (SELECT auth.uid()) OR (public.can_manage_siem((SELECT auth.uid())) AND public.same_org_user(user_id)));
