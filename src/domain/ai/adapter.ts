// src/domain/ai/adapter.ts
// AI Provider Adapter interface and RecordingProvider test double (Req 12.23, 23.26, 23.45)

import type { AiRequest, CaptureOutput, PresentationOutput } from './types';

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
  | { kind: 'capture'; output: CaptureOutput; modelUsed: string }
  | { kind: 'presentation'; output: PresentationOutput; modelUsed: string };

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  readonly allowsPrivateContent: boolean;
  generate(req: AiRequest, signal?: AbortSignal): Promise<AiRawResult>;
  checkModel?(signal?: AbortSignal): Promise<{ ok: boolean; resolvedModel: string }>;
}

/**
 * RecordingProvider test double: records every AiRequest it receives and returns scripted responses.
 */
export class RecordingProvider implements AiProvider {
  readonly name = 'recording';
  readonly requests: AiRequest[] = [];
  public model: string;
  public allowsPrivateContent: boolean;
  private scriptedResult?: AiRawResult;
  private errorToThrow?: AiProviderError;

  constructor(options?: {
    model?: string;
    allowsPrivateContent?: boolean;
    scriptedResult?: AiRawResult;
    errorToThrow?: AiProviderError;
  }) {
    this.model = options?.model ?? 'test-model';
    this.allowsPrivateContent = options?.allowsPrivateContent ?? false;
    this.scriptedResult = options?.scriptedResult;
    this.errorToThrow = options?.errorToThrow;
  }

  setScriptedResult(result: AiRawResult): void {
    this.scriptedResult = result;
  }

  setError(error: AiProviderError): void {
    this.errorToThrow = error;
  }

  async generate(req: AiRequest, _signal?: AbortSignal): Promise<AiRawResult> {
    this.requests.push(req);

    if (this.errorToThrow) {
      throw this.errorToThrow;
    }

    if (this.scriptedResult) {
      return this.scriptedResult;
    }

    if (req.kind === 'capture_snapshot') {
      return {
        kind: 'capture',
        modelUsed: this.model,
        output: {
          classification: 'factual_claim',
          summary: [{ text: 'Scripted summary of ' + req.target.text, citationIds: [] }],
          claims: [],
          missingEvidence: true,
        },
      };
    }

    return {
      kind: 'presentation',
      modelUsed: this.model,
      output: {
        knownThen: { paragraphs: [], missingEvidence: true },
        happenedLater: { paragraphs: [], missingEvidence: true },
        biggerPicture: { paragraphs: [], missingEvidence: true },
        perspectives: [],
        outcome: 'unresolved',
      },
    };
  }

  async checkModel(_signal?: AbortSignal): Promise<{ ok: boolean; resolvedModel: string }> {
    return { ok: true, resolvedModel: this.model };
  }
}
