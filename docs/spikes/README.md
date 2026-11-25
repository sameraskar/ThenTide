# Spike decision log (M0, task 1.6)

Consolidates S1 to S4. Details and evidence stay in the per-spike files. Steering files referenced: `.kiro/steering/product.md`, `.kiro/steering/tech.md`, `.kiro/steering/design-system.md`.

> **No result in this log was measured in the hosted Supabase Edge Runtime.** Every measurement came from plain Deno 2.1.10 on one Windows machine, from Node scripts, or from reading source code. **Local results do not prove hosted compatibility.** Docker is not installed on the owner machine and is not permitted, so nothing ran under `supabase functions serve` or a local Supabase stack. No hosted project was contacted, nothing was deployed, and no Auth setting was changed.

> **SUPERSEDED 2026-11-18: Docker/local-stack run types are not permitted; kept as history.** The S1/S2/S3 CI job drafts (`s1-ci-job.yml`, `s2-ci-job.yml`, `s3-ci-job.yml`) use `supabase start` or `supabase functions serve` and therefore Docker. They are never run, on the owner machine or in CI. Local and CI Edge Runtime runs are not available. The only remaining validation for S1 and S3 is an owner-approved hosted probe deployment (deployed through the Supabase MCP `deploy_edge_function` tool only, project id `yozyuwvodwltxbzujofh`, after the owner's explicit approval; never the CLI and never local Docker; whether MCP deploy handles the S3 `.wasm` assets is UNVERIFIED, so S3 hosted validation may stay blocked). S2 can only be satisfied by an owner-approved isolated test strategy or an owner-approved hosted verification. All stay DEFERRED (see `design.md`, Open Decisions, "Consequences of the no-local-DB / no-Docker decision", and Requirement 23.50). Evidence and run-type lines below are historical.

> **Owner decisions recorded.** All four spikes carry the status "decision accepted by owner; validation deferred". The table in section 1 lists the exact outstanding validations and the milestones they block. The older "Run types executed", "Selected fallback" and "Amendments (NOT applied)" lines in sections 2 to 5 are evidence and history; where they differ from the table in section 1 or from `requirements.md`, the table and the amended specification win.

## 1. Summary

| Spike | Status | Owner decision | Outstanding validation | Blocks |
|---|---|---|---|---|
| S1 SSRF pinning | decision accepted by owner; validation deferred | Manual metadata entry is the TEMPORARY PRODUCTION FALLBACK; `EXTERNAL_FETCH_ENABLED=false` by default (Req 11.25, 11.26); never enable unvalidated external fetching | Owner-approved hosted Edge Runtime probe through MCP `deploy_edge_function` (the CI Edge Runtime run is not permitted: Docker, CLI) | Enabling external fetch: M11 tasks 23.x |
| S2 CAPTCHA | decision accepted by owner; validation deferred | OD9 DECIDED, option A: native Supabase CAPTCHA with Turnstile; token on sign-up, password sign-in, anonymous sign-in, resend or reset (Req 2.21 to 2.23 amended) | Matrix run with the anon key, only through an owner-approved isolated strategy or hosted verification (`s2-ci-job.yml` is SUPERSEDED, it uses Docker); OD10 keys created by the owner | Acceptance of M3 tasks 7.5 and 7.9 |
| S3 Image decode | decision accepted by owner; validation deferred | OD11 DECIDED as design direction: Alternative A (client re-encode, server decode-to-validate and structural sanitize, no server re-encode, 4,194,304 pixel cap); `MEDIA_UPLOADS_ENABLED=false` by default, `TT_MEDIA_UNAVAILABLE` (Req 4.8, 4.21, 4.25, 4.26) | Implementation, security tests (Req 23.48), owner-approved hosted Edge Runtime validation | Enabling uploads: M5 tasks 11.x |
| S4 Gemini model | decision accepted by owner; validation deferred | `AI_ENABLED=false` accepted as the temporary MVP configuration; seeded AI demo content labelled as demo data; `AI_MODEL` and `AI_MODEL_FALLBACK` configurable; no key, no live call, no private capsule content to the free-tier provider | Live `models.list` check after the owner creates a key (OD8, PENDING, no longer blocks the MVP) | Task 25.12 only |

## 1a. Decision register (2026-11-18)

Same register as `design.md`, Open Decisions, "Decision register". OD numbers and descriptions are unchanged; none is invented.

| Item | Status | Decision or recommendation | Blocks |
|---|---|---|---|
| S1 SSRF | DEFERRED | Manual metadata entry is the production fallback. `EXTERNAL_FETCH_ENABLED=false` until a hosted Edge Runtime validation passes (owner-approved hosted probe through the Supabase MCP) | Tasks 23.x enablement |
| S2 CAPTCHA | Decided, matrix DEFERRED | Turnstile through native Supabase CAPTCHA for sign-up, password sign-in, anonymous sign-in and resend or reset. The matrix cannot run without a test environment. Enabling CAPTCHA in hosted Auth settings is a separate owner-approved hosted change (task 7.9). No key is invented | Tasks 7.5 and 7.9 acceptance |
| S3 images | Direction decided (OD11), validation DEFERRED | Alternative A; `MEDIA_UPLOADS_ENABLED=false`; hosted validation DEFERRED; MCP deploy of `.wasm` assets UNVERIFIED | Tasks 11.x enablement |
| S4 Gemini | Accepted as disabled | `AI_ENABLED=false`; `gemini-3.8-flash` documented as stable, unverified against a live `models.list` until a key exists | Task 25.12 only |
| OD5 hosting | OPEN (owner) | Decide at M18. Next.js needs a Node host; Vercel after a terms check is simplest, Cloudflare via OpenNext the alternative. No hosting resource created | Tasks 37.x |
| OD6 licence | OPEN (owner) | MIT proposed. No LICENSE file | Task 37.5 |
| OD8 Gemini key | OPEN (owner) | Not needed while AI is disabled | Task 25.12 only |
| OD9 CAPTCHA option | DECIDED (a) | See S2 | See S2 |
| OD10 Turnstile keys | OPEN (owner) | Needed before M3 task 7.9 acceptance | CAPTCHA enablement only |
| OD11 image decode | DECIDED as direction | See S3 | See S3 |
| OD12 AI limits | RESOLVED WITH DEFAULTS | 200 global and 20 per User per day, environment-configurable; re-check against the AI Studio quota when OD8 is resolved | None |
| OD13 browser tests | DEFERRED | No browser tooling now; later prefer option (b), static checks plus a manual device check; revisit at the testing phase | Tasks 3.10, 9.15, 29.6, 33.4, 33.5 |
| Database test strategy (task 5.3) | DEFERRED | Keep DEFERRED; rely on careful owner review of each migration plus MCP `get_advisors`; revisit an owner-created disposable hosted test project before hardening (M17) if machine-verified RLS is wanted | Database tests |
| `pg_net` | Not needed, not installed | The `due-worker` invokes the `ai-worker`; adding any extension later needs a demonstrated requirement and the owner's explicit approval | None |
| `lucide-react@1.74.0` exception | Kept unchanged | Review before the next owner-approved dependency update | None |
| Playwright residue (about 18 MB) | Temporary | Removed by the next owner-approved clean `pnpm install` | None |
| M1 heavy validation | DEFERRED | `pnpm build`, full Vitest suite, `pnpm lint`, `pnpm typecheck` not run. A single-file ESLint run hung for more than 2 minutes during task 5.1; investigate only with owner permission | None |
| First migration (task 5.4) | Applied 2026-11-18 (hosted version `20261118111838`); advisors: 2 pre-existing WARN on `public.rls_auto_enable` outstanding | No new extension needed; applying it (task 5.14) needs the owner's explicit approval of that particular migration | Database work |

## 2. S1: SSRF IP-pinning (task 1.2)

Detail: `docs/spikes/s1-ssrf-pinning.md`.

- **Run types executed:** LOCAL-DENO (done). LOCAL-EDGE-RUNTIME: not run (no Docker). CI-EDGE-RUNTIME: draft `docs/spikes/s1-ci-job.yml`, not run. HOSTED: deferred.
- **Environment:** Windows 11 Pro; Deno 2.1.10 (V8 13.0.245.12), portable in `%TEMP%\deno-spike`; Supabase CLI 3.2.0 (not used for the run); Node v26.13.0; pnpm 12.16.1. Deno 2.1.x chosen because hosted regions are documented as "Deno 2.1 compatible".
- **Status:** DEFERRED-PARTIAL. Decision (a) works in plain Deno. Hosted unverified.
- **Evidence:** 23 of 23 Deno tests passed (classifier and loopback behaviour, about 15 s) and 7 of 7 live TLS tests passed (`tls_live_test.ts`). `Deno.connect`, `Deno.startTls`, `Deno.resolveDns` all present. Real pinned GET to `example.com` returned 200 with one resolve and one dialed IP. Wrong-hostname, expired, self-signed and untrusted-root hosts (`*.badssl.com`) were rejected. An SNI-only host answered only with its hostname. DoH returned the same A set as native DNS. Redirect cap (3), 10 s deadline (measured about 10,017 to 10,027 ms), 2 MiB cap and rebinding protection all passed.
- **Selected fallback:** (c) `fetch-source-metadata` returns `metadata_unavailable` with `manualEntry: true` and makes no outbound connection until a hosted probe passes. Pinning is never weakened to plain `fetch()`.
- **Later tasks affected:** 23.2 (SSRF modules; reuse `classifier.ts`, `pinned_client.ts`; `capabilities.ts` decides a, b or c), 23.3 (pinned client), 23.4 (`fetch-source-metadata`), 23.5 and 23.6 (Properties 17 to 19), 23.8 (metadata-unavailable UI), 24 (checkpoint M11, satisfiable under either outcome). Spike folder cleanup when 23.x lands (the S1 file mentions task 38 as the alternative).
- **Proposed amendments (NOT applied):** requirements.md none. design.md optional: state that all of `::/96` is prohibited, add `64:ff9b:1::/48`, require the hosted probe to record `Deno.version.deno`.
- **Outstanding gates:** owner-approved hosted probe deploy through MCP `deploy_edge_function` (confirm the ref through MCP `list_projects`, deploy, call once, delete on the owner's instruction). (SUPERSEDED 2026-11-18: moving `s1-ci-job.yml` into `.github/workflows` is not permitted, it uses Docker; no local or CI Edge Runtime check.)

## 3. S2: Turnstile CAPTCHA vs password sign-in (task 1.3)

Detail: `docs/spikes/s2-captcha.md`.

- **Run types executed:** none at runtime. Source analysis of GoTrue (`supabase/auth` commit `387e91f`) and auth-js. Matrix script `scripts/spikes/s2-captcha-matrix.ts` and draft job `docs/spikes/s2-ci-job.yml` exist, not run.
- **Environment:** Windows 11 Pro; Node v26.13.0; pnpm 12.16.1; Supabase CLI 3.2.0. No Docker, Go, PostgreSQL or Deno on PATH. Hosted project not linked or contacted.
- **Status:** DEFERRED-TO-CI (still a required spike, not skipped).
- **Evidence (source reading, not measured):** `verifyCaptcha` guards `/signup` (email sign-up and anonymous sign-in share it), `/token?grant_type=password`, `/recover`, `/resend`, `/otp`, `/magiclink`. Only `pkce`, `refresh_token`, `id_token` grants are exempt. The service-role key bypasses it. The setting is project-wide. Therefore **password sign-in is expected to be gated, which conflicts with Req 2.23** and the second half of 2.46.
- **Selected fallback (interim):** keep CAPTCHA disabled on the dev project, keep anonymous sign-ins off in the hosted project, rely on rate limits, the 200 sandbox cap and expired-anonymous cleanup. The client passes `captchaToken` through one argument so either OD9 outcome is a config change.
- **Later tasks affected:** 7.5 (widget and wiring; updated by the OD9 decision: password sign-in now sends a token), 7.8 (captcha integration test; use the anon key, not the service role), 7.9 (owner gate; record OD9 first), and the anonymous-account cleanup tasks 17.2, 17.3 and 17.7 (Req 20.34), which carry the interim mitigation.
- **Amendments (now APPLIED per OD9; Req 2.21 to 2.23, 23.46):** requirements.md 2.23 and 2.46 (option A wording is in `s2-captcha.md` section 6; option B also changes 2.21). design.md decision row "CAPTCHA" and Limitation L6. tasks.md 7.5 and 7.8.
- **Outstanding gates:** OD9, OD10 (below). (SUPERSEDED 2026-11-18: `s2-ci-job.yml` uses Docker and is never run.) The matrix can only be run through an owner-approved isolated strategy or hosted verification, then pasted into `s2-captcha.md` section 3. Any hosted Auth change needs owner approval and project-ref confirmation (7.9).

## 4. S3: Edge image decoding (task 1.4)

Detail: `docs/spikes/s3-image-decode.md`; raw results `s3-results-default.json`, `s3-results-fast.json`, `s3-results-sanitize.json`.

- **Run types executed:** LOCAL-DENO benchmark only (BENCHMARK, not ENFORCEMENT of the hosted limits). Local Edge Runtime not run. Draft `docs/spikes/s3-ci-job.yml`, not run. HOSTED deferred.
- **Environment:** Windows 11 Pro; Intel i5-2400 (2011, no AVX2), 8 GB; Deno 2.1.10; `@jsquash/jpeg@1.6.0`, `@jsquash/png@3.1.1`, `@jsquash/webp@1.5.0`. 17 Deno tests passed.
- **Status:** DEFERRED-PARTIAL, decision (b).
- **Evidence:** Full decode and re-encode at 2,048 x 2,048 used about 5.1 s CPU (JPEG, max entropy), 6.0 s (noisier JPEG) and 2.5 s (WebP) against the documented 2 s CPU limit. PNG screenshots fit (about 0.25 s). Peak memory about 200 MiB against 256 MB (thin margin). Resizing large inputs server-side is not viable (12 MP already above 256 MiB). Header-based rejection of bombs, wrong MIME, HEIC, GIF and corrupt files worked with zero decoder calls for bombs. Alternative A (decode-to-validate plus structural sanitize) used 0.16 to 0.66 s CPU and 118 MiB peak, with metadata and trailers removed. Findings: EXIF orientation and ICC are lost on server re-encode. The design's "0.3 to 1.0 s" estimate is not supported. CPU figures come from a slow machine and the hosted speed-up is unknown.
- **Selected fallback:** fail closed. `finalize-media` returns `TT_MEDIA_UNAVAILABLE`, photo contributions are disabled, every other feature keeps working. Image constraints are never silently bypassed.
- **Later tasks affected:** 11.1 (buckets and finalize functions), 11.2 (shared image module), 11.3 (`finalize-media`), 11.5 (client picker; canvas re-encode becomes mandatory under alternative A), tasks that depend on photo contributions, and Property 37 (11.6, optional). Spike folder cleanup after 11.2.
- **Amendments (now APPLIED per OD11 direction; see requirements.md Req 4.8, 4.21, 4.25, 4.26 and design 5a):** Req 4.21 (validate and sanitize instead of re-encode, if OD11 A is approved), pixel-count and decoded-size rule, Req 4.8 mandatory client re-encode, rejection of animated WebP and non-JPEG/PNG/WebP, orientation not 1. design.md section 5a (steps 4 and 5, feasibility paragraph with measured figures, codec pins).
- **Outstanding gates:** OD11, hosted probe deploy (the old plan used Docker bundling, which is not permitted since 2026-11-18, so the deployment method needs owner agreement; JWT verification on). The Docker/CI run of `s3-ci-job.yml` is SUPERSEDED and never run.

## 5. S4: Gemini model id (task 1.5)

Detail: `docs/spikes/s4-gemini-model.md`.

- **Run types executed:** offline selftest (21 of 21 passed) and one key-less run (exit 3, no request sent). No live `models.list`. Documentation check against Google's catalogue, pricing and terms pages.
- **Environment:** Windows 11 Pro; Node v26.13.0 (runs `scripts/check-gemini-model.ts` natively); no key variable set.
- **Status:** DEFERRED (no key). Model id not in doubt: `gemini-3.8-flash` is listed as stable and free of charge on the free tier.
- **Evidence:** Free tier content is used to improve Google products, so `allows_private_content = false` is confirmed. Search grounding is not available on the free tier, consistent with Req 12.29. Per-model free-tier RPM/RPD are not public; read them in AI Studio.
- **Selected fallback:** model id stays in `AI_MODEL`; `AI_MODEL_FALLBACK=gemini-3.6-flash` recommended; `AI_ENABLED=false`; demo uses owner-seeded content (`is_demo_content = true`); M12 is built against `RecordingProvider`.
- **Later tasks affected:** 25.2 (provider; reuse the selection logic), 25.11 (seed script), 25.12 (owner gate; rerun the check), 26 (checkpoint M12; AI-disabled path must work), AI limits (OD12).
- **Proposed amendments (NOT applied):** requirements.md none. design.md "Gemini model id" note (use the official finding), record the fallback id, free-tier limit note, optional Gemini 4 remark. `.env.example` placeholder for `AI_MODEL_FALLBACK`.
- **Outstanding gates:** OD8 (free-tier key, no billing), OD12 (limits), confirm billing stays disabled.

## 6. Owner decisions and gates

| Id | Item | Status | Needed by |
|---|---|---|---|
| **OD8** | Create a Gemini free-tier key without billing, run `scripts/check-gemini-model.ts` | **PENDING** (no longer blocks the MVP; `AI_ENABLED=false` accepted) | 25.12 only |
| **OD9** | Turnstile on password sign-in (option A) or Edge Function verification with GoTrue CAPTCHA off (option B) | **DECIDED: option A.** Native Supabase CAPTCHA with Turnstile; Req 2.21 to 2.23 amended. Outstanding: S2 matrix (DEFERRED; no CI or local stack) | 7.5, 7.9 acceptance |
| **OD10** | Create the Cloudflare Turnstile widget and keys (site key to `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, secret only in Supabase) | **PENDING** | 7.9 |
| **OD11** | Image alternative A (client re-encode plus server validate and sanitize; Req 4.21 reworded) or keep photos disabled | **DECIDED (direction): Alternative A.** Uploads stay disabled until implementation, security tests and hosted validation | enabling uploads, 11.x |
| Hosted probe, S1 | Owner-approved deploy of `ssrf-probe` to the dev project, project ref confirmed | Not requested | before production fetch is enabled |
| Hosted probe, S3 | Owner-approved deploy of `image-probe` to the dev project (method without local Docker, to be agreed) | Not requested | only if full re-encode is to be reconsidered |
| CI drafts | `s1-ci-job.yml`, `s2-ci-job.yml`, `s3-ci-job.yml` | SUPERSEDED 2026-11-18 (Docker not permitted), never run | none |
| Docker/CI runs | S2 CAPTCHA matrix, S1 and S3 under local Edge Runtime | Not available (Docker not permitted); DEFERRED | owner-approved isolated strategy (S2) or hosted probe (S1, S3) |
| OD12 | AI daily limits after reading AI Studio quota | PENDING | 25.12 |



## 7. M1 readiness

**The owner accepted the deferrals of S1 to S4 together with their fallbacks.** Condition (a) of the task 1.6 gate is therefore met. Accepted deferral means the recorded outcome and fallback decision exist; it does not mean the validations passed.

| Condition | State |
|---|---|
| (a) S1 to S4 each have a recorded outcome, or an owner-accepted DEFERRED status with an accepted fallback | **Met.** Owner accepted: S1 manual metadata entry as temporary production fallback; S2 native CAPTCHA with Turnstile on all four flows (OD9 decided); S3 Alternative A as design direction with uploads disabled (OD11 decided); S4 `AI_ENABLED=false` with labelled demo content |
| (b) Task 1.6 consolidated in `docs/spikes/README.md` and `.kiro/steering/tech.md` | Both files are written and updated with the owner decisions. The task 1.6 marker is managed by the orchestrator |
| (c) Checkpoint task 2 passed | Not run here. Its text now states that owner-accepted deferrals satisfy the recorded-outcome check while the hosted, CI and live validations remain outstanding gates |

Items that do not block M1: OD8, OD10, OD12, the hosted probes, the S2 CI matrix and the live Gemini check. They block only the tasks named in the section 1 table.

## 8. Status update and dependency review items

- Checkpoint task 2 is complete with the accepted deferrals above. M1 is partially implemented (tasks 3.1 to 3.9, 3.11 and optional 3.4 done; 3.10 deferred; checkpoint task 4 open). The existing Next.js scaffold is kept; the Expo backup is not restored.
- Every outstanding validation in section 1 (S1 hosted Edge Runtime, S2 CI CAPTCHA matrix, S3 implementation, security tests and hosted validation, S4 live check) stays DEFERRED and is not validated. Also still open: OD8, OD10, OD12, OD13 (browser-level test tooling for Requirements 23.15 and 23.49), OD5 (hosting), OD6 (licence). Safeguards in force: `AI_ENABLED=false`, `MEDIA_UPLOADS_ENABLED=false` (`TT_MEDIA_UNAVAILABLE`), `EXTERNAL_FETCH_ENABLED=false`, no hosted Supabase changes without approval, no secrets, no deployment, no LICENSE without approval.
- Dependency review item: `pnpm-workspace.yaml` has a `minimumReleaseAgeExclude` entry for `lucide-react@1.74.0` (the pnpm release-age gate blocked a package published that day). It stays unchanged and needs owner review before any future dependency update.
- Playwright is not a project dependency. About 18 MB of Playwright 1.65.1 packages remain in local `node_modules` as temporary, git-ignored residue of an interrupted install; the next owner-approved clean `pnpm install` removes them.
