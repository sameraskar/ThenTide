import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpcMock = vi.hoisted(() => vi.fn());
const getUserMock = vi.hoisted(() => vi.fn());
const signOutMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: rpcMock,
    auth: {
      getUser: getUserMock,
      signOut: signOutMock,
      getSession: vi.fn(),
    },
  }),
}));

import { exitSandbox } from './demoApi';

describe('demoApi.exitSandbox', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    getUserMock.mockReset();
    signOutMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('retires the sandbox and signs out anonymous trial sessions', async () => {
    rpcMock.mockResolvedValue({
      data: { success: true, sandbox_id: 'sb-anon', retired_at: '2026-11-25T12:00:00Z' },
      error: null,
    });
    getUserMock.mockResolvedValue({ data: { user: { id: 'u-anon', is_anonymous: true } }, error: null });
    signOutMock.mockResolvedValue({ error: null });

    const res = await exitSandbox('sb-anon');
    expect(res.ok).toBe(true);
    expect(res.value).toEqual({
      success: true,
      sandboxId: 'sb-anon',
      retiredAt: '2026-11-25T12:00:00Z',
      sessionEnded: true,
    });
    expect(rpcMock).toHaveBeenCalledWith('demo_exit', { p_sandbox_id: 'sb-anon' });
    expect(signOutMock).toHaveBeenCalledTimes(1);
  });

  it('retires the sandbox but preserves registered full-user sessions', async () => {
    rpcMock.mockResolvedValue({
      data: { success: true, sandbox_id: 'sb-full', retired_at: '2026-11-25T12:00:00Z' },
      error: null,
    });
    getUserMock.mockResolvedValue({ data: { user: { id: 'u-full', is_anonymous: false } }, error: null });

    const res = await exitSandbox('sb-full');
    expect(res.ok).toBe(true);
    expect(res.value?.sessionEnded).toBe(false);
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it('does not sign out if demo_exit RPC fails', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'TT_DEMO_NOT_OWNER' },
    });

    const res = await exitSandbox('sb-bad');
    expect(res.ok).toBe(false);
    expect(getUserMock).not.toHaveBeenCalled();
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it('reports sessionEnded: false if signOut returns an error', async () => {
    rpcMock.mockResolvedValue({
      data: { success: true, sandbox_id: 'sb-anon-err', retired_at: '2026-11-25T12:00:00Z' },
      error: null,
    });
    getUserMock.mockResolvedValue({ data: { user: { id: 'u-anon', is_anonymous: true } }, error: null });
    signOutMock.mockResolvedValue({ error: { message: 'network error' } });

    const res = await exitSandbox('sb-anon-err');
    expect(res.ok).toBe(true);
    expect(res.value?.sessionEnded).toBe(false);
  });
});
