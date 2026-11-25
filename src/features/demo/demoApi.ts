// src/features/demo/demoApi.ts
// Client API operations for Showcase_Demo and Demo_Sandbox (Task 29.5)
// Requirements: 20.1-20.34

import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';
import { signInAnonymouslyWithCaptcha } from '@/features/auth/authApi';
import type { DemoCapsuleState, DemoEventState, DemoSandboxRecord } from '@/domain/demo/types';

export interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: AppError;
}

/** Sandbox record as the owner may read it: no owner id (get_demo_session never returns one). */
export type DemoSessionSandbox = Omit<DemoSandboxRecord, 'ownerId' | 'retiredAt'>;

function phaseAt(startsAt: string, endsAt: string, nowMs: number): DemoEventState['phase'] {
  if (nowMs < new Date(startsAt).getTime()) return 'BEFORE';
  if (nowMs <= new Date(endsAt).getTime()) return 'DURING';
  return 'AFTER';
}

export interface StartDemoResult {
  sandboxId: string;
  clockAt: string;
  expiresAt: string;
}

/**
 * Starts a new interactive demo sandbox or returns the caller's existing active sandbox.
 * Enforces Turnstile CAPTCHA and native Supabase Auth anonymous sign-in if unauthenticated (Req 2.21, 20.7, 20.22, 20.23).
 */
