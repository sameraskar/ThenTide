// supabase/functions/_shared/ai/providers/gemini.ts
// Google Gemini API free-tier adapter (Req 12.21, 12.25, 12.28, 12.29, 28.11, 28.12)

import {
  AiProvider,
  AiProviderError,
  AiRawResult,
  AiRequest,
} from '../adapter.ts';
import { CAPTURE_PROMPT_V1 } from '../prompts/capture.v1.ts';
import { PRESENTATION_PROMPT_V1 } from '../prompts/presentation.v1.ts';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini';
  readonly allowsPrivateContent = false; // Invariant: Free tier never allows private content
  public model: string;
  private apiKey: string;
  private fallbackModel: string;

  constructor(options: { apiKey: string; model: string; fallbackModel?: string }) {
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.fallbackModel = options.fallbackModel || 'gemini-3.6-flash';
  }

  async checkModel(signal?: AbortSignal): Promise<{ ok: boolean; resolvedModel: string }> {
    try {
      const url = `${GEMINI_API_BASE}?key=${encodeURIComponent(this.apiKey)}`;
      const res = await fetch(url, { signal });
      if (!res.ok) {
        return { ok: false, resolvedModel: this.fallbackModel };
      }
      const data = await res.json();
      const models = Array.isArray(data?.models) ? data.models : [];
      const hasConfigured = models.some(
        (m: { name?: string }) => m.name === `models/${this.model}` || m.name === this.model
      );
      if (hasConfigured) {
        return { ok: true, resolvedModel: this.model };
      }
      // Check fallback
      const hasFallback = models.some(
        (m: { name?: string }) => m.name === `models/${this.fallbackModel}` || m.name === this.fallbackModel
      );
      if (hasFallback) {
        this.model = this.fallbackModel;
        return { ok: true, resolvedModel: this.fallbackModel };
      }
      return { ok: false, resolvedModel: this.model };
    } catch {
      return { ok: false, resolvedModel: this.model };
    }
  }

  async generate(req: AiRequest, signal?: AbortSignal): Promise<AiRawResult> {
    const promptText = req.kind === 'capture_snapshot'
      ? `${CAPTURE_PROMPT_V1}\n\nTARGET CONTENT:\n${req.target.text}\n\nAVAILABLE SOURCES:\n${JSON.stringify(
          req.sources.map((s) => ({
            sourceId: s.sourceId,
            title: s.title,
            url: s.url,
            publisher: s.publisher,
            publishedAt: s.publishedAt,
            excerpt: s.excerpt,
          })),
          null,
          2
        )}`
      : `${PRESENTATION_PROMPT_V1}\n\nTARGET CONTENT:\n${req.target.text}\n\nCAPTURE SNAPSHOT:\n${JSON.stringify(
          req.capture,
          null,
          2
        )}\n\nAVAILABLE SOURCES:\n${JSON.stringify(
          req.sources.map((s) => ({
            sourceId: s.sourceId,
            title: s.title,
            url: s.url,
            publisher: s.publisher,
            publishedAt: s.publishedAt,
            excerpt: s.excerpt,
          })),
          null,
          2
        )}\n\nPERSPECTIVES:\n${JSON.stringify(req.perspectives, null, 2)}`;

    const body = {
      contents: [
        {
          role: 'user',
          parts: [{ text: promptText }],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
      // Note: No tools, no google_search grounding, no url context tool (Req 12.29)
    };

    const endpoint = `${GEMINI_API_BASE}/${this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw new AiProviderError('unreachable', `Network error dialing Gemini: ${String(err)}`);
    }

    if (response.status === 429) {
      throw new AiProviderError('rate_limited', 'Gemini free tier quota/rate limit exceeded');
    }
    if (response.status === 401 || response.status === 403) {
      throw new AiProviderError('auth', 'Gemini API authentication failed');
    }
    if (!response.ok) {
      throw new AiProviderError('other', `Gemini returned HTTP error status ${response.status}`);
    }

    let payload: any;
    try {
      payload = await response.json();
    } catch (err) {
      throw new AiProviderError('bad_output', `Failed to parse Gemini response JSON: ${String(err)}`);
    }

    const candidateText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText || typeof candidateText !== 'string') {
      throw new AiProviderError('bad_output', 'Gemini response missing text candidate');
    }

    let parsedOutput: unknown;
    try {
      parsedOutput = JSON.parse(candidateText);
    } catch (err) {
      throw new AiProviderError('bad_output', `Failed to parse structured model JSON: ${String(err)}`);
    }

    if (req.kind === 'capture_snapshot') {
      return {
        kind: 'capture',
        output: parsedOutput,
        modelUsed: this.model,
      };
    }

    return {
      kind: 'presentation',
      output: parsedOutput,
      modelUsed: this.model,
    };
  }
}
