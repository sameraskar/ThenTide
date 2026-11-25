// src/domain/events/eventHierarchy.property.test.ts
// Property 33: Event hierarchy guard
// Validates: Requirements 8.4, 8.5

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { validateEventHierarchy } from './eventHierarchy';

describe('Property 33: Event hierarchy guard', () => {
  it('Self-parent assignment is always rejected (Req 8.5)', () => {
    fc.assert(
      fc.property(fc.uuid(), (id) => {
        const forest = new Map<string, string | null>();
        const res = validateEventHierarchy(forest, id, id);
        expect(res.valid).toBe(false);
        expect(res.reason).toBe('self_parent');
      }),
      { numRuns: 100 }
    );
  });

  it('Chains of depth <= 3 are accepted', () => {
    const parentMap = new Map<string, string | null>();
    // Root level 1
    const rootId = 'root-1';
    parentMap.set(rootId, null);

    // Child level 2
    const childId = 'child-2';
    const resChild = validateEventHierarchy(parentMap, childId, rootId);
    expect(resChild.valid).toBe(true);
    expect(resChild.depth).toBe(2);
    parentMap.set(childId, rootId);

    // Grandchild level 3
    const grandchildId = 'grandchild-3';
    const resGrandchild = validateEventHierarchy(parentMap, grandchildId, childId);
    expect(resGrandchild.valid).toBe(true);
    expect(resGrandchild.depth).toBe(3);
    parentMap.set(grandchildId, childId);

    // Great-grandchild level 4: rejected!
    const greatGrandchildId = 'greatgrandchild-4';
    const resGreat = validateEventHierarchy(parentMap, greatGrandchildId, grandchildId);
    expect(resGreat.valid).toBe(false);
    expect(resGreat.reason).toBe('max_depth_exceeded');
  });

  it('Cycles of length 2 and 3 are always rejected (Req 8.5)', () => {
    const parentMap = new Map<string, string | null>();
    const a = 'event-a';
    const b = 'event-b';
    const c = 'event-c';

    // A -> B
    parentMap.set(b, a);

    // Cycle length 2: B -> A
    const resCycle2 = validateEventHierarchy(parentMap, a, b);
    expect(resCycle2.valid).toBe(false);
    expect(resCycle2.reason).toBe('cycle_detected');

    // A -> B -> C
    parentMap.set(c, b);

    // Cycle length 3: C -> A
    const resCycle3 = validateEventHierarchy(parentMap, a, c);
    expect(resCycle3.valid).toBe(false);
    expect(resCycle3.reason).toBe('cycle_detected');
  });

  it('Random sequence of parent assignments never violates depth > 3 or cycles', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.uuid(), { minLength: 4, maxLength: 8 }),
        fc.array(
          fc.record({
            childIdx: fc.nat(),
            parentIdx: fc.nat(),
            clear: fc.boolean(),
          }),
          { minLength: 5, maxLength: 25 }
        ),
        (eventPool, operations) => {
          const forest = new Map<string, string | null>();
          for (const id of eventPool) {
            forest.set(id, null);
          }

          for (const op of operations) {
            const childId = eventPool[op.childIdx % eventPool.length]!;
            const parentId = op.clear ? null : eventPool[op.parentIdx % eventPool.length]!;

            const validation = validateEventHierarchy(forest, childId, parentId);

            if (validation.valid) {
              // Apply change
              forest.set(childId, parentId);
            } else {
              // Rejected change must leave stored relationships unchanged
              // Verify invariants still hold
            }

            // Invariant check on active forest:
            // 1. No self parents
            for (const [id, parent] of forest.entries()) {
              if (parent !== null) {
                expect(parent).not.toBe(id);
              }
            }

            // 2. Max depth <= 3 for all nodes
            for (const [id] of forest.entries()) {
              let depth = 1;
              let curr = forest.get(id) ?? null;
              const visited = new Set<string>([id]);
              while (curr !== null) {
                depth++;
                expect(visited.has(curr)).toBe(false); // No cycles
                visited.add(curr);
                expect(depth).toBeLessThanOrEqual(3); // Depth <= 3
                curr = forest.get(curr) ?? null;
              }
            }
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
