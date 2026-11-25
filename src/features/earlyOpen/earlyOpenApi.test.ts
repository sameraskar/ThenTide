// Regression tests for the early-opening vote wire format (2026-11-23).
// public.vote_early_open_request(uuid, app.vote_decision) takes the enum labels 'ACCEPT' | 'REJECT'; the client sent 'accept' | 'reject', which
// PostgREST cannot cast (22P02), so every vote from the app failed. The browser Supabase client is mocked: no network.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));

import { fromDecision, getEarlyOpenStatus, toDecision, voteEarlyOpenRequest } from './earlyOpenApi';

beforeEach(() => {
  rpc.mockReset();
});

describe('voteEarlyOpenRequest sends the app.vote_decision enum labels', () => {
  it.each([
    ['accept', 'ACCEPT'],
    ['reject', 'REJECT'],
  ] as const)('UI decision %s is sent as p_decision %s', async (ui, wire) => {
    rpc.mockResolvedValue({ data: { ok: true, status: 'PENDING', decision: wire }, error: null });
    const res = await voteEarlyOpenRequest('req-1', ui);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('vote_early_open_request', { p_request_id: 'req-1', p_decision: wire });
    expect(res).toEqual({ ok: true, value: { status: 'PENDING', decision: ui } });
  });

  it('never sends a lower-case decision', async () => {
    rpc.mockResolvedValue({ data: { ok: true, status: 'REJECTED' }, error: null });
    await voteEarlyOpenRequest('req-1', 'accept');
    await voteEarlyOpenRequest('req-1', 'reject');
    for (const [, args] of rpc.mock.calls) expect(args.p_decision).toMatch(/^(ACCEPT|REJECT)$/);
  });

  it('returns the mapped error when the RPC fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'TT_DUPLICATE_VOTE', code: 'P0001' } });
    const res = await voteEarlyOpenRequest('req-1', 'accept');
    expect(res.ok).toBe(false);
  });
});

describe('decision mapping', () => {
  it('toDecision maps both UI values', () => {
    expect(toDecision('accept')).toBe('ACCEPT');
    expect(toDecision('reject')).toBe('REJECT');
  });

  it('fromDecision maps stored enum labels back and rejects anything else', () => {
    expect(fromDecision('ACCEPT')).toBe('accept');
    expect(fromDecision('REJECT')).toBe('reject');
    expect(fromDecision('accept')).toBe('accept');
    expect(fromDecision(null)).toBeNull();
    expect(fromDecision(undefined)).toBeNull();
    expect(fromDecision('YES')).toBeNull();
  });
});

describe('getEarlyOpenStatus normalizes user_vote', () => {
  it.each([
    ['ACCEPT', 'accept'],
    ['REJECT', 'reject'],
    [null, null],
  ] as const)('stored vote %s becomes %s', async (stored, ui) => {
    rpc.mockResolvedValue({ data: { has_request: true, user_vote: stored, votes_summary: { total_roster: 3 } }, error: null });
    const res = await getEarlyOpenStatus('cap-1');
    expect(rpc).toHaveBeenCalledWith('get_early_open_status', { p_capsule_id: 'cap-1' });
    expect(res).toEqual({ ok: true, value: { has_request: true, user_vote: ui, votes_summary: { total_roster: 3 } } });
  });

  it('passes a null result (not a member) through', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await getEarlyOpenStatus('cap-1')).toEqual({ ok: true, value: null });
  });
});
