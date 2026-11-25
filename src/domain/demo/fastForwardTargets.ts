// src/domain/demo/fastForwardTargets.ts
// Pure derivation of the preset Demo_Clock fast-forward targets from the data get_demo_session returns (KH-17).
// No hard-coded dates. The database still enforces the bound (app.sandbox_ff_limit) and "later than the current clock".
// Requirements: 20.12, 20.13, 20.14

import type { DemoCapsuleState, DemoEventState } from './types';

const HOUR_MS = 60 * 60 * 1000;

export interface FastForwardTargets {
  /** A moment inside the first event window: starts_at plus an offset of at most 1 h, always in [starts_at, ends_at). Null without events. */
  eventDuring: string | null;
  /** One hour after the first event ends. Null without events. */
  eventAfter: string | null;
  /** The earliest opens_at of a capsule that is still SEALED. Null when no sealed capsule has an opening time. */
  opening: string | null;
}

/** First event by starts_at (ties by id) that has valid dates. */
function firstEvent(events: readonly DemoEventState[]): DemoEventState | null {
  const valid = events.filter((e) => Number.isFinite(Date.parse(e.startsAt)) && Number.isFinite(Date.parse(e.endsAt)) && Date.parse(e.endsAt) > Date.parse(e.startsAt));
  valid.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id));
  return valid[0] ?? null;
}

export function deriveFastForwardTargets(
  capsules: readonly Pick<DemoCapsuleState, 'status' | 'opensAt'>[],
  events: readonly DemoEventState[],
): FastForwardTargets {
  const event = firstEvent(events);
  let eventDuring: string | null = null;
  let eventAfter: string | null = null;
  if (event) {
    const start = Date.parse(event.startsAt);
    const end = Date.parse(event.endsAt);
    // At most one hour in, and at most half of the window, so the target stays strictly before ends_at.
    const offset = Math.min(HOUR_MS, Math.floor((end - start) / 2));
    eventDuring = new Date(start + offset).toISOString();
    eventAfter = new Date(end + HOUR_MS).toISOString();
  }

  let openingMs: number | null = null;
  for (const c of capsules) {
    if (c.status !== 'SEALED' || !c.opensAt) continue;
    const t = Date.parse(c.opensAt);
    if (Number.isFinite(t) && (openingMs === null || t < openingMs)) openingMs = t;
  }

  return { eventDuring, eventAfter, opening: openingMs === null ? null : new Date(openingMs).toISOString() };
}
