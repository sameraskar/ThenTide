// src/features/demo/DemoSessionDashboard.test.tsx
// KH-17: the dashboard renders what public.get_demo_session returns (through demoApi.getSandboxDetails) and calls the simulate RPC wrappers
// with the REAL invitation, request and persona ids. Errors are shown in a role="alert" region and the data is reloaded after every action.
// demoApi is replaced at the module boundary because the real one calls Supabase.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ getSandboxDetails: vi.fn(), simulateMemberAccept: vi.fn(), simulateMemberVote: vi.fn() }));
vi.mock('./demoApi', () => api);

import { DemoSessionDashboard } from './DemoSessionDashboard';

const SANDBOX = '11111111-1111-4111-8111-111111111111';
const CAPSULE_FILLING = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CAPSULE_SEALED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const INVITATION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const INVITEE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const REQUEST = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PERSONA_A = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const PERSONA_B = '99999999-9999-4999-8999-999999999999';

function details(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    value: {
      sandbox: { id: SANDBOX, clockAt: '2026-06-01T12:00:00Z', createdAt: '2026-06-01T12:00:00Z', expiresAt: '2026-06-02T12:00:00Z' },
      capsules: [
        { id: CAPSULE_FILLING, sandboxId: SANDBOX, demoScope: 'sandbox', status: 'FILLING', sealingDeadline: '2026-06-08T12:00:00Z', opensAt: '2026-06-20T12:00:00Z', kind: 'group', title: 'Alpha Huddle' },
        { id: CAPSULE_SEALED, sandboxId: SANDBOX, demoScope: 'sandbox', status: 'SEALED', sealingDeadline: null, opensAt: '2026-06-30T12:00:00Z', kind: 'group', title: 'Beta Vision' },
      ],
      events: [
        { id: 'ev-1', slug: 'spring-fair', sandboxId: SANDBOX, demoScope: 'sandbox', startsAt: '2026-06-10T10:00:00Z', endsAt: '2026-06-12T10:00:00Z', phase: 'DURING', title: 'Spring Fair' },
      ],
      invitations: [{ id: INVITATION, capsuleId: CAPSULE_FILLING, inviteeId: INVITEE, inviteeName: 'Elena Persona', status: 'INVITED' }],
      earlyOpenRequests: [
        { id: REQUEST, capsuleId: CAPSULE_SEALED, proposedOpenAt: '2026-06-15T12:00:00Z', status: 'PENDING', pendingPersonaVoterIds: [PERSONA_A, PERSONA_B] },
      ],
      ...overrides,
    },
  };
}

