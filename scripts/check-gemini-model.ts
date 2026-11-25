// Spike S4 (task 1.5): verify the configured Gemini model id against models.list.
//
// Run (Node 26, native type stripping, no extra tooling):
//   node scripts/check-gemini-model.ts             real check (needs a key in env)
//   node scripts/check-gemini-model.ts --selftest  offline, uses scripts/spikes/fixtures/
//
// Env (read only; the key value is never printed):
//   AI_MODEL           model id to verify (default gemini-3.8-flash)
//   AI_MODEL_FALLBACK  optional fallback id (no default; see docs/spikes/s4-gemini-model.md)
//   AI_PROVIDER_API_KEY | GEMINI_API_KEY | GOOGLE_API_KEY   first one that is set is used
//
// Exit codes: 0 verified, 2 model missing (fallback chosen or none usable),
//             3 no key (DEFERRED), 4 network/auth/parse error.
//
// Erasable TypeScript only (no enums, no parameter properties) so type stripping works.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const EXIT = { VERIFIED: 0, MODEL_MISSING: 2, NO_KEY: 3, ERROR: 4 } as const;
const MAX_PAGES = 20;

export interface GeminiModel {
  name: string;
  supportedGenerationMethods?: string[];
}

export class CheckError extends Error {
  kind: 'http' | 'network' | 'parse';
  status?: number;
  constructor(kind: 'http' | 'network' | 'parse', message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<{ status: number; text: () => Promise<string> }>;

export function stripPrefix(name: string): string {
  return name.startsWith('models/') ? name.slice('models/'.length) : name;
}

/** Remove the key (and anything that looks like a key param) from text before it is shown. */
export function redact(text: string, key: string): string {
  let out = key ? text.split(key).join('[REDACTED]') : text;
  out = out.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]');
  return out;
}

export function parsePage(body: string): { models: GeminiModel[]; nextPageToken?: string } {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new CheckError('parse', 'models.list returned malformed JSON');
  }
  if (typeof json !== 'object' || json === null) {
    throw new CheckError('parse', 'models.list returned a non-object JSON value');
  }
  const obj = json as { models?: unknown; nextPageToken?: unknown };
  if (obj.models === undefined) return { models: [] };
  if (!Array.isArray(obj.models)) {
    throw new CheckError('parse', 'models.list "models" field is not an array');
  }
  const models: GeminiModel[] = [];
  for (const m of obj.models) {
    if (typeof m === 'object' && m !== null && typeof (m as GeminiModel).name === 'string') {
      const methods = (m as GeminiModel).supportedGenerationMethods;
      models.push({
        name: (m as GeminiModel).name,
        supportedGenerationMethods: Array.isArray(methods)
          ? methods.filter((x): x is string => typeof x === 'string')
          : [],
      });
    }
  }
  const next = typeof obj.nextPageToken === 'string' && obj.nextPageToken ? obj.nextPageToken : undefined;
  return { models, nextPageToken: next };
}

export function describeHttpError(status: number): string {
  if (status === 400) return 'HTTP 400: bad request or invalid API key';
  if (status === 401 || status === 403) return `HTTP ${status}: key rejected or not permitted`;
  if (status === 429) return 'HTTP 429: rate limit or quota exhausted, retry later';
  return `HTTP ${status}: unexpected response`;
}

