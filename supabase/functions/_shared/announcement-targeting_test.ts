import {
  normalizeTargetUserId,
  selectAnnouncementAudience,
  summarizeAnnouncementAudience,
} from "./announcement-targeting.ts";

const assertEquals = (actual: unknown, expected: unknown, message?: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message ?? `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
};

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const profiles = [
  { user_id: USER_A, full_name: "Alice", email: "alice@example.com", is_active: true, is_demo: false },
  { user_id: USER_B, full_name: "Bob", email: "bob@example.com", is_active: true, is_demo: false },
];

Deno.test("normalizeTargetUserId keeps global announcements untargeted", () => {
  assertEquals(normalizeTargetUserId(undefined), null);
  assertEquals(normalizeTargetUserId(null), null);
  assertEquals(normalizeTargetUserId(""), null);
  assertEquals(normalizeTargetUserId("all"), null);
});

Deno.test("normalizeTargetUserId accepts a valid user UUID", () => {
  assertEquals(normalizeTargetUserId(USER_A), USER_A);
});

Deno.test("normalizeTargetUserId rejects malformed user IDs", () => {
  let message = "";
  try {
    normalizeTargetUserId("not-a-user-id");
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assertEquals(message, "Invalid recipient");
});

Deno.test("selectAnnouncementAudience returns all real users for a global announcement", () => {
  assertEquals(selectAnnouncementAudience(null, profiles), profiles);
});

Deno.test("selectAnnouncementAudience returns only the targeted user", () => {
  assertEquals(selectAnnouncementAudience(USER_B, profiles), [profiles[1]]);
});

Deno.test("selectAnnouncementAudience returns no audience for a missing targeted user", () => {
  assertEquals(
    selectAnnouncementAudience("33333333-3333-4333-8333-333333333333", profiles),
    [],
  );
});

Deno.test("summarizeAnnouncementAudience counts reads only inside the target audience", () => {
  assertEquals(
    summarizeAnnouncementAudience(USER_B, profiles, [USER_A, USER_B]),
    {
      totalUsers: 1,
      dismissalCount: 1,
      dismissed: [profiles[1]],
      notDismissed: [],
    },
  );
});
