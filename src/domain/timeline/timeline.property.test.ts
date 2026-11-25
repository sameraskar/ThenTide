// Pure TypeScript property & unit tests for timeline domain (Tasks 9.11 & 9.12).
// Validates Properties 28, 29, 30, and 31; Requirements 17.1, 17.4, 17.7, 17.8, 17.11.
// Framework independent: no React, Next.js, DOM, or Supabase imports.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { encodeCursor, decodeCursor } from './cursor';
import { filterTimeline, groupTimeline } from './group';
import { branchEntries, type BranchableNode } from './branch';
import { getTimelineImageAlt } from './altText';
import type {
  BranchContinuation,
  TimelineFilter,
  TimelineItem,
  TimelineItemKind,
} from './types';

const PARAMS = { numRuns: 200, seed: 20261119 } as const;

const TIMELINE_FILTERS: TimelineFilter[] = ['All', 'Mine', 'Groups', 'Events'];
const TIMELINE_ITEM_KINDS: TimelineItemKind[] = [
  'capsule_created',
  'capsule_sealed',
  'capsule_opened',
  'contribution',
  'reflection',
  'event_record',
  'event_created',
];

const timelineItemArb: fc.Arbitrary<TimelineItem> = fc.record({
  id: fc.uuid(),
  kind: fc.constantFrom<TimelineItemKind>(...TIMELINE_ITEM_KINDS),
  timestamp: fc
    .integer({
      min: Date.UTC(2020, 0, 1),
      max: Date.UTC(2030, 11, 31),
    })
    .map((ms) => new Date(ms).toISOString()),
  title: fc.string({ minLength: 1, maxLength: 50 }),
  summary: fc.option(fc.string({ maxLength: 100 }), { nil: undefined }),
  capsuleId: fc.option(fc.uuid(), { nil: undefined }),
  capsuleKind: fc.option(fc.constantFrom<'personal' | 'group' | 'annual'>('personal', 'group', 'annual'), {
    nil: undefined,
  }),
  authorId: fc.option(fc.uuid(), { nil: undefined }),
  authorHandle: fc.option(fc.stringMatching(/^[a-z0-9_]{3,15}$/), { nil: undefined }),
  authorDisplayName: fc.option(fc.string({ maxLength: 30 }), { nil: undefined }),
  isOwn: fc.option(fc.boolean(), { nil: undefined }),
  eventId: fc.option(fc.uuid(), { nil: undefined }),
  eventTitle: fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
  mediaUrl: fc.option(fc.webUrl(), { nil: undefined }),
  mediaDescription: fc.option(fc.string({ maxLength: 80 }), { nil: undefined }),
});

