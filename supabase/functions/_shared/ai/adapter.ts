// supabase/functions/_shared/ai/adapter.ts
// AI Provider Adapter Interface and Factory (Req 12.21, 12.23, 12.25, 12.28, 12.29, 28.12)

import { GeminiProvider } from './providers/gemini.ts';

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

export interface RetrievedSource {
  sourceId: string;
  url: string;
  title: string;
  publisher?: string;
  publishedAt?: string;
  retrievedAt: string;
  excerpt?: string;
}

export interface TargetText {
  id: string;
  text: string;
  authorId?: string;
}

export interface SnapshotSummary {
  classification: Classification;
  evidenceLabel?: EvidenceLabel;
  summary: { text: string; citationIds: string[] }[];
}

export interface PerspectiveInput {
  sourceRef: {
    type: 'contribution' | 'event_record' | 'source';
    id: string;
  };
  text: string;
  citationIds: string[];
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

export type AiProviderErrorCategory =
  | 'unreachable'
  | 'rate_limited'
  | 'bad_output'
  | 'auth'
  | 'other';

export class AiProviderError extends Error {
  constructor(public category: AiProviderErrorCategory, message?: string) {
    super(message ?? category);
    this.name = 'AiProviderError';
  }
}

export type AiRawResult =
  | { kind: 'capture'; output: unknown; modelUsed: string }
  | { kind: 'presentation'; output: unknown; modelUsed: string };

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  readonly allowsPrivateContent: boolean;
  generate(req: AiRequest, signal?: AbortSignal): Promise<AiRawResult>;
  checkModel?(signal?: AbortSignal): Promise<{ ok: boolean; resolvedModel: string }>;
}

export interface ProviderEnv {
  AI_ENABLED?: string;
  AI_PROVIDER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  AI_MODEL?: string;
  AI_MODEL_FALLBACK?: string;
  AI_ALLOWS_PRIVATE_CONTENT?: string;
}

/**
 * Returns the configured AiProvider, or null if AI is disabled or unconfigured.
 */
export function getProvider(env: ProviderEnv): AiProvider | null {
  const isEnabled = env.AI_ENABLED === 'true';
  if (!isEnabled) {
    return null;
  }

  const apiKey = env.AI_PROVIDER_API_KEY || env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  if (!apiKey) {
    return null;
  }

  // Refuse free-tier Gemini starting with allowsPrivateContent = true (Req 28.12)
  if (env.AI_ALLOWS_PRIVATE_CONTENT === 'true') {
    throw new Error(
      'Security invariant violation: Google Gemini free-tier provider cannot be started with AI_ALLOWS_PRIVATE_CONTENT=true'
    );
  }

  return new GeminiProvider({
    apiKey,
    model: env.AI_MODEL || 'gemini-3.8-flash',
    fallbackModel: env.AI_MODEL_FALLBACK || 'gemini-3.6-flash',
  });
}
