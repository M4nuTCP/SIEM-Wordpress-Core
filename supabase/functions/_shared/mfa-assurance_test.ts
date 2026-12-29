import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { decodeJwtPayloadSafe, getUserEnforcingMfa, requireAal2IfEnrolled, sessionNeedsAal2 } from "./mfa-assurance.ts";
import { ALERT_BODY_MAX_BYTES, readAlertBody } from "./siemwp-utils.ts";

function jwtWith(claims: Record<string, unknown>): string {
  const enc = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${enc({ alg: "HS256", typ: "JWT" })}.${enc(claims)}.signature`;
}

function clientWithFactors(factors: Array<{ status: string }> | null, error: unknown = null, throws = false) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    auth: {
      admin: {
        mfa: {
          listFactors: () => {
            calls++;
            if (throws) throw new Error("boom");
            return Promise.resolve({ data: factors ? { factors } : null, error });
          },
        },
      },
    },
  };
}

Deno.test("aal2 session passes without listing factors", async () => {
  const client = clientWithFactors([{ status: "verified" }]);
  const result = await requireAal2IfEnrolled(client, "u1", jwtWith({ aal: "aal2" }));
  assertEquals(result, { ok: true });
  assertEquals(client.calls, 0);
});

Deno.test("aal1 session of a user with a verified TOTP factor is denied", async () => {
  const client = clientWithFactors([{ status: "verified" }]);
  const result = await requireAal2IfEnrolled(client, "u1", jwtWith({ aal: "aal1" }));
  assertEquals(result, { ok: false, error: "mfa_required" });
});

Deno.test("a token without aal claim is treated as aal1", async () => {
  const client = clientWithFactors([{ status: "verified" }]);
  const result = await requireAal2IfEnrolled(client, "u1", jwtWith({ sub: "u1" }));
  assertEquals(result.ok, false);
});

Deno.test("aal1 session of a user without factors or with an unverified factor passes", async () => {
  assertEquals(await requireAal2IfEnrolled(clientWithFactors([]), "u1", jwtWith({ aal: "aal1" })), { ok: true });
  assertEquals(
    await requireAal2IfEnrolled(clientWithFactors([{ status: "unverified" }]), "u1", jwtWith({ aal: "aal1" })),
    { ok: true },
  );
});

Deno.test("an error listing factors does not lock the user out", async () => {
  assertEquals(
    await requireAal2IfEnrolled(clientWithFactors(null, { message: "down" }), "u1", jwtWith({ aal: "aal1" })),
    { ok: true },
  );
  assertEquals(
    await requireAal2IfEnrolled(clientWithFactors(null, null, true), "u1", jwtWith({ aal: "aal1" })),
    { ok: true },
  );
});

Deno.test("garbage tokens decode to null and are treated as aal1", async () => {
  assertEquals(decodeJwtPayloadSafe("not-a-jwt"), null);
  const result = await requireAal2IfEnrolled(clientWithFactors([{ status: "verified" }]), "u1", "not-a-jwt");
  assertEquals(result.ok, false);
});

const req = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://example.test", { method: "POST", body, headers });

Deno.test("readAlertBody accepts a normal alert", async () => {
  const result = await readAlertBody(req(JSON.stringify({ title: "t", message: "m", details: { a: 1 } })));
  assertEquals(result.ok, true);
});

Deno.test("readAlertBody rejects oversized bodies, long titles and huge details", async () => {
  const big = await readAlertBody(req("x".repeat(ALERT_BODY_MAX_BYTES + 1)));
  assertEquals(big.ok === false && big.status, 413);

  const declared = await readAlertBody(req("{}", { "content-length": String(ALERT_BODY_MAX_BYTES + 1) }));
  assertEquals(declared.ok === false && declared.status, 413);

  const title = await readAlertBody(req(JSON.stringify({ title: "a".repeat(256) })));
  assertEquals(title.ok === false && title.status, 400);

  const details = await readAlertBody(req(JSON.stringify({ title: "t", details: { blob: "a".repeat(33 * 1024) } })));
  assertEquals(details.ok === false && details.status, 413);
});

Deno.test("readAlertBody rejects invalid JSON, arrays and non-string titles", async () => {
  assertEquals((await readAlertBody(req("{not json"))).ok, false);
  assertEquals((await readAlertBody(req("[]"))).ok, false);
  assertEquals((await readAlertBody(req(JSON.stringify({ title: 5 })))).ok, false);
  assertEquals((await readAlertBody(req(JSON.stringify({ title: "t", details: "str" })))).ok, false);
});

function userClient(user: unknown, error: unknown = null) {
  const seen: unknown[] = [];
  return {
    seen,
    auth: {
      getUser: (jwt?: string) => {
        seen.push(jwt);
        return Promise.resolve({ data: { user }, error });
      },
    },
  };
}
const reqWith = (jwt: string) => new Request("https://x.invalid", { headers: { Authorization: `Bearer ${jwt}` } });

Deno.test("sessionNeedsAal2: only verified factors with a non-aal2 session", () => {
  const aal1 = jwtWith({ aal: "aal1" });
  const aal2 = jwtWith({ aal: "aal2" });
  assertEquals(sessionNeedsAal2({ factors: [{ status: "verified" }] }, aal1), true);
  assertEquals(sessionNeedsAal2({ factors: [{ status: "verified" }] }, aal2), false);
  assertEquals(sessionNeedsAal2({ factors: [{ status: "unverified" }] }, aal1), false);
  assertEquals(sessionNeedsAal2({ factors: [] }, aal1), false);
  assertEquals(sessionNeedsAal2({}, aal1), false);
  assertEquals(sessionNeedsAal2(null, "garbage"), false);
});

Deno.test("getUserEnforcingMfa: drop-in for getUser", async () => {
  const aal1 = jwtWith({ aal: "aal1" });
  const aal2 = jwtWith({ aal: "aal2" });
  const enrolled = { id: "u1", factors: [{ status: "verified" }] };
  const plain = { id: "u2", factors: [] };

  // Con 2FA y solo contraseña: sin usuario y error mfa_required.
  let r = await getUserEnforcingMfa(userClient(enrolled), reqWith(aal1));
  assertEquals(r.data.user, null);
  assertEquals(r.error.message, "mfa_required");

  // Con 2FA y código verificado: pasa igual que getUser.
  r = await getUserEnforcingMfa(userClient(enrolled), reqWith(aal2));
  assertEquals(r.data.user.id, "u1");
  assertEquals(r.error, null);

  // Sin 2FA en aal1 (el caso normal hoy): sin cambios.
  r = await getUserEnforcingMfa(userClient(plain), reqWith(aal1));
  assertEquals(r.data.user.id, "u2");

  // Token explícito con prefijo Bearer y header ausente.
  const c = userClient(plain);
  r = await getUserEnforcingMfa(c, new Request("https://x.invalid"), `Bearer ${aal1}`);
  assertEquals(c.seen, [aal1]);
  assertEquals(r.data.user.id, "u2");

  // Errores de getUser se devuelven tal cual.
  const err = { message: "invalid JWT" };
  r = await getUserEnforcingMfa(userClient(null, err), reqWith(aal1));
  assertEquals(r.error, err);
  assertEquals(r.data.user, null);
});
