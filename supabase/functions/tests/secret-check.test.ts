// supabase/functions/tests/secret-check.test.ts
// Task 17.5: Property 41 - Worker and keepalive secret check (Req 21.3)
// Tests that missing, empty, wrong-length, and near-miss secrets fail timing-safely.

import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { timingSafeEqual } from '../_shared/timing-safe.ts';

Deno.test('Property 41: timingSafeEqual accepts identical strings', async () => {
  const secret = 'super-secret-token-12345';
  assertEquals(await timingSafeEqual(secret, secret), true);
});

Deno.test('Property 41: timingSafeEqual rejects empty or missing strings', async () => {
  const secret = 'super-secret-token-12345';
  assertEquals(await timingSafeEqual('', secret), false);
  assertEquals(await timingSafeEqual(secret, ''), false);
  assertEquals(await timingSafeEqual('', ''), false);
});

Deno.test('Property 41: timingSafeEqual rejects wrong-length strings', async () => {
  const secret = 'super-secret-token-12345';
  assertEquals(await timingSafeEqual('super-secret', secret), false);
  assertEquals(await timingSafeEqual('super-secret-token-123456789', secret), false);
});

Deno.test('Property 41: timingSafeEqual rejects near-miss strings (one character difference)', async () => {
  const secret = 'super-secret-token-12345';
  const nearMiss1 = 'super-secret-token-12346';
  const nearMiss2 = 'Super-secret-token-12345';
  assertEquals(await timingSafeEqual(nearMiss1, secret), false);
  assertEquals(await timingSafeEqual(nearMiss2, secret), false);
});
