// src/domain/ai/citations.ts
// Pure citation validation and projection (Req 12.9, 12.10, 12.11, 12.12; Property 14)

import type {
  CaptureOutput,
  Claim,
  ParagraphItem,
  PresentationOutput,
  RetrievedSource,
  SummaryItem,
} from './types';

export interface ValidatedCitation {
  sourceId: string;
  title: string;
  url: string;
  publisher?: string;
  publishedAt?: string;
  retrievedAt: string;
}

export function validateCaptureCitations(
  output: CaptureOutput,
  retrievedSources: RetrievedSource[],
): {
  validatedOutput: CaptureOutput;
  citations: ValidatedCitation[];
} {
  const sourceMap = new Map<string, RetrievedSource>();
  for (const src of retrievedSources) {
    sourceMap.set(src.sourceId, src);
  }

  const citedSourceIds = new Set<string>();

  const validatedSummary: SummaryItem[] = output.summary.map((item) => {
    const validIds = item.citationIds.filter((id) => sourceMap.has(id));
    for (const id of validIds) {
      citedSourceIds.add(id);
    }
    const unsourced = validIds.length === 0;
    return {
      text: item.text,
      citationIds: validIds,
      ...(unsourced ? { unsourced: true } : {}),
    };
  });

  const validatedClaims: Claim[] = output.claims.map((claim) => {
    const validStances = claim.stances.filter((stance) => sourceMap.has(stance.sourceId));
    for (const s of validStances) {
      citedSourceIds.add(s.sourceId);
    }
    return {
      text: claim.text,
      stances: validStances,
    };
  });

  const citations: ValidatedCitation[] = [];
  for (const id of citedSourceIds) {
    const src = sourceMap.get(id);
    if (src) {
      citations.push({
        sourceId: src.sourceId,
        title: src.title,
        url: src.url,
        publisher: src.publisher,
        publishedAt: src.publishedAt,
        retrievedAt: src.retrievedAt,
      });
    }
  }

  return {
    validatedOutput: {
      ...output,
      summary: validatedSummary,
      claims: validatedClaims,
    },
    citations,
  };
}

export function validatePresentationCitations(
  output: PresentationOutput,
  retrievedSources: RetrievedSource[],
): {
  validatedOutput: PresentationOutput;
  citations: ValidatedCitation[];
} {
  const sourceMap = new Map<string, RetrievedSource>();
  for (const src of retrievedSources) {
    sourceMap.set(src.sourceId, src);
  }

  const citedSourceIds = new Set<string>();

  function filterParagraphs(paragraphs: ParagraphItem[]): ParagraphItem[] {
    return paragraphs.map((p) => {
      const validIds = p.citationIds.filter((id) => sourceMap.has(id));
      for (const id of validIds) {
        citedSourceIds.add(id);
      }
      const unsourced = validIds.length === 0;
      return {
        text: p.text,
        citationIds: validIds,
        ...(unsourced ? { unsourced: true } : {}),
      };
    });
  }

  const validatedKnownThen = {
    ...output.knownThen,
    paragraphs: filterParagraphs(output.knownThen.paragraphs),
  };

  const validatedHappenedLater = {
    ...output.happenedLater,
    paragraphs: filterParagraphs(output.happenedLater.paragraphs),
  };

  const validatedBiggerPicture = {
    ...output.biggerPicture,
    paragraphs: filterParagraphs(output.biggerPicture.paragraphs),
  };

  const validatedPerspectives = output.perspectives.map((persp) => {
    const validIds = persp.citationIds.filter((id) => sourceMap.has(id));
    for (const id of validIds) {
      citedSourceIds.add(id);
    }
    return {
      ...persp,
      citationIds: validIds,
    };
  });

  const citations: ValidatedCitation[] = [];
  for (const id of citedSourceIds) {
    const src = sourceMap.get(id);
    if (src) {
      citations.push({
        sourceId: src.sourceId,
        title: src.title,
        url: src.url,
        publisher: src.publisher,
        publishedAt: src.publishedAt,
        retrievedAt: src.retrievedAt,
      });
    }
  }

  return {
    validatedOutput: {
      ...output,
      knownThen: validatedKnownThen,
      happenedLater: validatedHappenedLater,
      biggerPicture: validatedBiggerPicture,
      perspectives: validatedPerspectives,
    },
    citations,
  };
}
