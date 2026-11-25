// Pure TypeScript types for capsule contracts (Req 25.1 to 25.5, design.md "Contract canonical format").
// Framework independent: no React, Next.js, DOM or Supabase imports.

export type FillingWindow = 'P7D' | 'P30D';
export type OpeningHorizon = 'P30D' | 'P6M' | 'P1Y' | 'P3Y' | 'P5Y';
export type ContractVisibility = 'GROUP_PRIVATE' | 'PUBLIC_ON_OPENING';
export type ContributionType = 'text' | 'prediction' | 'photo' | 'source_link' | 'video_link';

export const CANONICAL_CONTRIBUTION_TYPES: readonly ContributionType[] = [
  'text',
  'prediction',
  'photo',
  'source_link',
  'video_link',
] as const;

export const CANONICAL_FILLING_WINDOWS: readonly FillingWindow[] = ['P7D', 'P30D'] as const;

export const CANONICAL_OPENING_HORIZONS: readonly OpeningHorizon[] = [
  'P30D',
  'P6M',
  'P1Y',
  'P3Y',
  'P5Y',
] as const;

export const CANONICAL_VISIBILITIES: readonly ContractVisibility[] = [
  'GROUP_PRIVATE',
  'PUBLIC_ON_OPENING',
] as const;

export interface ContractVersion {
  schema: 'tt-contract/1';
  version: number;
  fillingPeriod: FillingWindow;
  sealingDeadline: string; // ISO 8601 UTC, millisecond precision, ending in 'Z'
  openingHorizon: OpeningHorizon;
  visibility: ContractVisibility;
  allowedTypes: ContributionType[]; // non-empty, canonical enum order, no duplicates
  linkedEventId: string | null; // lowercase UUID or null
  earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS';
}

export interface ContractParseError {
  field: string;
  reason: 'missing' | 'malformed' | 'not_allowed' | 'invalid_timestamp' | 'not_json';
}

export type ParseContractResult =
  | { ok: true; value: ContractVersion }
  | { ok: false; error: ContractParseError };

export interface ContractSection {
  title: string;
  lines: string[];
}

export interface ContractText {
  sections: ContractSection[];
}

export interface PrintContext {
  timeZone?: string;
  sealedAt?: Date | null;
  opensAt?: Date | null;
}
