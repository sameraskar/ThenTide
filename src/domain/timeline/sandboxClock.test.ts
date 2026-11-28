// Sandbox Timeline clock (owner decision 2026-11-26): items of a Demo_Sandbox are grouped into Past / Now / Future against that sandbox's Demo_Clock
// (sandboxClockAt), every other item against real time, with the Req 17.1 local-day boundaries.
import { describe, expect, it } from 'vitest';

import { groupTimeline, referenceTimeMs } from './group';
import type { TimelineItem } from './types';

const REAL_NOW = Date.parse('2026-11-26T12:00:00Z');
const CLOCK = '2026-06-01T12:00:00Z';

const item = (id: string, timestamp: string, sandboxClockAt?: string | null): TimelineItem => ({
  id,
  kind: 'capsule_sealed',
  timestamp,
  title: id,
  sandboxClockAt,
});

const ids = (xs: TimelineItem[]) => xs.map((x) => x.id);

describe('referenceTimeMs', () => {
  it('uses the Demo_Clock for sandbox items and real time otherwise', () => {
    expect(referenceTimeMs(item('s', CLOCK, CLOCK), REAL_NOW)).toBe(Date.parse(CLOCK));
    expect(referenceTimeMs(item('n', CLOCK, null), REAL_NOW)).toBe(REAL_NOW);
    expect(referenceTimeMs(item('u', CLOCK), REAL_NOW)).toBe(REAL_NOW);
    expect(referenceTimeMs(item('bad', CLOCK, 'not-a-date'), REAL_NOW)).toBe(REAL_NOW);
  });
});

describe('groupTimeline with sandbox items', () => {
  it('places sandbox items relative to the Demo_Clock', () => {
    const g = groupTimeline(
      [
        item('sb-future', '2026-06-18T12:00:00Z', CLOCK), // sealed, opens after the demo clock
        item('sb-today', '2026-06-01T18:00:00Z', CLOCK), // same local day as the demo clock
        item('sb-past', '2026-05-11T12:00:00Z', CLOCK),
      ],
      REAL_NOW,
      'UTC',
    );
    expect(ids(g.future)).toEqual(['sb-future']);
    expect(ids(g.now)).toEqual(['sb-today']);
    expect(ids(g.past)).toEqual(['sb-past']);
  });

  it('keeps real time for normal items in the same list', () => {
    const g = groupTimeline(
      [
        item('real-june', '2026-06-18T12:00:00Z', null), // before real now: Past
        item('sb-june', '2026-06-18T12:00:00Z', CLOCK), // after the demo clock: Future
        item('real-future', '2026-12-24T12:00:00Z', null),
        item('real-today', '2026-11-26T08:00:00Z', null),
      ],
      REAL_NOW,
      'UTC',
    );
    expect(ids(g.past)).toEqual(['real-june']);
    expect(ids(g.future)).toEqual(['sb-june', 'real-future']);
    expect(ids(g.now)).toEqual(['real-today']);
  });

  it('uses the local calendar day of the Demo_Clock in the viewer time zone', () => {
    // 2026-06-01T23:30Z is already 2 June in Tokyo; an item at 2026-06-02T03:00Z is "Now" there and "Future" in UTC.
    const clock = '2026-06-01T23:30:00Z';
    const it2 = item('sb-next', '2026-06-02T03:00:00Z', clock);
    expect(ids(groupTimeline([it2], REAL_NOW, 'Asia/Tokyo').now)).toEqual(['sb-next']);
    expect(ids(groupTimeline([it2], REAL_NOW, 'UTC').future)).toEqual(['sb-next']);
  });
});