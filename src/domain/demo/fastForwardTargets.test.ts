// src/domain/demo/fastForwardTargets.test.ts
// KH-17: preset fast-forward targets are derived from the sandbox data (events and sealed capsules), never hard-coded.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { deriveFastForwardTargets } from './fastForwardTargets';
import type { DemoEventState } from './types';

const ev = (id: string, startsAt: string, endsAt: string): DemoEventState => ({
  id, slug: id, sandboxId: 's', demoScope: 'sandbox', startsAt, endsAt, phase: 'BEFORE',
});

describe('deriveFastForwardTargets', () => {
  it('derives during, after and opening from the data', () => {
    const t = deriveFastForwardTargets(
      [
        { status: 'SEALED', opensAt: '2026-07-01T00:00:00Z' },
        { status: 'SEALED', opensAt: '2026-06-20T00:00:00Z' },
        { status: 'FILLING', opensAt: '2026-06-01T00:00:00Z' },
        { status: 'OPENED', opensAt: '2026-05-01T00:00:00Z' },
      ],
      [ev('b', '2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'), ev('a', '2026-06-10T10:00:00Z', '2026-06-12T10:00:00Z')],
    );
    expect(t).toEqual({
      eventDuring: '2026-06-10T11:00:00.000Z',
      eventAfter: '2026-06-12T11:00:00.000Z',
      opening: '2026-06-20T00:00:00.000Z',
    });
  });

  it('returns null targets without events or sealed capsules', () => {
    expect(deriveFastForwardTargets([{ status: 'FILLING', opensAt: '2026-06-01T00:00:00Z' }], [])).toEqual({
      eventDuring: null, eventAfter: null, opening: null,
    });
  });

  it('property: the during target lies in [starts_at, ends_at) and the after target is ends_at + 1 h', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) }),
        fc.integer({ min: 2, max: 10 * 24 * 3600 * 1000 }),
        (start, len) => {
          const t = deriveFastForwardTargets([], [ev('x', new Date(start).toISOString(), new Date(start + len).toISOString())]);
          const during = Date.parse(t.eventDuring as string);
          expect(during).toBeGreaterThanOrEqual(start);
          expect(during).toBeLessThan(start + len);
          expect(Date.parse(t.eventAfter as string)).toBe(start + len + 3600 * 1000);
        },
      ),
    );
  });
});
