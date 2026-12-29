-- Allow platform admins to target an announcement to one specific user.
-- NULL preserves the existing global-announcement behavior.
ALTER TABLE public.update_announcements
  ADD COLUMN target_user_id uuid NULL;

ALTER TABLE public.update_announcements
  ADD CONSTRAINT update_announcements_target_user_id_fkey
  FOREIGN KEY (target_user_id)
  REFERENCES auth.users(id)
  ON DELETE CASCADE;

CREATE INDEX idx_update_announcements_active_target_created
  ON public.update_announcements (target_user_id, created_at DESC)
  WHERE is_active = true;

DROP POLICY IF EXISTS "Authenticated users can read active announcements"
  ON public.update_announcements;

CREATE POLICY "Users can read active announcements for their audience"
  ON public.update_announcements
  FOR SELECT
  TO authenticated
  USING (
    is_active = true
    AND (
      target_user_id IS NULL
      OR target_user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Users can insert own dismissals"
  ON public.announcement_dismissals;

CREATE POLICY "Users can dismiss announcements for their audience"
  ON public.announcement_dismissals
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.update_announcements announcement
      WHERE announcement.id = announcement_id
        AND announcement.is_active = true
        AND (
          announcement.target_user_id IS NULL
          OR announcement.target_user_id = (SELECT auth.uid())
        )
    )
  );

COMMENT ON COLUMN public.update_announcements.target_user_id IS
  'NULL for global announcements; auth.users.id for a private announcement visible only to that user.';
