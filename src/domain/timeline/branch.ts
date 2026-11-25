// Pure TypeScript timeline branching logic (Req 17.7, Property 30).
// Framework independent: no React, Next.js, DOM or Supabase imports.

import type { BranchContinuation } from './types';

export interface BranchableNode {
  continuations?: BranchContinuation[];
}

/**
 * Returns branching entries when a timeline node has >= 2 distinct contributor continuations (Req 17.7, Property 30).
 * If there are fewer than 2 distinct contributors, returns null.
 */
export function branchEntries(node: BranchableNode): BranchContinuation[] | null {
  if (!node.continuations || node.continuations.length < 2) {
    return null;
  }

  const distinctContributors = new Set<string>();
  for (const c of node.continuations) {
    if (c.contributorId) {
      distinctContributors.add(c.contributorId);
    }
  }

  if (distinctContributors.size < 2) {
    return null;
  }

  return [...node.continuations];
}
