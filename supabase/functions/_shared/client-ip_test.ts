import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { trustedClientIp } from './client-ip.ts';

const req = (headers: Record<string, string>) => new Request('https://x.invalid', { headers });

Deno.test('ignores a spoofed x-forwarded-for and uses the platform headers', () => {
  assertEquals(trustedClientIp(req({ 'x-forwarded-for': '203.0.113.77', 'cf-connecting-ip': '203.0.113.42' })), '203.0.113.42');
  assertEquals(trustedClientIp(req({ 'x-forwarded-for': '203.0.113.77', 'x-real-ip': '203.0.113.42' })), '203.0.113.42');
  assertEquals(trustedClientIp(req({ 'x-forwarded-for': '203.0.113.77' })), null);
  assertEquals(trustedClientIp(req({})), null);
});

Deno.test('accepts IPv6 and rejects garbage', () => {
  assertEquals(trustedClientIp(req({ 'cf-connecting-ip': '2001:db8::1' })), '2001:db8::1');
  assertEquals(trustedClientIp(req({ 'cf-connecting-ip': 'evil, 198.51.100.4' , 'x-real-ip': '198.51.100.2' })), '198.51.100.2');
  assertEquals(trustedClientIp(req({ 'cf-connecting-ip': '<script>' })), null);
});
