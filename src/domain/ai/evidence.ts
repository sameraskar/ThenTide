// src/domain/ai/evidence.ts
// Pure evidence label derivation (Req 12.5, 12.6, 12.13; Property 15)

import type { ClaimStance, EvidenceLabel } from './types';

/**
 * Derives the server-calculated evidence label for a factual claim based on available stances.
 * Sources outside validSourceIds are ignored.
 *
 * Rules:
 * 1. No valid stances -> UNVERIFIED
 * 2. >= 1 supports AND >= 1 contradicts -> DISPUTED_OR_CONTESTED
 * 3. >= 1 contradicts AND 0 supports -> CONTRADICTED_BY_AVAILABLE_SOURCES
 * 4. >= 1 supports AND 0 contradicts -> SUPPORTED_BY_AVAILABLE_SOURCES
 * 5. Only addresses_without_resolving -> INSUFFICIENT_EVIDENCE
 */
export function deriveEvidenceLabel(
  stances: ClaimStance[],
  validSourceIds?: Set<string>,
): EvidenceLabel {
  const filtered = validSourceIds
    ? stances.filter((s) => validSourceIds.has(s.sourceId))
    : stances;

  if (filtered.length === 0) {
    return 'UNVERIFIED';
  }

  let supportsCount = 0;
  let contradictsCount = 0;
  let addressesCount = 0;

  for (const s of filtered) {
    if (s.stance === 'supports') {
      supportsCount++;
    } else if (s.stance === 'contradicts') {
      contradictsCount++;
    } else if (s.stance === 'addresses_without_resolving') {
      addressesCount++;
    }
  }

  if (supportsCount > 0 && contradictsCount > 0) {
    return 'DISPUTED_OR_CONTESTED';
  }

  if (contradictsCount > 0 && supportsCount === 0) {
    return 'CONTRADICTED_BY_AVAILABLE_SOURCES';
  }

  if (supportsCount > 0 && contradictsCount === 0) {
    return 'SUPPORTED_BY_AVAILABLE_SOURCES';
  }

  if (addressesCount > 0 && supportsCount === 0 && contradictsCount === 0) {
    return 'INSUFFICIENT_EVIDENCE';
  }

  return 'UNVERIFIED';
}
