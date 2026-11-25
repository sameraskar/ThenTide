// src/domain/ai/perspectives.ts
// Pure perspective filtering (Req 13.19; Property 40)

import type { PerspectiveInput } from './types';

export interface AuthorizableItem {
  id: string;
  type: 'contribution' | 'event_record' | 'source';
  isReadableByViewer: boolean;
}

/**
 * Filters presentation perspectives so that only perspectives whose referenced items
 * are readable by the viewer are included (Req 13.19).
 */
export function filterReadablePerspectives(
  perspectives: PerspectiveInput[],
  readableItemIds: Set<string>,
): PerspectiveInput[] {
  return perspectives.filter((p) => {
    // If the perspective references a specific item, verify it is in readableItemIds
    if (p.sourceRef.id && !readableItemIds.has(p.sourceRef.id)) {
      return false;
    }
    // Also filter cited sources in this perspective
    const validCitations = p.citationIds.filter((cid) => readableItemIds.has(cid));
    // If citations were attached, at least one must be readable
    if (p.citationIds.length > 0 && validCitations.length === 0) {
      return false;
    }
    return true;
  });
}
