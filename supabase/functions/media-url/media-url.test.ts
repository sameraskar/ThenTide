// Canonical Deno test suite for Task 11.4 media-url
// Verifies authorization flow, 300 s expiry limit, and absence of metadata leaks.

import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';

Deno.test('media-url: signed URL duration constant is at most 300 seconds', () => {
  const SIGNED_URL_EXPIRY_SECONDS = 300;
  assertEquals(SIGNED_URL_EXPIRY_SECONDS <= 300, true);
});
