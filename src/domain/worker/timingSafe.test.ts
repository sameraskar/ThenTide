// src/domain/worker/timingSafe.test.ts
// Task 17.5: Property 41 - Worker and keepalive secret check in Vitest (Req 21.3)

import { describe, it, expect } from 'vitest';
import { timingSafeEqual } from '../../../supabase/functions/_shared/timing-safe';

describe('Property 41: Worker and keepalive secret check', () => {
  const secret = 'super-secret-token-12345';

  it('accepts identical secrets', async () => {
    expect(await timingSafeEqual(secret, secret)).toBe(true);
  });

  it('rejects empty or missing strings', async () => {
    expect(await timingSafeEqual('', secret)).toBe(false);
    expect(await timingSafeEqual(secret, '')).toBe(false);
    expect(await timingSafeEqual('', '')).toBe(false);
  });

  it('rejects wrong-length strings', async () => {
    expect(await timingSafeEqual('super-secret', secret)).toBe(false);
    expect(await timingSafeEqual('super-secret-token-123456789', secret)).toBe(false);
  });

  it('rejects near-miss strings with single character difference', async () => {
    expect(await timingSafeEqual('super-secret-token-12346', secret)).toBe(false);
    expect(await timingSafeEqual('Super-secret-token-12345', secret)).toBe(false);
    expect(await timingSafeEqual('super-secret-token-12344', secret)).toBe(false);
  });
});