export async function startDemoSession(captchaToken?: string): Promise<ApiResult<StartDemoResult>> {
  try {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session) {
      if (!captchaToken) {
        return {
          ok: false,
          error: toAppError(new Error('AUTH_CAPTCHA_FAILED')),
        };
      }
      const authRes = await signInAnonymouslyWithCaptcha(captchaToken);
      if (!authRes.ok) {
        return { ok: false, error: authRes.error };
      }
    }

    const { data, error } = await supabase.rpc('demo_start');
    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as { sandbox_id: string; clock_at: string; expires_at: string };
    return {
      ok: true,
      value: {
        sandboxId: res.sandbox_id,
        clockAt: res.clock_at,
        expiresAt: res.expires_at,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Fast-forwards the Demo_Clock for the caller's own Demo_Sandbox (Req 20.12, 20.13).
 */
export async function fastForwardSandbox(
  sandboxId: string,
  targetTime: string
): Promise<ApiResult<{ clockAt: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('demo_fast_forward', {
      p_sandbox_id: sandboxId,
      p_target: targetTime,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as { clock_at: string };
    return {
      ok: true,
      value: {
        clockAt: res.clock_at,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export interface ResetSandboxResult {
  success: boolean;
  /** The NEW sandbox. The reset retires the old one, so the caller must switch to this id. */
  sandboxId: string;
  previousSandboxId: string;
  clockAt: string;
  expiresAt: string;
}

/**
 * Resets the caller's own Demo_Sandbox to the template initial state (Req 20.16).
 * The database retires the old sandbox and returns a NEW sandbox id (KH-3); the old id is refused afterwards.
 */
export async function resetSandbox(sandboxId: string): Promise<ApiResult<ResetSandboxResult>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('demo_reset', {
      p_sandbox_id: sandboxId,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as {
      success?: boolean;
      sandbox_id?: string;
      previous_sandbox_id?: string;
      clock_at?: string;
      expires_at?: string;
    } | null;
    if (!res || !res.sandbox_id) {
      return { ok: false, error: toAppError(new Error('Reset returned no sandbox id.')) };
    }

    return {
      ok: true,
      value: {
        success: res.success === true,
        sandboxId: res.sandbox_id,
        previousSandboxId: res.previous_sandbox_id ?? sandboxId,
        clockAt: res.clock_at ?? '',
        expiresAt: res.expires_at ?? '',
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export interface ExitSandboxResult {
  success: boolean;
  sandboxId: string;
  retiredAt: string;
  /** True when an anonymous Auth session was signed out; false when a registered full user's session was preserved. */
  sessionEnded: boolean;
}

/**
 * Retires the caller's active Demo_Sandbox via public.demo_exit (never deletes records directly).
 * If the caller holds an anonymous Supabase Auth session, ends it via signOut();
 * registered full-user accounts keep their signed-in session intact.
 */
export async function exitSandbox(sandboxId: string): Promise<ApiResult<ExitSandboxResult>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('demo_exit', {
      p_sandbox_id: sandboxId,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as {
      success?: boolean;
      sandbox_id?: string;
      retired_at?: string;
    } | null;

    let sessionEnded = false;
    const { data: userData } = await supabase.auth.getUser();
    if (userData?.user?.is_anonymous === true) {
      const { error: signOutError } = await supabase.auth.signOut();
      sessionEnded = !signOutError;
    }

    return {
      ok: true,
      value: {
        success: res?.success === true,
        sandboxId: res?.sandbox_id ?? sandboxId,
        retiredAt: res?.retired_at ?? '',
        sessionEnded,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Simulates invitation acceptance for a Demo_Persona (Req 20.17, 20.18, 20.19).
 */
export async function simulateMemberAccept(
  sandboxId: string,
  invitationId: string
): Promise<ApiResult<{ success: boolean }>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('demo_simulate_accept', {
      p_sandbox_id: sandboxId,
      p_invitation_id: invitationId,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return { ok: true, value: { success: true } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Simulates early-open vote for a Demo_Persona (Req 20.17, 20.18, 20.19).
 */
export async function simulateMemberVote(
  sandboxId: string,
  requestId: string,
  personaId: string,
  decision: 'accept' | 'reject'
): Promise<ApiResult<{ success: boolean }>> {
  try {
    const supabase = createClient();
    const { error } = await supabase.rpc('demo_simulate_vote', {
      p_sandbox_id: sandboxId,
      p_request_id: requestId,
      p_persona_id: personaId,
      p_decision: decision,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return { ok: true, value: { success: true } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Retrieves showcase capsules (Req 20.1, 20.2, 20.3).
 */
export async function getShowcaseCapsules(): Promise<ApiResult<DemoCapsuleState[]>> {
  try {
    const supabase = createClient();
    // Only granted columns (0005): sandbox_id and an effective-opens column are not readable. Showcase rows are fixed
    // (app.capsule_state returns the persisted values), so the persisted opens_at is the effective one and sandbox_id is null.
    const { data, error } = await supabase
      .from('capsules')
      .select('id, demo_scope, status, sealing_deadline, opens_at, snapshot_label')
      .eq('demo_scope', 'showcase')
      .order('created_at', { ascending: true });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const items: DemoCapsuleState[] = (data || []).map((row) => ({
      id: row.id,
      sandboxId: null,
      demoScope: row.demo_scope,
      status: row.status,
      sealingDeadline: row.sealing_deadline,
      opensAt: row.opens_at,
      effectiveOpensAt: row.opens_at,
      snapshotLabel: row.snapshot_label,
    }));

    return { ok: true, value: items };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Retrieves showcase events (Req 20.1, 20.2).
 */
export async function getShowcaseEvents(): Promise<ApiResult<DemoEventState[]>> {
  try {
    const supabase = createClient();
    // events has no "phase" column: a showcase event carries a fixed snapshot_phase (app.event_phase, Req 9.23).
    const { data, error } = await supabase
      .from('events')
      .select('id, slug, demo_scope, starts_at, ends_at, snapshot_phase, snapshot_label')
      .eq('demo_scope', 'showcase');

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const items: DemoEventState[] = (data || []).map((row) => ({
      id: row.id,
      slug: row.slug,
      sandboxId: null,
      demoScope: row.demo_scope,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      phase: row.snapshot_phase ?? phaseAt(row.starts_at, row.ends_at, Date.now()),
      snapshotLabel: row.snapshot_label,
    }));

    return { ok: true, value: items };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export type DemoSessionCapsule = DemoCapsuleState & { kind: string; title: string };
export type DemoSessionEvent = DemoEventState & { title: string };

/** A pending invitation of a Demo_Persona (the id demo_simulate_accept needs). */
export interface DemoSessionInvitation {
  id: string;
  capsuleId: string;
  inviteeId: string;
  inviteeName: string | null;
  status: string;
}

/** A PENDING early-open request with the persona members who have not voted yet (the ids demo_simulate_vote needs). */
export interface DemoSessionEarlyOpenRequest {
  id: string;
  capsuleId: string;
  proposedOpenAt: string;
  status: string;
  pendingPersonaVoterIds: string[];
}

export interface SandboxDetails {
  sandbox: DemoSessionSandbox;
  capsules: DemoSessionCapsule[];
  events: DemoSessionEvent[];
  invitations: DemoSessionInvitation[];
  earlyOpenRequests: DemoSessionEarlyOpenRequest[];
}

/**
 * Retrieves sandbox record and state (Req 20.7, 20.11).
 */
export async function getSandboxDetails(sandboxId: string): Promise<ApiResult<SandboxDetails>> {
  try {
    const supabase = createClient();
    // One owner-gated read RPC (KH-6): capsules and events carry no client-readable sandbox_id, so the database filters them.
    const { data, error } = await supabase.rpc('get_demo_session', { p_sandbox_id: sandboxId });
    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as {
      sandbox?: { id: string; clock_at: string; created_at: string; expires_at: string };
      capsules?: Array<{
        id: string;
        kind: string;
        title: string;
        status: DemoCapsuleState['status'];
        sealing_deadline: string | null;
        opens_at: string | null;
      }>;
      events?: Array<{
        id: string;
        slug: string;
        title: string;
        starts_at: string;
        ends_at: string;
        phase: DemoEventState['phase'];
      }>;
      invitations?: Array<{
        id: string;
        capsule_id: string;
        invitee_id: string;
        invitee_name?: string | null;
        status: string;
      }>;
      early_open_requests?: Array<{
        id: string;
        capsule_id: string;
        proposed_open_at: string;
        status: string;
        pending_persona_voter_ids?: string[] | null;
      }>;
    } | null;
    if (!res || !res.sandbox) {
      return { ok: false, error: toAppError(new Error('Sandbox not found')) };
    }

    return {
      ok: true,
      value: {
        sandbox: {
          id: res.sandbox.id,
          clockAt: res.sandbox.clock_at,
          createdAt: res.sandbox.created_at,
          expiresAt: res.sandbox.expires_at,
        },
        capsules: (res.capsules ?? []).map((row) => ({
          id: row.id,
          sandboxId,
          demoScope: 'sandbox' as const,
          status: row.status,
          sealingDeadline: row.sealing_deadline,
          opensAt: row.opens_at,
          effectiveOpensAt: row.opens_at,
          snapshotLabel: null,
          kind: row.kind,
          title: row.title,
        })),
        events: (res.events ?? []).map((row) => ({
          id: row.id,
          slug: row.slug,
          sandboxId,
          demoScope: 'sandbox' as const,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          phase: row.phase,
          snapshotLabel: null,
          title: row.title,
        })),
        invitations: (res.invitations ?? []).map((row) => ({
          id: row.id,
          capsuleId: row.capsule_id,
          inviteeId: row.invitee_id,
          inviteeName: row.invitee_name ?? null,
          status: row.status,
        })),
        earlyOpenRequests: (res.early_open_requests ?? []).map((row) => ({
          id: row.id,
          capsuleId: row.capsule_id,
          proposedOpenAt: row.proposed_open_at,
          status: row.status,
          pendingPersonaVoterIds: row.pending_persona_voter_ids ?? [],
        })),
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
