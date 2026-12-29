import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { pdfCellText } from '../supabase/functions/_shared/report-pdf.ts';
import { languageFor, languagesByEmail } from '../supabase/functions/_shared/recipient-language.ts';

Deno.test('pdfCellText breaks a long token without losing characters', () => {
  const url = `https://shop.example/?q=${'a'.repeat(300)}`;
  const text = pdfCellText(url, 100, 8);
  assert(text.includes('\n'));
  assertEquals(text.replace(/\n/g, ''), url);
  assertEquals(pdfCellText('Contact Form', 100, 8), 'Contact Form');
});

Deno.test('the language of an e-mail comes from the profile of its recipient', async () => {
  const rows = [{ email: 'Ana@agency.example', language: 'es' }, { email: 'bob@agency.example', language: 'en' }];
  const client = { from: () => ({ select: () => ({ in: () => Promise.resolve({ data: rows, error: null }) }) }) };
  const languages = await languagesByEmail(client, ['ana@agency.example', 'bob@agency.example', 'other@agency.example']);
  assertEquals(languageFor(languages, 'ana@agency.example'), 'es');
  assertEquals(languageFor(languages, 'bob@agency.example'), 'en');
  assertEquals(languageFor(languages, 'other@agency.example'), 'en');
});

Deno.test('e-mails fall back to English when the profiles cannot be read', async () => {
  const client = { from: () => ({ select: () => ({ in: () => Promise.resolve({ data: null, error: { message: 'x' } }) }) }) };
  assertEquals(languageFor(await languagesByEmail(client, ['ana@agency.example']), 'ana@agency.example'), 'en');
});
