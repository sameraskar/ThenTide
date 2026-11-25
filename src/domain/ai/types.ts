// src/domain/ai/types.ts
// AI types and interfaces (Task 25, Requirements 12.1-12.28, 13.1-13.10, 28.5-28.12)

export type Classification =
  | 'factual_claim'
  | 'opinion'
  | 'prediction'
  | 'personal_experience'
  | 'insufficient_evidence';

export type EvidenceLabel =
  | 'SUPPORTED_BY_AVAILABLE_SOURCES'
  | 'CONTRADICTED_BY_AVAILABLE_SOURCES'
  | 'DISPUTED_OR_CONTESTED'
  | 'UNVERIFIED'
  | 'INSUFFICIENT_EVIDENCE';

export type OutcomeLabel = 'measurable' | 'subjective' | 'unresolved';

export type Stance = 'supports' | 'contradicts' | 'addresses_without_resolving';

export interface ClaimStance {
  sourceId: string;
  stance: Stance;
}

export interface Claim {
  text: string;
  stances: ClaimStance[];
}

export interface SummaryItem {
  text: string;
  citationIds: string[];
  unsourced?: boolean;
}

export interface CaptureOutput {
  classification: Classification;
  summary: SummaryItem[];
  claims: Claim[];
  missingEvidence: boolean;
}

export interface ParagraphItem {
  text: string;
  citationIds: string[];
  unsourced?: boolean;
}

export interface PresentationSection {
  paragraphs: ParagraphItem[];
  missingEvidence: boolean;
}

export interface PerspectiveInput {
  sourceRef: {
    type: 'contribution' | 'event_record' | 'source';
    id: string;
  };
  text: string;
  citationIds: string[];
}

export interface PresentationOutput {
  knownThen: PresentationSection;
  happenedLater: PresentationSection;
  biggerPicture: PresentationSection;
  perspectives: PerspectiveInput[];
  outcome: OutcomeLabel;
}

export interface TargetText {
  id: string;
  text: string;
  authorId?: string;
}

export interface RetrievedSource {
  sourceId: string;
  url: string;
  title: string;
  publisher?: string;
  publishedAt?: string;
  retrievedAt: string;
  excerpt?: string;
}

export interface SnapshotSummary {
  classification: Classification;
  evidenceLabel?: EvidenceLabel;
  summary: SummaryItem[];
}

export type AiRequest =
  | {
      kind: 'capture_snapshot';
      promptVersion: string;
      target: TargetText;
      sources: RetrievedSource[];
    }
  | {
      kind: 'opening_presentation';
      promptVersion: string;
      target: TargetText;
      capture: SnapshotSummary | null;
      sources: RetrievedSource[];
      perspectives: PerspectiveInput[];
    };

export type AiJobStatus =
  | 'queued'
  | 'running'
  | 'awaiting_retry'
  | 'ready'
  | 'unavailable'
  | 'failed'
  | 'not_requested'
  | 'deferred';

export type SnapshotStatus = 'pending' | 'ready' | 'unavailable' | 'failed' | 'not_requested';
