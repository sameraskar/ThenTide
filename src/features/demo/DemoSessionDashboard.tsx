'use client';

// src/features/demo/DemoSessionDashboard.tsx
// Interactive Sandbox session dashboard: capsules, events, simulated persona actions. Every row comes from public.get_demo_session (KH-17):
// real capsule, invitation, early-open request and persona ids, effective capsule status and event phase on the sandbox clock.
// Requirements: 20.5, 20.11, 20.15, 20.17, 20.18, 20.19, 20.29

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Heading, Text } from '@/components/ui/Text';
import { formatLocal } from '@/domain/dates/formatting';
import { getSandboxDetails, simulateMemberAccept, simulateMemberVote, type SandboxDetails } from './demoApi';

export interface DemoSessionDashboardProps {
  sandboxId: string;
  /**
   * Server-known Demo_Clock. It is only a change signal: when the layout controls fast-forward and refresh the route, a new value makes the
   * dashboard reload from get_demo_session.
   */
  clockAt?: string;
}

function dateLabel(iso: string | null | undefined): string {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'N/A' : formatLocal(d);
}

export function DemoSessionDashboard({ sandboxId, clockAt }: DemoSessionDashboardProps) {
  const [details, setDetails] = useState<SandboxDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const fetchDetails = useCallback(async (): Promise<{ value: SandboxDetails } | { error: string }> => {
    try {
      const res = await getSandboxDetails(sandboxId);
      if (!res.ok || !res.value) return { error: res.error?.message || 'The sandbox could not be loaded.' };
      return { value: res.value };
    } catch {
      return { error: 'The sandbox could not be loaded.' };
    }
  }, [sandboxId]);

  const apply = useCallback((result: { value: SandboxDetails } | { error: string }) => {
    if ('error' in result) {
      setLoadError(result.error);
      return;
    }
    setLoadError(null);
    setDetails(result.value);
  }, []);

  // Initial load, and a reload when the sandbox id or the server clock signal changes (state is set after the await, never synchronously).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await fetchDetails();
      if (!cancelled) apply(result);
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchDetails, apply, clockAt]);

  const load = useCallback(async () => apply(await fetchDetails()), [fetchDetails, apply]);

  async function runAction(key: string, successNotice: string, action: () => Promise<{ ok: boolean; error?: { message?: string } }>) {
    setBusyKey(key);
    setActionError(null);
    setNotice(null);
    try {
      const res = await action();
      if (!res.ok) {
        setActionError(res.error?.message || 'The simulated action failed.');
      } else {
        setNotice(successNotice);
      }
    } catch {
      setActionError('The simulated action failed unexpectedly.');
    } finally {
      // Refresh after every action, successful or not: the database is the source of truth for what is still pending.
      await load();
      setBusyKey(null);
    }
  }

  const capsules = details?.capsules ?? [];
  const events = details?.events ?? [];
  const invitations = details?.invitations ?? [];
  const requests = details?.earlyOpenRequests ?? [];

  return (
    <div className="flex flex-col gap-8 max-w-5xl mx-auto w-full px-4 py-8">
      {/* Header Overview */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="accent">Simulation Active</Badge>
          <span className="text-xs text-text-muted font-mono">ID: {sandboxId}</span>
        </div>
        <Heading as="h1" className="text-3xl font-bold tracking-tight">
          Demo Sandbox Workspace
        </Heading>
        <Text tone="muted" className="text-sm max-w-2xl">
          Interact with time-bound capsules and events using your sandbox clock. Fast-forward using the header controls to simulate elapsed time and trigger openings.
        </Text>
      </div>

      {loadError && (
        <div role="alert" className="p-3 bg-surface-alt border border-danger rounded-control text-text text-xs">
          {loadError}
        </div>
      )}

      {actionError && (
        <div role="alert" className="p-3 bg-surface-alt border border-danger rounded-control text-text text-xs">
          {actionError}
        </div>
      )}

      <div role="status" aria-live="polite" className={notice ? 'p-3 bg-surface-alt border border-border rounded-control text-text text-xs' : 'sr-only'}>
        {notice ?? ''}
      </div>

      {!details && !loadError && (
        <Text tone="muted" className="text-sm" role="status">
          Loading sandbox…
        </Text>
      )}

      {details && (
        <>
          {/* Sandbox capsules */}
          <section aria-labelledby="sandbox-capsules-heading" className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <Heading as="h2" id="sandbox-capsules-heading" className="text-xl font-semibold">
                Sandbox Capsules
              </Heading>
              <span className="text-xs text-text-muted">Cloned from template</span>
            </div>

            {capsules.length === 0 ? (
              <Text tone="muted" className="text-sm">
                This sandbox has no capsules.
              </Text>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {capsules.map((capsule) => {
                  const opened = capsule.status === 'OPENED';
                  const dateText =
                    capsule.status === 'FILLING'
                      ? `Deadline: ${dateLabel(capsule.sealingDeadline)}`
                      : `Opens: ${dateLabel(capsule.opensAt)}`;
                  const capsuleInvitations = invitations.filter((i) => i.capsuleId === capsule.id);
                  const capsuleRequests = requests.filter((r) => r.capsuleId === capsule.id);

                  return (
                    <Card
                      key={capsule.id}
                      className={`p-5 flex flex-col justify-between gap-4 bg-surface ${
                        opened ? 'border-accent-text ring-1 ring-accent-text' : 'border-border'
                      }`}
                    >
                      <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={opened ? 'now' : 'neutral'}>{capsule.status}</Badge>
                          <span className="text-xs font-mono text-text-muted">{dateText}</span>
                        </div>

                        <Heading as="h3" className="text-base font-semibold">
                          {capsule.title}
                        </Heading>
                        <Text tone="muted" className="text-xs">
                          {capsule.kind === 'group' ? 'Group capsule' : 'Personal capsule'}
                          {capsule.status === 'FILLING' && ' gathering contributions before the sealing deadline.'}
                          {capsule.status === 'SEALED' && ' sealed until its opening timestamp. Advance the sandbox clock to open it.'}
                          {opened && ' opened: the Then-vs-Now presentation is available.'}
                          {capsule.status === 'CANCELLED' && ' cancelled.'}
                        </Text>

                        {capsuleInvitations.map((inv) => {
                          const name = inv.inviteeName ?? 'a demo persona';
                          const key = `accept:${inv.id}`;
                          return (
                            <div key={inv.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                              <div className="flex justify-between items-center gap-2">
                                <span>Invited persona: {name}</span>
                                <Badge tone="neutral">Pending</Badge>
                              </div>
                              <Button
                                variant="secondary"
                                onClick={() =>
                                  runAction(key, `Invitation accepted for ${name} (simulated).`, () => simulateMemberAccept(sandboxId, inv.id))
                                }
                                disabled={busyKey !== null}
                                aria-label={`Simulate member accept for ${name}`}
                                className="w-full text-xs mt-1"
                              >
                                Simulate member accept ({name})
                              </Button>
                            </div>
                          );
                        })}

                        {capsuleRequests.map((req) => {
                          const personaId = req.pendingPersonaVoterIds[0];
                          return (
                            <div key={req.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                              <div className="flex justify-between items-center gap-2">
                                <span>Early-open proposal for {dateLabel(req.proposedOpenAt)}</span>
                                <Badge tone="neutral">{personaId ? 'Vote needed' : 'Awaiting members'}</Badge>
                              </div>
                              {personaId ? (
                                <div className="flex gap-2 mt-1">
                                  <Button
                                    variant="primary"
                                    onClick={() =>
                                      runAction(`vote:${req.id}:accept`, 'Persona vote recorded (simulated accept).', () =>
                                        simulateMemberVote(sandboxId, req.id, personaId, 'accept'),
                                      )
                                    }
                                    disabled={busyKey !== null}
                                    aria-label={`Simulate persona vote accept for the early-open proposal of ${capsule.title}`}
                                    className="flex-1 text-xs"
                                  >
                                    Simulate vote (accept)
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    onClick={() =>
                                      runAction(`vote:${req.id}:reject`, 'Persona vote recorded (simulated reject).', () =>
                                        simulateMemberVote(sandboxId, req.id, personaId, 'reject'),
                                      )
                                    }
                                    disabled={busyKey !== null}
                                    aria-label={`Simulate persona vote reject for the early-open proposal of ${capsule.title}`}
                                    className="flex-1 text-xs"
                                  >
                                    Simulate vote (reject)
                                  </Button>
                                </div>
                              ) : (
                                <p className="text-[11px] text-text-muted">All persona members have voted.</p>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="pt-2 border-t border-border flex justify-between items-center">
                        <span className="text-[11px] text-text-muted">Uploads are unavailable in the demo</span>
                        <Link
                          href={`/demo/session/${sandboxId}/capsules/${capsule.id}`}
                          className="inline-flex min-h-target items-center text-xs text-accent-text font-medium hover:underline"
                        >
                          Inspect capsule →
                        </Link>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          {/* Sandbox events */}
          <section aria-labelledby="sandbox-events-heading" className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <Heading as="h2" id="sandbox-events-heading" className="text-xl font-semibold">
                Sandbox Event Room
              </Heading>
              <span className="text-xs text-text-muted">Advances with Demo Clock</span>
            </div>

            {events.length === 0 ? (
              <Text tone="muted" className="text-sm">
                This sandbox has no events.
              </Text>
            ) : (
              events.map((event) => (
                <Card key={event.id} className="p-5 flex flex-col gap-4 border-border bg-surface">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <Badge tone="neutral">Phase: {event.phase}</Badge>
                        <span className="text-xs text-text-muted">
                          Event: {dateLabel(event.startsAt)} - {dateLabel(event.endsAt)}
                        </span>
                      </div>
                      <Heading as="h3" className="text-lg font-semibold">
                        {event.title}
                      </Heading>
                    </div>

                    <Link
                      href={`/demo/session/${sandboxId}/events/${event.slug}`}
                      className="inline-flex min-h-target items-center text-xs text-accent-text font-medium hover:underline self-start sm:self-auto"
                    >
                      Open Event Room →
                    </Link>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className={`p-3 rounded-control border ${event.phase === 'BEFORE' ? 'border-accent-text bg-surface-alt' : 'bg-surface-alt border-transparent'}`}>
                      <span className="font-semibold block mb-1">1. Before Phase</span>
                      <p className="text-text-muted text-[11px]">
                        {event.phase === 'BEFORE' ? '● Active: accepting Predictions' : '✓ Closed: predictions frozen'}
                      </p>
                    </div>
                    <div className={`p-3 rounded-control border ${event.phase === 'DURING' ? 'border-accent-text bg-surface-alt' : 'bg-surface-alt border-transparent'}`}>
                      <span className="font-semibold block mb-1">2. During Phase</span>
                      <p className="text-text-muted text-[11px]">
                        {event.phase === 'BEFORE' ? 'Pending event start' : event.phase === 'DURING' ? '● Active: Live Experiences' : '✓ Completed'}
                      </p>
                    </div>
                    <div className={`p-3 rounded-control border ${event.phase === 'AFTER' ? 'border-accent-text bg-surface-alt' : 'bg-surface-alt border-transparent'}`}>
                      <span className="font-semibold block mb-1">3. After Phase</span>
                      <p className="text-text-muted text-[11px]">
                        {event.phase === 'AFTER' ? '● Active: Post-event Reflections' : 'Unlocked after event ends'}
                      </p>
                    </div>
                  </div>
                </Card>
              ))
            )}
          </section>
        </>
      )}
    </div>
  );
}
