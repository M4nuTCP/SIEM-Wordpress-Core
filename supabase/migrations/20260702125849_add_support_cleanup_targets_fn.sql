CREATE OR REPLACE FUNCTION public.support_cleanup_targets()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, storage
AS $function$
  WITH resolved AS (
    SELECT id
    FROM public.support_conversations
    WHERE status = 'resolved'
      AND closed_at IS NOT NULL
      AND closed_at < now() - interval '30 days'
  ),
  resolved_objs AS (
    SELECT o.name
    FROM storage.objects o
    WHERE o.bucket_id = 'support-attachments'
      AND public.support_attachment_conv_id(o.name) IN (SELECT id FROM resolved)
  ),
  orphan_objs AS (
    SELECT o.name
    FROM storage.objects o
    LEFT JOIN public.support_conversations c
      ON c.id = public.support_attachment_conv_id(o.name)
    WHERE o.bucket_id = 'support-attachments'
      AND c.id IS NULL
      AND o.created_at < now() - interval '1 day'
  )
  SELECT jsonb_build_object(
    'resolved_conv_ids', COALESCE((SELECT jsonb_agg(id) FROM resolved), '[]'::jsonb),
    'object_names', COALESCE((
      SELECT jsonb_agg(name)
      FROM (SELECT name FROM resolved_objs UNION SELECT name FROM orphan_objs) u
    ), '[]'::jsonb)
  );
$function$;

REVOKE ALL ON FUNCTION public.support_cleanup_targets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_cleanup_targets() TO service_role;;
