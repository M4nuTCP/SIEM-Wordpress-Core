export interface AnnouncementAudienceProfile {
  user_id: string;
  full_name?: string | null;
  email?: string | null;
  is_active?: boolean;
  is_demo?: boolean;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeTargetUserId(value: unknown): string | null {
  if (value === undefined || value === null || value === "" || value === "all") {
    return null;
  }

  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new Error("Invalid recipient");
  }

  return value;
}

export function selectAnnouncementAudience<T extends AnnouncementAudienceProfile>(
  targetUserId: string | null,
  profiles: T[],
): T[] {
  if (!targetUserId) return profiles;
  return profiles.filter((profile) => profile.user_id === targetUserId);
}

export function summarizeAnnouncementAudience<T extends AnnouncementAudienceProfile>(
  targetUserId: string | null,
  profiles: T[],
  dismissedUserIds: Iterable<string>,
) {
  const audience = selectAnnouncementAudience(targetUserId, profiles);
  const dismissedSet = new Set(dismissedUserIds);
  const dismissed = audience.filter((profile) => dismissedSet.has(profile.user_id));
  const notDismissed = audience.filter((profile) => !dismissedSet.has(profile.user_id));

  return {
    totalUsers: audience.length,
    dismissalCount: dismissed.length,
    dismissed,
    notDismissed,
  };
}
