import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { escapeHtml, escapeHtmlDeep, safeCssColor, safeImageSrc } from './html-escape.ts';

Deno.test('escapeHtml neutralises markup and both quote styles', () => {
  assertEquals(escapeHtml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assertEquals(escapeHtml(null), '');
  assertEquals(escapeHtml(42), '42');
});

Deno.test('escapeHtmlDeep escapes nested strings and keeps other values', () => {
  const out = escapeHtmlDeep({ a: '<b>', n: 3, ok: true, none: null, list: [{ s: '"x"' }, 7] });
  assertEquals(out, { a: '&lt;b&gt;', n: 3, ok: true, none: null, list: [{ s: '&quot;x&quot;' }, 7] });
});

Deno.test('safeCssColor accepts colours and rejects CSS injection', () => {
  assertEquals(safeCssColor('#1e3a8a', '#000'), '#1e3a8a');
  assertEquals(safeCssColor('rgb(1, 2, 3)', '#000'), 'rgb(1, 2, 3)');
  assertEquals(safeCssColor('navy', '#000'), 'navy');
  assertEquals(safeCssColor('red;background:url(http://169.254.169.254/)', '#000'), '#000');
  assertEquals(safeCssColor('"><script>', '#000'), '#000');
});

Deno.test('safeImageSrc allows https and inline images only', () => {
  assertEquals(safeImageSrc('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assertEquals(safeImageSrc('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  assertEquals(safeImageSrc("https://x.example/a').png"), 'https://x.example/a%27%29.png');
  assertEquals(safeImageSrc('javascript:alert(1)'), '');
  assertEquals(safeImageSrc('file:///etc/passwd'), '');
  assertEquals(safeImageSrc('http://169.254.169.254/latest'), '');
  assertEquals(safeImageSrc('data:text/html;base64,PHNjcmlwdD4='), '');
  assertEquals(safeImageSrc(''), '');
});
