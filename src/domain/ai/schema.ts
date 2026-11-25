// src/domain/ai/schema.ts
// Schema validator for structured AI output (Req 12.4, 12.14, 13.8)

import { AiProviderError } from './adapter';
import type {
  CaptureOutput,
  Classification,
  OutcomeLabel,
  PresentationOutput,
  PresentationSection,
  Stance,
} from './types';

const VALID_CLASSIFICATIONS: Set<Classification> = new Set([
  'factual_claim',
  'opinion',
  'prediction',
  'personal_experience',
  'insufficient_evidence',
]);

const VALID_STANCES: Set<Stance> = new Set(['supports', 'contradicts', 'addresses_without_resolving']);

const VALID_OUTCOMES: Set<OutcomeLabel> = new Set(['measurable', 'subjective', 'unresolved']);

export function parseCaptureOutput(input: unknown): CaptureOutput {
  if (!input || typeof input !== 'object') {
    throw new AiProviderError('bad_output', 'Output is not an object');
  }

  const raw = input as Record<string, unknown>;

  if (typeof raw.classification !== 'string' || !VALID_CLASSIFICATIONS.has(raw.classification as Classification)) {
    throw new AiProviderError('bad_output', 'Invalid classification');
  }

  if (!Array.isArray(raw.summary)) {
    throw new AiProviderError('bad_output', 'summary must be an array');
  }

  const summary = raw.summary.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new AiProviderError('bad_output', `summary[${idx}] must be an object`);
    }
    const it = item as Record<string, unknown>;
    if (typeof it.text !== 'string') {
      throw new AiProviderError('bad_output', `summary[${idx}].text must be a string`);
    }
    const citationIds = Array.isArray(it.citationIds)
      ? it.citationIds.filter((id): id is string => typeof id === 'string')
      : [];
    return {
      text: it.text,
      citationIds,
      ...(it.unsourced === true ? { unsourced: true } : {}),
    };
  });

  const claims = Array.isArray(raw.claims)
    ? raw.claims.map((c, idx) => {
        if (!c || typeof c !== 'object') {
          throw new AiProviderError('bad_output', `claims[${idx}] must be an object`);
        }
        const claimObj = c as Record<string, unknown>;
        if (typeof claimObj.text !== 'string') {
          throw new AiProviderError('bad_output', `claims[${idx}].text must be a string`);
        }
        const stances = Array.isArray(claimObj.stances)
          ? claimObj.stances.map((st) => {
              const stObj = st as Record<string, unknown>;
              const stance = typeof stObj.stance === 'string' && VALID_STANCES.has(stObj.stance as Stance)
                ? (stObj.stance as Stance)
                : 'addresses_without_resolving';
              return {
                sourceId: String(stObj.sourceId ?? ''),
                stance,
              };
            })
          : [];
        return {
          text: claimObj.text,
          stances,
        };
      })
    : [];

  const missingEvidence = Boolean(raw.missingEvidence);

  return {
    classification: raw.classification as Classification,
    summary,
    claims,
    missingEvidence,
  };
}

export function parsePresentationOutput(input: unknown): PresentationOutput {
  if (!input || typeof input !== 'object') {
    throw new AiProviderError('bad_output', 'Output is not an object');
  }

  const raw = input as Record<string, unknown>;

  function parseSection(sec: unknown, name: string): PresentationSection {
    if (!sec || typeof sec !== 'object') {
      return { paragraphs: [], missingEvidence: true };
    }
    const s = sec as Record<string, unknown>;
    const paragraphs = Array.isArray(s.paragraphs)
      ? s.paragraphs.map((p, idx) => {
          if (!p || typeof p !== 'object') {
            throw new AiProviderError('bad_output', `${name}.paragraphs[${idx}] must be an object`);
          }
          const pObj = p as Record<string, unknown>;
          return {
            text: String(pObj.text ?? ''),
            citationIds: Array.isArray(pObj.citationIds)
              ? pObj.citationIds.filter((id): id is string => typeof id === 'string')
              : [],
            ...(pObj.unsourced === true ? { unsourced: true } : {}),
          };
        })
      : [];
    return {
      paragraphs,
      missingEvidence: Boolean(s.missingEvidence),
    };
  }

  const outcome = typeof raw.outcome === 'string' && VALID_OUTCOMES.has(raw.outcome as OutcomeLabel)
    ? (raw.outcome as OutcomeLabel)
    : 'unresolved';

  const perspectives = Array.isArray(raw.perspectives)
    ? raw.perspectives.map((p) => {
        const pObj = p as Record<string, unknown>;
        const sourceRef = (pObj.sourceRef && typeof pObj.sourceRef === 'object'
          ? pObj.sourceRef
          : { type: 'source', id: '' }) as { type: 'contribution' | 'event_record' | 'source'; id: string };
        return {
          sourceRef,
          text: String(pObj.text ?? ''),
          citationIds: Array.isArray(pObj.citationIds)
            ? pObj.citationIds.filter((id): id is string => typeof id === 'string')
            : [],
        };
      })
    : [];

  return {
    knownThen: parseSection(raw.knownThen, 'knownThen'),
    happenedLater: parseSection(raw.happenedLater, 'happenedLater'),
    biggerPicture: parseSection(raw.biggerPicture, 'biggerPicture'),
    perspectives,
    outcome,
  };
}
