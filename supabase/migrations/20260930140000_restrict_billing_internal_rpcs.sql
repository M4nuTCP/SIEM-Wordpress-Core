-- Internal limit/retention jobs and subscription helpers run as service_role.
-- SECURITY DEFINER does not bypass EXECUTE permissions: remove the implicit
-- PUBLIC grant as well as explicit API-role grants. Trigger owners retain access.
REVOKE ALL ON FUNCTION
  public.enforce_subscription_limits_for_user(uuid, boolean),
  public.enforce_all_subscription_limits(),
  public.calculate_subscription_cost(uuid, integer),
  public.validate_membership_limits(uuid, text),
  public.cleanup_alerts_by_retention(),
  public.admin_organization_summaries(),
  public.report_quota_user_ids(uuid),
  public.report_quota_limit(uuid),
  public.manual_report_count(uuid),
  public.refresh_manual_reports_count(uuid),
  public.cleanup_reports_by_limit(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.enforce_subscription_limits_for_user(uuid, boolean),
  public.enforce_all_subscription_limits(),
  public.calculate_subscription_cost(uuid, integer),
  public.validate_membership_limits(uuid, text),
  public.cleanup_alerts_by_retention(),
  public.admin_organization_summaries(),
  public.report_quota_user_ids(uuid),
  public.report_quota_limit(uuid),
  public.manual_report_count(uuid),
  public.refresh_manual_reports_count(uuid),
  public.cleanup_reports_by_limit(uuid)
TO service_role;
