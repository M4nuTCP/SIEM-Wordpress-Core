import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { base32Decode, base32Encode, generateTotpSecret, otpauthUri, totpCode, verifyTotp } from "./totp.ts";

// RFC 6238 appendix B, SHA-1, secret "12345678901234567890" (last 6 digits of the 8-digit vectors).
const RFC_SECRET = base32Encode(new TextEncoder().encode("12345678901234567890"));
const VECTORS: Array<[number, string]> = [
  [59, "287082"],
  [1111111109, "081804"],
  [1111111111, "050471"],
  [1234567890, "005924"],
  [2000000000, "279037"],
  [20000000000, "353130"],
];

Deno.test("base32 round-trips and secrets are 32 chars", () => {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  assertEquals(base32Decode(base32Encode(bytes)), bytes);
  assertEquals(generateTotpSecret().length, 32);
});

Deno.test("matches the RFC 6238 SHA-1 vectors", async () => {
  for (const [seconds, expected] of VECTORS) {
    assertEquals(await totpCode(RFC_SECRET, seconds * 1000), expected);
  }
});

Deno.test("verifies with one step of drift and refuses replays", async () => {
  const now = 1111111111 * 1000;
  const counter = Math.floor(1111111111 / 30);
  assertEquals(await verifyTotp(RFC_SECRET, "050471", { nowMs: now }), counter);
  assertEquals(await verifyTotp(RFC_SECRET, "050471", { nowMs: now + 30_000 }), counter); // previous step
  assertEquals(await verifyTotp(RFC_SECRET, "050471", { nowMs: now - 30_000 }), counter); // next step
  assertEquals(await verifyTotp(RFC_SECRET, "050471", { nowMs: now + 60_000 }), null); // too old
  assertEquals(await verifyTotp(RFC_SECRET, "050471", { nowMs: now, lastCounter: counter }), null); // replay
  assertEquals(await verifyTotp(RFC_SECRET, "000000", { nowMs: now }), null);
  assertEquals(await verifyTotp(RFC_SECRET, "05047", { nowMs: now }), null);
});

Deno.test("otpauth uri carries issuer, account and secret", () => {
  const uri = otpauthUri("SIEM WordPress Admin", "admin", "ABC234");
  assertEquals(uri.startsWith("otpauth://totp/SIEM%20WordPress%20Admin%3Aadmin?"), true);
  assertEquals(uri.includes("secret=ABC234"), true);
  assertEquals(uri.includes("issuer=SIEM+WordPress+Admin"), true);
});
