/// <reference lib="deno.ns" />

import { isLocalDevelopmentUrl } from './localDomain.ts';

Deno.test('detects a .local WordPress URL', () => {
  if (!isLocalDevelopmentUrl('https://mybox.local/')) {
    throw new Error('Expected .local URL to be detected');
  }
});

Deno.test('detects .local case-insensitively and with a port', () => {
  if (!isLocalDevelopmentUrl('http://WordPress.LOCAL:8080/wp-admin')) {
    throw new Error('Expected uppercase .LOCAL URL to be detected');
  }
});

Deno.test('does not flag a public domain containing the word local', () => {
  if (isLocalDevelopmentUrl('https://local.site.example')) {
    throw new Error('Public domain must not be flagged');
  }
});

Deno.test('does not flag malformed or incomplete input', () => {
  for (const value of ['', 'mybox.local', 'not a url', 'https://site.example']) {
    if (isLocalDevelopmentUrl(value)) {
      throw new Error(`Unexpected local-domain detection for ${value}`);
    }
  }
});