describe('Task 9.11 & 9.12: Timeline Domain Property Tests', () => {
  describe('Property 28: Keyset pagination is complete and duplicate-free (Req 17.8)', () => {
    it('round trips valid cursors through encode and decode', () => {
      fc.assert(
        fc.property(
          fc.date().map((d) => d.toISOString()),
          fc.uuid(),
          (timestamp, id) => {
            const cursor = encodeCursor(timestamp, id);
            expect(typeof cursor).toBe('string');
            expect(cursor.length).toBeGreaterThan(0);

            const decoded = decodeCursor(cursor);
            expect(decoded).not.toBeNull();
            expect(decoded).toEqual({ timestamp, id });
          }
        ),
        PARAMS
      );
    });

    it('returns null for corrupt, malformed, or non-base64 cursors', () => {
      const invalidCursors = [
        '',
        'not_base64_!@#$',
        Buffer.from('not json').toString('base64'),
        Buffer.from(JSON.stringify({ t: 123 })).toString('base64'), // t is not string
        Buffer.from(JSON.stringify({ id: 'abc' })).toString('base64'), // missing t
        Buffer.from(JSON.stringify({ t: '2026-01-01T00:00:00Z', id: 456 })).toString('base64'), // id not string
        '===badpadding===',
      ];

      for (const cur of invalidCursors) {
        expect(decodeCursor(cur)).toBeNull();
      }
    });

    it('paginates an ordered list completely and duplicate-free across pages (limit 20) with timestamp ties', () => {
      // Arbitrary with intentional timestamp collisions to verify keyset tie-breaking
      const tieTimestampArb = fc.constantFrom(
        '2026-01-01T00:00:00.000Z',
        '2026-01-01T12:00:00.000Z',
        '2026-01-02T00:00:00.000Z'
      );

      const itemsWithTiesArb = fc.array(
        fc.tuple(timelineItemArb, tieTimestampArb).map(([item, ts]) => ({
          ...item,
          timestamp: ts,
        })),
        { minLength: 0, maxLength: 60 }
      );

      fc.assert(
        fc.property(itemsWithTiesArb, (rawItems) => {
          // De-duplicate any random duplicate UUIDs in generation
          const uniqueItemsMap = new Map<string, TimelineItem>();
          for (const item of rawItems) {
            uniqueItemsMap.set(item.id, item as TimelineItem);
          }
          const uniqueItems = Array.from(uniqueItemsMap.values());

          // Sort items descending by timestamp, then descending by id (canonical timeline keyset order)
          const sortedItems = [...uniqueItems].sort((a, b) => {
            const timeDiff = new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
            if (timeDiff !== 0) return timeDiff;
            return b.id.localeCompare(a.id);
          });

          // Simulate keyset pagination loop using canonical tuple predicate:
          // WHERE (timestamp < cursor.t) OR (timestamp = cursor.t AND id < cursor.id)
          const PAGE_SIZE = 20;
          const collectedItems: TimelineItem[] = [];
          let currentCursor: string | null = null;
          let pageCount = 0;
          const maxPages = Math.ceil(sortedItems.length / PAGE_SIZE) + 2;

          while (pageCount < maxPages) {
            pageCount++;

            let eligibleItems: TimelineItem[];
            if (!currentCursor) {
              eligibleItems = sortedItems;
            } else {
              const decoded = decodeCursor(currentCursor);
              expect(decoded).not.toBeNull();
              const cursorMs = new Date(decoded!.timestamp).getTime();

              eligibleItems = sortedItems.filter((item) => {
                const itemMs = new Date(item.timestamp).getTime();
                if (itemMs < cursorMs) return true;
                if (itemMs === cursorMs) return item.id.localeCompare(decoded!.id) < 0;
                return false;
              });
            }

            const pageItems = eligibleItems.slice(0, PAGE_SIZE);
            expect(pageItems.length).toBeLessThanOrEqual(PAGE_SIZE);

            for (const item of pageItems) {
              collectedItems.push(item);
            }

            if (pageItems.length === PAGE_SIZE) {
              const lastItem = pageItems[pageItems.length - 1];
              if (lastItem === undefined) {
                // Explicit guard: empty or missing item stops pagination without attempting cursor encoding
                break;
              }
              currentCursor = encodeCursor(lastItem.timestamp, lastItem.id);
            } else {
              // Final page reports no further items exist
              break;
            }
          }

          // Invariants (Req 17.8, Property 28):
          // 1. Every item is returned exactly once
          expect(collectedItems.length).toBe(sortedItems.length);
          // 2. Order matches source exactly
          expect(collectedItems.map((i) => i.id)).toEqual(sortedItems.map((i) => i.id));
          // 3. No duplicates
          const idSet = new Set(collectedItems.map((i) => i.id));
          expect(idSet.size).toBe(sortedItems.length);
        }),
        PARAMS
      );
    });

    it('paginates an empty list cleanly without errors or cursors', () => {
      const sortedItems: TimelineItem[] = [];
      const PAGE_SIZE = 20;
      const collectedItems: TimelineItem[] = [];
      let currentCursor: string | null = null;
      let pageCount = 0;
      const maxPages = 2;

      while (pageCount < maxPages) {
        pageCount++;

        const eligibleItems = sortedItems;
        const pageItems = eligibleItems.slice(0, PAGE_SIZE);

        for (const item of pageItems) {
          collectedItems.push(item);
        }

        if (pageItems.length === PAGE_SIZE) {
          const lastItem = pageItems[pageItems.length - 1];
          if (lastItem === undefined) {
            break;
          }
          currentCursor = encodeCursor(lastItem.timestamp, lastItem.id);
        } else {
          break;
        }
      }

      expect(collectedItems).toEqual([]);
      expect(currentCursor).toBeNull();
    });
  });

  describe('Property 29: Timeline grouping and filtering (Req 17.1, 17.4)', () => {
    const timeZoneArb = fc.constantFrom('UTC', 'America/New_York', 'Europe/London', 'Asia/Tokyo');

    it('filters items strictly matching filter rules', () => {
      fc.assert(
        fc.property(
          fc.array(timelineItemArb, { maxLength: 40 }),
          fc.constantFrom<TimelineFilter>(...TIMELINE_FILTERS),
          (items, filter) => {
            const filtered = filterTimeline(items, filter);

            if (filter === 'All') {
              expect(filtered).toEqual(items);
            } else if (filter === 'Mine') {
              expect(filtered.every((i) => i.isOwn === true)).toBe(true);
            } else if (filter === 'Groups') {
              expect(filtered.every((i) => i.capsuleKind === 'group')).toBe(true);
            } else if (filter === 'Events') {
              expect(filtered.every((i) => Boolean(i.eventId))).toBe(true);
            }
          }
        ),
        PARAMS
      );
    });

    it('partitions filtered items into Past, Now, Future with zero overlap and zero omission', () => {
      fc.assert(
        fc.property(
          fc.array(timelineItemArb, { maxLength: 50 }),
          fc.date({
            min: new Date('2024-01-01T00:00:00.000Z'),
            max: new Date('2026-12-31T23:59:59.000Z'),
          }).map((d) => d.getTime()),
          timeZoneArb,
          fc.constantFrom<TimelineFilter>(...TIMELINE_FILTERS),
          (items, nowMs, timeZone, filter) => {
            const grouping = groupTimeline(items, nowMs, timeZone, filter);
            const filtered = filterTimeline(items, filter);

            // Zero omission: total elements must equal filtered count
            const totalGrouped = grouping.past.length + grouping.now.length + grouping.future.length;
            expect(totalGrouped).toBe(filtered.length);

            // Zero overlap: item IDs must be mutually disjoint
            const pastIds = new Set(grouping.past.map((i) => i.id));
            const nowIds = new Set(grouping.now.map((i) => i.id));
            const futureIds = new Set(grouping.future.map((i) => i.id));

            for (const id of pastIds) {
              expect(nowIds.has(id)).toBe(false);
              expect(futureIds.has(id)).toBe(false);
            }
            for (const id of nowIds) {
              expect(pastIds.has(id)).toBe(false);
              expect(futureIds.has(id)).toBe(false);
            }
            for (const id of futureIds) {
              expect(pastIds.has(id)).toBe(false);
              expect(nowIds.has(id)).toBe(false);
            }
          }
        ),
        PARAMS
      );
    });
  });

  describe('Property 30: Timeline branching only for meaningful continuations (Req 17.7)', () => {
    const continuationArb: fc.Arbitrary<BranchContinuation> = fc.record({
      id: fc.uuid(),
      contributorId: fc.uuid(),
      contributorName: fc.string({ minLength: 1, maxLength: 20 }),
      text: fc.string({ maxLength: 100 }),
      timestamp: fc
        .integer({
          min: Date.UTC(2020, 0, 1),
          max: Date.UTC(2030, 11, 31),
        })
        .map((ms) => new Date(ms).toISOString()),
    });

    it('returns null when node has fewer than 2 distinct contributors', () => {
      fc.assert(
        fc.property(
          fc.uuid(), // single contributor
          fc.integer({ min: 0, max: 5 }), // number of items from the same contributor
          (singleContributorId, count) => {
            const continuations: BranchContinuation[] = Array.from({ length: count }, (_, i) => ({
              id: `c-${i}`,
              contributorId: singleContributorId,
              contributorName: 'Alice',
              text: `reflection ${i}`,
              timestamp: new Date().toISOString(),
            }));

            const node: BranchableNode = { continuations };
            expect(branchEntries(node)).toBeNull();
          }
        ),
        PARAMS
      );
    });

    it('returns all continuation entries when there are >= 2 distinct contributors', () => {
      fc.assert(
        fc.property(
          fc.array(continuationArb, { minLength: 2, maxLength: 10 }),
          (continuations) => {
            const distinctContributors = new Set(continuations.map((c) => c.contributorId));
            const node: BranchableNode = { continuations };
            const result = branchEntries(node);

            if (distinctContributors.size >= 2) {
              expect(result).not.toBeNull();
              expect(result).toHaveLength(continuations.length);
              expect(result).toEqual(continuations);
            } else {
              expect(result).toBeNull();
            }
          }
        ),
        PARAMS
      );
    });
  });

  describe('Property 31: Timeline alt text generation (Req 17.11)', () => {
    it('always produces non-empty alt text and prioritizes user description', () => {
      fc.assert(
        fc.property(
          fc.option(fc.string({ maxLength: 100 }), { nil: undefined }),
          fc.string({ maxLength: 30 }),
          fc
            .integer({
              min: Date.UTC(2020, 0, 1),
              max: Date.UTC(2030, 11, 31),
            })
            .map((ms) => new Date(ms)),
          fc.constantFrom('UTC', 'Europe/Paris', 'America/New_York'),
          (userDesc, itemType, date, tz) => {
            const alt = getTimelineImageAlt(userDesc, itemType, date, tz);

            // Alt text is non-empty
            expect(alt.length).toBeGreaterThan(0);

            if (userDesc && userDesc.trim().length > 0) {
              // Equals user description when present
              expect(alt).toBe(userDesc.trim());
            } else {
              // Contains item type or fallback
              const expectedType = itemType.trim().length > 0 ? itemType.trim() : 'Timeline photo';
              expect(alt).toContain(expectedType);
            }
          }
        ),
        PARAMS
      );
    });
  });
});
