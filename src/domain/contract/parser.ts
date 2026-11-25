// Canonical contract parser (Req 25.2, 25.3, design.md "Contract canonical format").
// Pure TypeScript: no React, Next.js, DOM or Supabase imports.

import {
  CANONICAL_CONTRIBUTION_TYPES,
  CANONICAL_FILLING_WINDOWS,
  CANONICAL_OPENING_HORIZONS,
  CANONICAL_VISIBILITIES,
  type ContractParseError,
  type ContractVersion,
  type ContributionType,
  type FillingWindow,
  type OpeningHorizon,
  type ParseContractResult,
  type ContractVisibility,
} from './types';

const CANONICAL_KEYS = [
  'schema',
  'version',
  'fillingPeriod',
  'sealingDeadline',
  'openingHorizon',
  'visibility',
  'allowedTypes',
  'linkedEventId',
  'earlyOpeningRule',
] as const;

const CANONICAL_KEY_SET = new Set<string>(CANONICAL_KEYS);

const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Parses a canonical contract JSON string into a validated ContractVersion object.
 * If invalid, returns the first invalid or missing field name and reason (Req 25.3).
 * Never returns a partial object.
 */
export function parseContract(s: string): ParseContractResult {
  let raw: unknown;
  try {
    raw = JSON.parse(s);
  } catch {
    return { ok: false, error: { field: '<root>', reason: 'not_json' } };
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: { field: '<root>', reason: 'malformed' } };
  }

  const obj = raw as Record<string, unknown>;

  // Check for unknown or extraneous root keys
  for (const k of Object.keys(obj)) {
    if (!CANONICAL_KEY_SET.has(k)) {
      return { ok: false, error: { field: '<root>', reason: 'malformed' } };
    }
  }

  // 1. schema
  if (!('schema' in obj)) {
    return { ok: false, error: { field: 'schema', reason: 'missing' } };
  }
  if (obj.schema !== 'tt-contract/1') {
    return { ok: false, error: { field: 'schema', reason: 'not_allowed' } };
  }

  // 2. version
  if (!('version' in obj)) {
    return { ok: false, error: { field: 'version', reason: 'missing' } };
  }
  if (typeof obj.version !== 'number' || !Number.isInteger(obj.version) || obj.version < 1) {
    return { ok: false, error: { field: 'version', reason: 'malformed' } };
  }

  // 3. fillingPeriod
  if (!('fillingPeriod' in obj)) {
    return { ok: false, error: { field: 'fillingPeriod', reason: 'missing' } };
  }
  if (!CANONICAL_FILLING_WINDOWS.includes(obj.fillingPeriod as FillingWindow)) {
    return { ok: false, error: { field: 'fillingPeriod', reason: 'not_allowed' } };
  }

  // 4. sealingDeadline
  if (!('sealingDeadline' in obj)) {
    return { ok: false, error: { field: 'sealingDeadline', reason: 'missing' } };
  }
  if (typeof obj.sealingDeadline !== 'string') {
    return { ok: false, error: { field: 'sealingDeadline', reason: 'malformed' } };
  }
  if (!ISO_TIMESTAMP_REGEX.test(obj.sealingDeadline)) {
    return { ok: false, error: { field: 'sealingDeadline', reason: 'invalid_timestamp' } };
  }
  const dateVal = new Date(obj.sealingDeadline);
  if (isNaN(dateVal.getTime()) || dateVal.toISOString() !== obj.sealingDeadline) {
    return { ok: false, error: { field: 'sealingDeadline', reason: 'invalid_timestamp' } };
  }

  // 5. openingHorizon
  if (!('openingHorizon' in obj)) {
    return { ok: false, error: { field: 'openingHorizon', reason: 'missing' } };
  }
  if (!CANONICAL_OPENING_HORIZONS.includes(obj.openingHorizon as OpeningHorizon)) {
    return { ok: false, error: { field: 'openingHorizon', reason: 'not_allowed' } };
  }

  // 6. visibility
  if (!('visibility' in obj)) {
    return { ok: false, error: { field: 'visibility', reason: 'missing' } };
  }
  if (!CANONICAL_VISIBILITIES.includes(obj.visibility as ContractVisibility)) {
    return { ok: false, error: { field: 'visibility', reason: 'not_allowed' } };
  }

  // 7. allowedTypes
  if (!('allowedTypes' in obj)) {
    return { ok: false, error: { field: 'allowedTypes', reason: 'missing' } };
  }
  if (!Array.isArray(obj.allowedTypes) || obj.allowedTypes.length === 0) {
    return { ok: false, error: { field: 'allowedTypes', reason: 'malformed' } };
  }
  // All elements must be valid contribution types
  for (const t of obj.allowedTypes) {
    if (!CANONICAL_CONTRIBUTION_TYPES.includes(t as ContributionType)) {
      return { ok: false, error: { field: 'allowedTypes', reason: 'not_allowed' } };
    }
  }
  // Must be in canonical order without duplicates
  const seenTypes = new Set<string>();
  let lastIndex = -1;
  for (const t of obj.allowedTypes) {
    if (seenTypes.has(t)) {
      return { ok: false, error: { field: 'allowedTypes', reason: 'malformed' } };
    }
    seenTypes.add(t);
    const currentIndex = CANONICAL_CONTRIBUTION_TYPES.indexOf(t as ContributionType);
    if (currentIndex <= lastIndex) {
      return { ok: false, error: { field: 'allowedTypes', reason: 'malformed' } };
    }
    lastIndex = currentIndex;
  }

  // 8. linkedEventId
  if (!('linkedEventId' in obj)) {
    return { ok: false, error: { field: 'linkedEventId', reason: 'missing' } };
  }
  if (obj.linkedEventId !== null) {
    if (typeof obj.linkedEventId !== 'string' || !UUID_REGEX.test(obj.linkedEventId)) {
      return { ok: false, error: { field: 'linkedEventId', reason: 'malformed' } };
    }
  }

  // 9. earlyOpeningRule
  if (!('earlyOpeningRule' in obj)) {
    return { ok: false, error: { field: 'earlyOpeningRule', reason: 'missing' } };
  }
  if (obj.earlyOpeningRule !== 'UNANIMOUS_ACCEPTED_MEMBERS') {
    return { ok: false, error: { field: 'earlyOpeningRule', reason: 'not_allowed' } };
  }

  const contract: ContractVersion = {
    schema: 'tt-contract/1',
    version: obj.version,
    fillingPeriod: obj.fillingPeriod as FillingWindow,
    sealingDeadline: obj.sealingDeadline,
    openingHorizon: obj.openingHorizon as OpeningHorizon,
    visibility: obj.visibility as ContractVisibility,
    allowedTypes: obj.allowedTypes as ContributionType[],
    linkedEventId: obj.linkedEventId,
    earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
  };

  return { ok: true, value: contract };
}