beforeEach(() => {
  window.localStorage.clear();
  api.getSandboxDetails.mockResolvedValue(details());
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DemoSessionDashboard (KH-17)', () => {
  it('renders capsules, events and phase from the RPC data, not from hard-coded template values', async () => {
    render(<DemoSessionDashboard sandboxId={SANDBOX} />);

    expect(await screen.findByRole('heading', { name: 'Alpha Huddle' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Beta Vision' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Spring Fair' })).toBeTruthy();
    expect(screen.getByText('Phase: DURING')).toBeTruthy();
    expect(screen.getByText('✓ Closed: contributions sealed')).toBeTruthy();
    expect(screen.queryByText(/predictions frozen/i)).toBeNull();
    expect(screen.queryByText(/Quarterly Strategy Huddle|Autonomous Systems/)).toBeNull();
    expect(api.getSandboxDetails).toHaveBeenCalledWith(SANDBOX);

    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(links).toContain(`/demo/session/${SANDBOX}/capsules/${CAPSULE_FILLING}`);
    expect(links).toContain(`/demo/session/${SANDBOX}/capsules/${CAPSULE_SEALED}`);
    expect(links).toContain(`/demo/session/${SANDBOX}/events/spring-fair`);
  });

  it('labels BEFORE phase event rooms as accepting Early Reflections', async () => {
    api.getSandboxDetails.mockResolvedValue(
      details({
        events: [
          { id: 'ev-2', slug: 'autumn-fair', sandboxId: SANDBOX, demoScope: 'sandbox', startsAt: '2026-06-10T10:00:00Z', endsAt: '2026-06-12T10:00:00Z', phase: 'BEFORE', title: 'Autumn Fair' },
        ],
      }),
    );

    render(<DemoSessionDashboard sandboxId={SANDBOX} />);
    expect(await screen.findByText('● Active: accepting Early Reflections')).toBeTruthy();
  });

  it('displays a dismissible sandbox exploration guide and allows restoring it', async () => {
    render(<DemoSessionDashboard sandboxId={SANDBOX} />);

    expect(await screen.findByRole('heading', { name: /how to explore this sandbox/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /dismiss guide/i }));

    expect(screen.queryByRole('heading', { name: /how to explore this sandbox/i })).toBeNull();
    const restoreBtn = screen.getByRole('button', { name: /show exploration guide/i });
    fireEvent.click(restoreBtn);
    expect(screen.getByRole('heading', { name: /how to explore this sandbox/i })).toBeTruthy();
  });

  it('simulate accept calls the wrapper with the real invitation id and reloads the data', async () => {
    api.simulateMemberAccept.mockResolvedValue({ ok: true, value: { success: true } });
    render(<DemoSessionDashboard sandboxId={SANDBOX} />);

    const button = await screen.findByRole('button', { name: /simulate member accept for elena persona/i });
    const loadsBefore = api.getSandboxDetails.mock.calls.length;
    // After the action the invitation is no longer pending.
    api.getSandboxDetails.mockResolvedValue(details({ invitations: [] }));
    fireEvent.click(button);

    await waitFor(() => expect(api.simulateMemberAccept).toHaveBeenCalledWith(SANDBOX, INVITATION));
    await waitFor(() => expect(api.getSandboxDetails.mock.calls.length).toBeGreaterThan(loadsBefore));
    await waitFor(() => expect(screen.queryByRole('button', { name: /simulate member accept/i })).toBeNull());
  });

  it('simulate vote calls the wrapper with the real request id, a pending persona id and the decision', async () => {
    api.simulateMemberVote.mockResolvedValue({ ok: true, value: { success: true } });
    render(<DemoSessionDashboard sandboxId={SANDBOX} />);

    const accept = (await screen.findByRole('button', { name: /simulate persona vote accept/i })) as HTMLButtonElement;
    // The reload after the vote no longer lists the persona who voted; the next one is used for the reject vote.
    api.getSandboxDetails.mockResolvedValue(
      details({
        earlyOpenRequests: [
          { id: REQUEST, capsuleId: CAPSULE_SEALED, proposedOpenAt: '2026-06-15T12:00:00Z', status: 'PENDING', pendingPersonaVoterIds: [PERSONA_B] },
        ],
      }),
    );
    fireEvent.click(accept);
    await waitFor(() => expect(api.simulateMemberVote).toHaveBeenCalledWith(SANDBOX, REQUEST, PERSONA_A, 'accept'));

    const reject = (await screen.findByRole('button', { name: /simulate persona vote reject/i })) as HTMLButtonElement;
    await waitFor(() => expect(reject.disabled).toBe(false));
    fireEvent.click(reject);
    await waitFor(() => expect(api.simulateMemberVote).toHaveBeenCalledWith(SANDBOX, REQUEST, PERSONA_B, 'reject'));
  });

  it('shows an RPC error in an alert region instead of swallowing it', async () => {
    api.simulateMemberAccept.mockResolvedValue({ ok: false, error: { message: 'Invitation not found.' } });
    render(<DemoSessionDashboard sandboxId={SANDBOX} />);

    fireEvent.click(await screen.findByRole('button', { name: /simulate member accept for elena persona/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Invitation not found.');
  });

  it('shows a load error in an alert region', async () => {
    api.getSandboxDetails.mockResolvedValue({ ok: false, error: { message: 'Sandbox expired.' } });
    render(<DemoSessionDashboard sandboxId={SANDBOX} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Sandbox expired.');
  });

  it('reloads when the server clock signal changes (after a fast-forward and route refresh)', async () => {
    const { rerender } = render(<DemoSessionDashboard sandboxId={SANDBOX} clockAt="2026-06-01T12:00:00Z" />);
    await screen.findByRole('heading', { name: 'Alpha Huddle' });
    const before = api.getSandboxDetails.mock.calls.length;
    rerender(<DemoSessionDashboard sandboxId={SANDBOX} clockAt="2026-06-10T12:00:00Z" />);
    await waitFor(() => expect(api.getSandboxDetails.mock.calls.length).toBeGreaterThan(before));
  });
});
