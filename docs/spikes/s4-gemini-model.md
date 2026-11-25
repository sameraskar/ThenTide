# Spike S4: Gemini model-id check (task 1.5)

Requirements: 12.25 to 12.29, 28.11 to 28.13. Design: "AI architecture".

**Owner decision (recorded): decision accepted by owner; validation deferred.** `AI_ENABLED=false` is accepted as the temporary MVP configuration. Seeded AI demonstration content is labelled as demo data. The model stays configurable (`AI_MODEL`, `AI_MODEL_FALLBACK`). No API key is created, no live call is made, and no private capsule content goes to the free-tier provider. OD8 stays PENDING (key creation and live `models.list` verification) but no longer blocks the MVP. **Outstanding:** the live API verification; it blocks only task 25.12.

## Status

| Check | Result |
|---|---|
| Live `models.list` check | **DEFERRED** (no API key; the owner has not created one, OD8). Script exit code 3, no request sent. |
| Documentation check | **Google's official model catalogue ([ai.google.dev/gemini-api/docs/models](https://ai.google.dev/gemini-api/docs/models)) lists `gemini-3.8-flash` as a STABLE model.** The pricing page lists it as free of charge on the free tier. |
| Script selftest | **PASS** (21 of 21, offline fixtures) |

**Overall S4 status: DEFERRED (no key).** The model id itself is not in doubt. What remains is account-specific, and is verified only after the owner provides a key (task 25.12):

- the API key works;
- `generateContent` is listed for the model in the account's `models.list`;
- the actual account/project quota (RPM, TPM, RPD) shown in AI Studio;
- free-tier availability for that project;
- no paid billing is needed.

The model stays configurable through `AI_MODEL`, with `AI_MODEL_FALLBACK` as the second choice.

## Environment

| Item | Value |
|---|---|
| OS | Windows 11 Pro, PowerShell |
| Node | v26.13.0 (runs `.ts` natively through type stripping, no flag needed) |
| pnpm | 12.16.1 |
| Docker, Deno | not installed (not needed for this spike) |
| Key variables present | none of `AI_PROVIDER_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` is set (existence checked only, values never printed) |
| Documentation read | 2026-11-17 (system date of the run machine) |

## Script

`scripts/check-gemini-model.ts`, erasable TypeScript run directly by Node 26. No dependencies, no build step. Fixtures in `scripts/spikes/fixtures/`.

- Reads `AI_MODEL` (default `gemini-3.8-flash`) and `AI_MODEL_FALLBACK` (no default).
- Reads the key from env only: `AI_PROVIDER_API_KEY`, then `GEMINI_API_KEY`, then `GOOGLE_API_KEY` (`AI_PROVIDER_API_KEY` is the secret name used by task 25.12).
- Calls `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000[&pageToken=...]` with the key in the `x-goog-api-key` header only (never in the URL), 15 s timeout, up to 20 pages.
- Strips the `models/` prefix, requires `generateContent` in `supportedGenerationMethods`, then tries the fallback id.
- Error text passes through a redactor that removes the key and any `AIza...` shaped string.

| Exit code | Meaning |
|---|---|
| 0 | `AI_MODEL` verified |
| 2 | model missing or without `generateContent`; fallback chosen, or none usable |
| 3 | no key: DEFERRED, no request sent |
| 4 | network, HTTP (400/403/429/other) or malformed-response error |
| 1 | selftest failure only |

Fixtures are hand-written to the documented `models.list` response shape (`models[].name`, `supportedGenerationMethods`, 
extPageToken`). They are not recordings of a live response, because no key exists. The offline test therefore proves the parsing and selection logic, not Google's actual list.

## Evidence

### Selftest (
ode scripts/check-gemini-model.ts --selftest`, exit 0)

