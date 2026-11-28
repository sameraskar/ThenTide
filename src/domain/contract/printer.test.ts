import { describe, expect, it } from 'vitest';

import { printContract } from './printer';
import type { ContractVersion } from './types';

const sampleContract: ContractVersion = {
  schema: 'tt-contract/1',
  version: 1,
  fillingPeriod: 'P7D',
  sealingDeadline: '2026-12-01T12:00:00.000Z',
  openingHorizon: 'P1Y',
  visibility: 'GROUP_PRIVATE',
  allowedTypes: ['text', 'prediction'],
  linkedEventId: null,
  earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
};

describe('printContract terminology', () => {
  it('renders expectation terminology instead of prediction-market phrasing for allowed types', () => {
    const printed = printContract(sampleContract, { timeZone: 'UTC' });
    const identityLines = printed.sections[0]?.lines.join('\n') ?? '';

    expect(identityLines).toContain('Allowed contribution types: Text reflections, Time-locked expectations');
    expect(identityLines).not.toMatch(/predictions/i);
  });
});
