// Pure reference implementation for Event hierarchy rules (Task 19.10, Property 33)
// Requirements: 8.4, 8.5. Max depth <= 3, cycle prevention, no self-parent.

export interface HierarchyValidationResult {
  valid: boolean;
  reason?: 'self_parent' | 'cycle_detected' | 'max_depth_exceeded';
  depth?: number;
}

/**
 * Validates a proposed parent assignment for an event in an existing forest of events.
 * @param parentMap Map of eventId -> parentEventId
 * @param eventId The event being assigned a parent
 * @param proposedParentId The proposed parent event ID (or null to clear parent)
 */
export function validateEventHierarchy(
  parentMap: ReadonlyMap<string, string | null>,
  eventId: string,
  proposedParentId: string | null
): HierarchyValidationResult {
  if (proposedParentId === null) {
    return { valid: true, depth: 1 };
  }

  // Rule 1: Self-parent is prohibited (Req 8.5)
  if (proposedParentId === eventId) {
    return { valid: false, reason: 'self_parent' };
  }

  // Rule 2: Walk up from proposedParentId to compute depth and detect cycles
  let depth = 1; // eventId itself is level 1
  let curr: string | null = proposedParentId;
  const visited = new Set<string>([eventId]);

  while (curr !== null) {
    // Cycle check first: if curr was already visited, cycle detected (Req 8.5)
    if (visited.has(curr)) {
      return { valid: false, reason: 'cycle_detected' };
    }
    visited.add(curr);

    depth += 1;

    // Rule 3: Max nesting depth is 3 levels (Req 8.4)
    if (depth > 3) {
      return { valid: false, reason: 'max_depth_exceeded', depth };
    }

    curr = parentMap.get(curr) ?? null;
  }

  // Also check descendants of eventId to ensure no existing descendant now exceeds depth 3
  const maxDescendantDepth = getSubtreeDepth(parentMap, eventId);
  const totalDepth = (depth - 1) + maxDescendantDepth;
  if (totalDepth > 3) {
    return { valid: false, reason: 'max_depth_exceeded', depth: totalDepth };
  }

  return { valid: true, depth: totalDepth };
}

/**
 * Computes the depth of the subtree rooted at eventId (1 if no children).
 */
function getSubtreeDepth(parentMap: ReadonlyMap<string, string | null>, rootId: string): number {
  let maxChildDepth = 0;
  for (const [childId, parentId] of parentMap.entries()) {
    if (parentId === rootId) {
      const childDepth = getSubtreeDepth(parentMap, childId);
      if (childDepth > maxChildDepth) {
        maxChildDepth = childDepth;
      }
    }
  }
  return 1 + maxChildDepth;
}
