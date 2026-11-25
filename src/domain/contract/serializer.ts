// Canonical contract serialization (Req 25.1, design.md "Contract canonical format").
// Pure TypeScript: no React, Next.js, DOM or Supabase imports.

import { CANONICAL_CONTRIBUTION_TYPES, type ContractVersion, type ContributionType } from './types';

/**
 * Produces a canonical byte-identical JSON string representation of a ContractVersion.
 * Keys are strictly ordered:
 * 1. schema
 * 2. version
 * 3. fillingPeriod
 * 4. sealingDeadline
 * 5. openingHorizon
 * 6. visibility
 * 7. allowedTypes (ordered in canonical enum sequence, no duplicates)
 * 8. linkedEventId (lowercase UUID or null)
 * 9. earlyOpeningRule
 *
 * No insignificant whitespace is included (Req 25.1).
 */
export function serializeContract(c: ContractVersion): string {
  // Sort allowedTypes strictly according to CANONICAL_CONTRIBUTION_TYPES enum order
  const typeSet = new Set(c.allowedTypes);
  const sortedTypes: ContributionType[] = CANONICAL_CONTRIBUTION_TYPES.filter((t) => typeSet.has(t));

  const canonicalObj = {
    schema: c.schema,
    version: c.version,
    fillingPeriod: c.fillingPeriod,
    sealingDeadline: c.sealingDeadline,
    openingHorizon: c.openingHorizon,
    visibility: c.visibility,
    allowedTypes: sortedTypes,
    linkedEventId: c.linkedEventId !== null ? c.linkedEventId.toLowerCase() : null,
    earlyOpeningRule: c.earlyOpeningRule,
  };

  return JSON.stringify(canonicalObj);
}