export async function listAllModels(fetchFn: FetchLike, key: string): Promise<GeminiModel[]> {
  const all: GeminiModel[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${MODELS_URL}?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
    let res: { status: number; text: () => Promise<string> };
    try {
      res = await fetchFn(url, {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      throw new CheckError('network', `network error: ${redact(String((e as Error)?.message ?? e), key)}`);
    }
    const body = await res.text();
    if (res.status < 200 || res.status >= 300) {
      throw new CheckError('http', describeHttpError(res.status), res.status);
    }
    const parsed = parsePage(body);
    all.push(...parsed.models);
    token = parsed.nextPageToken;
    if (!token) return all;
  }
  throw new CheckError('parse', `models.list pagination exceeded ${MAX_PAGES} pages`);
}

export type Selection =
  | { outcome: 'verified'; model: string }
  | { outcome: 'fallback'; model: string; reason: string }
  | { outcome: 'none'; reason: string };

function usability(models: GeminiModel[], id: string): 'ok' | 'absent' | 'no-generateContent' {
  const m = models.find((x) => stripPrefix(x.name) === id);
  if (!m) return 'absent';
  return m.supportedGenerationMethods?.includes('generateContent') ? 'ok' : 'no-generateContent';
}

export function selectModel(models: GeminiModel[], primary: string, fallback?: string): Selection {
  const p = usability(models, primary);
  if (p === 'ok') return { outcome: 'verified', model: primary };
  const reason =
    p === 'absent'
      ? `${primary} is not in models.list`
      : `${primary} does not support generateContent`;
  if (fallback && fallback !== primary) {
    const f = usability(models, fallback);
    if (f === 'ok') return { outcome: 'fallback', model: fallback, reason };
    return {
      outcome: 'none',
      reason: `${reason}; fallback ${fallback} is ${f === 'absent' ? 'not in models.list' : 'without generateContent'}`,
    };
  }
  return { outcome: 'none', reason: `${reason}; no AI_MODEL_FALLBACK configured` };
}

export function readKey(env: Record<string, string | undefined>): string {
  for (const name of ['AI_PROVIDER_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY']) {
    const v = env[name];
    if (v && v.trim()) return v.trim();
  }
  return '';
}

export function exitCodeFor(sel: Selection): number {
  return sel.outcome === 'verified' ? EXIT.VERIFIED : EXIT.MODEL_MISSING;
}

async function runReal(): Promise<number> {
  const model = (process.env.AI_MODEL || '').trim() || DEFAULT_MODEL;
  const fallback = (process.env.AI_MODEL_FALLBACK || '').trim() || undefined;
  const key = readKey(process.env);
  console.log(`check-gemini-model: AI_MODEL=${model} AI_MODEL_FALLBACK=${fallback ?? '(none)'}`);
  if (!key) {
    console.log(
      'DEFERRED: no API key in AI_PROVIDER_API_KEY / GEMINI_API_KEY / GOOGLE_API_KEY. ' +
        'No request was made. AI stays disabled (AI_ENABLED=false); rerun after the owner creates a key (task 25.12).',
    );
    return EXIT.NO_KEY;
  }
  try {
    const models = await listAllModels(fetch as unknown as FetchLike, key);
    console.log(`models.list returned ${models.length} models`);
    const sel = selectModel(models, model, fallback);
    if (sel.outcome === 'verified') {
      console.log(`VERIFIED: ${sel.model} exists and supports generateContent`);
    } else if (sel.outcome === 'fallback') {
      console.log(`MODEL MISSING: ${sel.reason}. Fallback chosen: ${sel.model}. Set AI_MODEL=${sel.model}.`);
    } else {
      console.log(`MODEL MISSING: ${sel.reason}. No usable model; keep AI_ENABLED=false.`);
    }
    return exitCodeFor(sel);
  } catch (e) {
    const err = e as CheckError;
    console.error(`ERROR: ${redact(err.message, key)}`);
    return EXIT.ERROR;
  }
}

// ---------------------------------------------------------------- selftest

function fixture(name: string): string {
  const url = new URL(`./spikes/fixtures/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), 'utf8');
}

function fakeFetch(responses: Array<{ status: number; fixture: string } | 'throw'>): {
  fn: FetchLike;
  urls: string[];
  headers: Array<Record<string, string>>;
} {
  const urls: string[] = [];
  const headers: Array<Record<string, string>> = [];
  let i = 0;
  const fn: FetchLike = async (url, init) => {
    urls.push(url);
    headers.push(init.headers);
    const r = responses[Math.min(i++, responses.length - 1)];
    if (r === 'throw') throw new Error('fetch failed: ECONNREFUSED');
    return { status: r.status, text: async () => fixture(r.fixture) };
  };
  return { fn, urls, headers };
}

async function selftest(): Promise<number> {
  let pass = 0;
  let fail = 0;
  const check = (name: string, cond: boolean, detail = '') => {
    if (cond) pass++;
    else fail++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond || !detail ? '' : ` (${detail})`}`);
  };
  const expectError = async (
    name: string,
    responses: Array<{ status: number; fixture: string } | 'throw'>,
    kind: string,
    status?: number,
  ) => {
    try {
      await listAllModels(fakeFetch(responses).fn, 'TESTKEY');
      check(name, false, 'no error thrown');
    } catch (e) {
      const err = e as CheckError;
      check(name, err.kind === kind && err.status === status, `kind=${err.kind} status=${err.status}`);
    }
  };

  // Pagination: two pages merged, token passed on, key only in header.
  const paged = fakeFetch([
    { status: 200, fixture: 'models-page1.json' },
    { status: 200, fixture: 'models-page2.json' },
  ]);
  const all = await listAllModels(paged.fn, 'TESTKEY');
  check('pagination merges 2 pages (4 models)', all.length === 4, `got ${all.length}`);
  check('second request carries pageToken', paged.urls[1]?.includes('pageToken=page2token') === true);
  check('key sent only in x-goog-api-key header', paged.headers.every((h) => h['x-goog-api-key'] === 'TESTKEY') && paged.urls.every((u) => !u.includes('TESTKEY') && !u.includes('key=')));

  // Selection.
  const s1 = selectModel(all, 'gemini-3.8-flash');
  check('model found on page 2 is verified', s1.outcome === 'verified' && exitCodeFor(s1) === 0);
  check('models/ prefix stripped', stripPrefix('models/gemini-3.8-flash') === 'gemini-3.8-flash' && stripPrefix('x') === 'x');

  const missing = await listAllModels(fakeFetch([{ status: 200, fixture: 'models-missing.json' }]).fn, 'K');
  const s2 = selectModel(missing, 'gemini-3.8-flash', 'gemini-3.6-flash');
  check('absent model with valid fallback -> fallback, exit 2', s2.outcome === 'fallback' && s2.model === 'gemini-3.6-flash' && exitCodeFor(s2) === 2);
  const s3 = selectModel(missing, 'gemini-3.8-flash');
  check('absent model, no fallback -> none, exit 2', s3.outcome === 'none' && exitCodeFor(s3) === 2);
  const s4 = selectModel(missing, 'gemini-3.8-flash', 'gemini-9-flash');
  check('absent model, absent fallback -> none, exit 2', s4.outcome === 'none' && exitCodeFor(s4) === 2);

  const noGen = await listAllModels(fakeFetch([{ status: 200, fixture: 'models-no-generate.json' }]).fn, 'K');
  const s5 = selectModel(noGen, 'gemini-3.8-flash');
  check('model without generateContent is not accepted', s5.outcome === 'none' && /generateContent/.test((s5 as { reason: string }).reason));
  const s6 = selectModel(noGen, 'gemini-3.8-flash', 'gemini-3.6-flash');
  check('model without generateContent -> fallback with generateContent', s6.outcome === 'fallback' && s6.model === 'gemini-3.6-flash');
  const s7 = selectModel(all, 'gemini-3.8-flash-tts-x', 'gemini-3.8-flash');
  check('fallback verified when primary absent', s7.outcome === 'fallback' && s7.model === 'gemini-3.8-flash');

  // Failure handling.
  await expectError('malformed JSON -> parse error', [{ status: 200, fixture: 'models-malformed.txt' }], 'parse');
  await expectError('wrong-shape JSON -> parse error', [{ status: 200, fixture: 'models-wrong-shape.json' }], 'parse');
  await expectError('HTTP 400 -> http error', [{ status: 400, fixture: 'error-400.json' }], 'http', 400);
  await expectError('HTTP 403 -> http error', [{ status: 403, fixture: 'error-403.json' }], 'http', 403);
  await expectError('HTTP 429 -> http error', [{ status: 429, fixture: 'error-429.json' }], 'http', 429);
  await expectError('network failure -> network error', ['throw'], 'network');
  check('HTTP error messages are distinct', new Set([400, 403, 429].map(describeHttpError)).size === 3);

  // Key handling.
  check('readKey returns empty when no env key', readKey({}) === '' && readKey({ GEMINI_API_KEY: '  ' }) === '');
  check('readKey precedence AI_PROVIDER_API_KEY > GEMINI > GOOGLE', readKey({ GOOGLE_API_KEY: 'c', GEMINI_API_KEY: 'b', AI_PROVIDER_API_KEY: 'a' }) === 'a' && readKey({ GOOGLE_API_KEY: 'c', GEMINI_API_KEY: 'b' }) === 'b');
  const k = 'AIza' + 'x'.repeat(30);
  check('redact removes key and key-shaped strings', !redact(`boom ${k} and ZZ`, 'ZZ').includes(k) && !redact('x ZZ y', 'ZZ').includes('ZZ'));

  console.log(`selftest: ${pass} passed, ${fail} failed`);
  return fail === 0 ? 0 : 1;
}

// ---------------------------------------------------------------- main

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const code = process.argv.includes('--selftest') ? await selftest() : await runReal();
  process.exitCode = code;
}