```
PASS  pagination merges 2 pages (4 models)
PASS  second request carries pageToken
PASS  key sent only in x-goog-api-key header
PASS  model found on page 2 is verified
PASS  models/ prefix stripped
PASS  absent model with valid fallback -> fallback, exit 2
PASS  absent model, no fallback -> none, exit 2
PASS  absent model, absent fallback -> none, exit 2
PASS  model without generateContent is not accepted
PASS  model without generateContent -> fallback with generateContent
PASS  fallback verified when primary absent
PASS  malformed JSON -> parse error
PASS  wrong-shape JSON -> parse error
PASS  HTTP 400 -> http error
PASS  HTTP 403 -> http error
PASS  HTTP 429 -> http error
PASS  network failure -> network error
PASS  HTTP error messages are distinct
PASS  readKey returns empty when no env key
PASS  readKey precedence AI_PROVIDER_API_KEY > GEMINI > GOOGLE
PASS  redact removes key and key-shaped strings
selftest: 21 passed, 0 failed
```

### Real run without a key (
ode scripts/check-gemini-model.ts`, exit 3)

```
check-gemini-model: AI_MODEL=gemini-3.8-flash AI_MODEL_FALLBACK=(none)
DEFERRED: no API key in AI_PROVIDER_API_KEY / GEMINI_API_KEY / GOOGLE_API_KEY. No request was made. AI stays disabled (AI_ENABLED=false); rerun after the owner creates a key (task 25.12).
```

### Failure conditions tested

Model absent, model without `generateContent`, absent fallback, pagination across two pages, malformed JSON, wrong-shape JSON, HTTP 400, 403, 429, network failure, missing key. Not tested live: real 400/403/429 bodies from Google, and the real list.

## Official documentation findings

Sources (all Google, fetched this session; ai.google.dev URLs redirect to aistudio.google.com/docs):

- Models: <https://ai.google.dev/gemini-api/docs/models>
- Model page: <https://aistudio.google.com/docs/models/gemini-3.8-flash>
- Pricing: <https://ai.google.dev/gemini-api/docs/pricing>
- Rate limits: <https://ai.google.dev/gemini-api/docs/rate-limits>
- Terms: <https://ai.google.dev/gemini-api/terms>

| Question | Finding |
|---|---|
| Is `gemini-3.8-flash` documented? | Yes. Listed under Gemini 3 with the stable code `gemini-3.8-flash`; the model page describes it as the most intelligent Flash model (latest update September 2026). The models page also calls it the "previous-generation" Flash in one card, because the Gemini 4 family (`gemini-4-carbon`, `-argon`, `-hydrogen`) now exists. |
| Current Flash-class ids | `gemini-3.8-flash`, `gemini-3.6-flash` (stable), `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` (stable), `gemini-3-flash-preview` (preview). `gemini-2.5-flash` is deprecated (routes to `gemini-3.5-flash-lite` on 1 December 2026). `gemini-2.0-flash` is shut down. |
| Free tier for `gemini-3.8-flash` | Pricing page lists input and output (including thinking tokens) as "Free of charge" on the Free tier. Gemini 4 Carbon and Argon are stated as not available on the free tier. |
| Free-tier rate limits | The docs publish no per-model numbers. They state limits are per project (RPM, TPM, RPD), RPD resets at midnight Pacific, free-tier limits are shown in AI Studio, and "specified rate limits are not guaranteed". The actual RPM/RPD for `gemini-3.8-flash` are therefore unknown until the owner views them in AI Studio (<https://aistudio.google.com/rate-limit>). Plan on small limits; the app already enforces its own daily caps (Req 12.26) and treats 429 as "unavailable" (Req 12.27). |
| Google Search grounding on free tier | **Not available.** The pricing table shows "Not available" for the Free tier and paid use at 5,000 free requests per month, then $14 per 1,000. This matches Req 12.29 (no search grounding), so the design stays valid. |
| `generateContent` support | The model page does not list API methods. This must come from `models.list` (the deferred live check). |
| Free-tier data use | Confirmed (see below). |

### Owner privacy claim: verified

The pricing page lists "Content used to improve our products" for the Free tier and "Content **not** used" for the Paid tier. The terms ("Unpaid Services", "How Google Uses Your Data") say that Google uses submitted content and responses to provide, improve and develop its products, that human reviewers may read, annotate and process API input and output, and carry the bold warning: "Do not submit sensitive, confidential, or personal information to the Unpaid Services." The data is disconnected from the account, API key and Cloud project before review. The same terms state that in the EEA, Switzerland and the UK the paid-service data terms apply even to unpaid quota (a regional exception; the product still treats the free tier as non-private everywhere).

So `allows_private_content = false` is correct and no capsule content may be sent. Requirement 12.13 (the app discloses this) is consistent with Google's text.

## Decision

1. **Model id stays an environment variable.** `AI_MODEL` (default `gemini-3.8-flash`) and `AI_MODEL_FALLBACK`. Nothing is hard-coded in application logic; the default lives only in config and in this script.
2. **Documentation status of `gemini-3.8-flash`: listed as a stable model in Google's official catalogue** (<https://ai.google.dev/gemini-api/docs/models>). Account-level availability (key, `generateContent`, quota, free tier) is verified only after the key check runs.
3. **Recommended `AI_MODEL_FALLBACK`: `gemini-3.6-flash`** (documented stable Flash, free of charge). A cheaper second choice is `gemini-3.5-flash-lite`. Reason: both are stable and free; the preview id `gemini-3-flash-preview` is excluded because previews have tighter limits and short deprecation notice.
4. **`AI_ENABLED=false` by default** until the owner creates a free-tier key without billing (gate 25.12). With AI disabled no job is queued and every non-AI feature works (Req 12.28).
5. **The demo uses owner-seeded AI content** (`is_demo_content = true`, task 25.11). The Showcase_Demo works with no live provider.
6. **Private content is never sent.** Provider flag `allows_private_content = false`; the worker sends only public Event_Room records, Source_Cards and owner-seeded demo content (Req 28.11 to 28.13). The Gemini provider refuses `AI_ALLOWS_PRIVATE_CONTENT=true`.
7. **No search grounding tool** is configured (unavailable on free tier; Req 12.29).
8. AI model selection does not block development: M12 can be built and tested against `RecordingProvider`.

## Amendments to requirements and design

No change to requirements. Suggested edits to `design.md` (not applied by this task):

1. Design note at line 59 ("Gemini model id"): replace the "third-party reports" wording with the official finding above. `gemini-3.8-flash` is on Google's official model list as a stable id, free of charge on the free tier. Keep the caveat "account availability verified only after the key check (25.12)".
2. Record `gemini-3.6-flash` as the recommended `AI_MODEL_FALLBACK` in the AI architecture section and `.env.example` (task 1.6 or the env task, as a placeholder value only).
3. Note that free-tier per-model RPM/RPD are not in the public docs and must be read in AI Studio at gate 25.12 to set OD12 limits.
4. Optional: `gemini-3.8-flash` is no longer the newest Flash family (Gemini 4 exists), so the default may be revisited later. This is not needed for the MVP, and Gemini 4 Carbon/Argon are not free.
5. Task 25.2: the provider's `models.list` check should reuse the selection logic from this script (same exit/outcome semantics), and treat a missing model without a usable fallback as "AI unavailable", not an error.

## Command for the owner (later, task 25.12)

PowerShell, key typed into the session only, never into a file or the chat:

```powershell
$env:AI_PROVIDER_API_KEY = Read-Host "Gemini key"   # use a free-tier key from a project with no billing
$env:AI_MODEL = "gemini-3.8-flash"
$env:AI_MODEL_FALLBACK = "gemini-3.6-flash"
node scripts/check-gemini-model.ts
echo "exit=$LASTEXITCODE"
Remove-Item Env:AI_PROVIDER_API_KEY
```

Expected: exit 0 and `VERIFIED: gemini-3.8-flash ...`. Exit 2 means the model is not available to that account; set `AI_MODEL` to the printed fallback. Then record the result and the AI Studio rate limits in this file.

## Outstanding owner gates

- OD8 / 25.12: create a free-tier key without billing; run the command above.
- OD12: set AI daily limits after reading the real free-tier limits in AI Studio.
- Confirm that billing stays disabled on the Google project (free tier terms depend on it).
