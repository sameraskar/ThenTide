# Spike S2: Turnstile CAPTCHA vs password sign-in (task 1.3)

> **SUPERSEDED 2026-11-18: Docker/local-stack run types are not permitted; kept as history.** Any statement below that delegates a run to CI, a Docker runner, `supabase start` or `supabase functions serve` no longer applies. Local and CI Edge Runtime runs are not available. The only remaining validation is an owner-approved hosted probe (S1, S3) or an owner-approved isolated test strategy or hosted verification (S2). All stay DEFERRED and are never reported as passed (Requirement 23.50).

**Status: DEFERRED-TO-CI (required spike, not skipped). Runtime matrix not run. Source analysis: CONFLICT with Req 2.23 expected.**

**Owner decision (recorded): OD9 DECIDED, option A. Decision accepted by owner; validation deferred.** Native Supabase CAPTCHA with Cloudflare Turnstile. Flows that require a `captchaToken`: sign-up, password sign-in, anonymous sign-in, and verification resend or password reset where implemented (GoTrue also gates `/recover`, `/resend`, `/magiclink`, `/otp`). Session refresh and service-role calls are exempt, so every test must use the anon key. Req 2.21 to 2.23 and 23.46 were amended. **Outstanding:** the CI matrix (`docs/spikes/s2-ci-job.yml`) has NOT run and is not claimed as passed; it blocks acceptance of tasks 7.5 and 7.9 (M3). OD10 (Turnstile keys) is still to be created by the owner. No hosted Auth setting was changed.

**OD9 is DECIDED by the owner (option A, see the owner decision above).** The recommendation in this report was: the simplest native Supabase solution, i.e. add Turnstile to the password sign-in form and amend Req 2.23 by owner decision. Alternative preserved: independent Edge Function Turnstile verification with GoTrue CAPTCHA off (section 6, option B).

**No hosted or shared Auth configuration was changed.** The hosted project was not contacted, `supabase/config.toml` was not edited, and CAPTCHA and anonymous sign-ins were not enabled anywhere.

Supabase's current CAPTCHA documentation (source 1) covers sign-in, sign-up and password-reset, which agrees with the source reading below that `signInWithPassword` is gated when CAPTCHA protection is on.

Requirements: 2.21, 2.22, 2.23, 2.46. Design: decision row "CAPTCHA", Limitation L6, "CAPTCHA and anonymous account cleanup".

## 1. Environment

| Item | Value |
|---|---|
| OS / Node / pnpm / Supabase CLI | Windows 11 Pro; Node v26.13.0; pnpm 12.16.1; Supabase CLI 3.2.0 (see `environment.md`) |
| Docker, Go, PostgreSQL, Deno | none on PATH (checked with `Get-Command`) |
| Hosted Supabase project | not linked, not contacted, no command run against it |
| GoTrue source read | `supabase/auth` commit `387e91f37e00b64b9060352988066bbb685f6e45` (master, latest release tag seen: v2.198.0) |
| supabase-js client source read | `supabase/auth-js` master, `src/GoTrueClient.ts` |

## 2. Why no runtime run

GoTrue needs PostgreSQL. `supabase/auth` publishes no prebuilt Windows binary (releases are container images). A real run without Docker would need a Go toolchain, a build of GoTrue, a portable PostgreSQL, and Supabase's auth schema migrations, all installed on the owner's machine. That is not "reasonable effort and safe", so it was not forced. Nothing was installed.

Deliverables for the deferred run:
- `scripts/spikes/s2-captcha-matrix.ts`: refuses non-local hosts, reads keys from env only, prints a results table, exits 1 if a result differs from the source expectation.
- `docs/spikes/s2-ci-job.yml`: draft workflow (not in `.github/workflows`). Runs three stacks (`off`, `pass`, `fail`) with a spike-only config copy in a temp `--workdir`; the shared `supabase/config.toml` is never edited. Uses only Cloudflare's public dummy secrets, no repository secrets.

## 3. Expected matrix (expected from source, unverified at runtime)

Required matrix rows (each run in mode `off`, `pass`, `fail`; status of every cell: **DEFERRED-TO-CI**, expected values from source):

| Call | captchaToken | `off` | `pass` (Turnstile always-pass secret) | `fail` (always-fail secret) | Runtime status |
|---|---|---|---|---|---|
| `signUp` | none | ok | `captcha_failed` | `captcha_failed` | DEFERRED-TO-CI |
| `signUp` | dummy token | ok | ok | `captcha_failed` | DEFERRED-TO-CI |
| `signInAnonymously` | none | ok | `captcha_failed` | `captcha_failed` | DEFERRED-TO-CI |
| `signInAnonymously` | dummy token | ok | ok | `captcha_failed` | DEFERRED-TO-CI |
| `signInWithPassword` | none | ok | `captcha_failed` (conflicts with Req 2.23) | `captcha_failed` | DEFERRED-TO-CI |
| `signInWithPassword` | dummy token | ok | ok | `captcha_failed` | DEFERRED-TO-CI |

These are rows A, B and C (with `N` = no token, `T` = token) in `scripts/spikes/s2-captcha-matrix.ts`. Row D (`resetPasswordForEmail`) is added for recovery.

CAPTCHA enabled, any provider, request made with the **anon** key. `captcha_failed` = HTTP 400, `error_code: captcha_failed`, no user and no session created.

| # | Client call | GoTrue request | Without token | With valid token | Req 2.21-2.23 wants |
|---|---|---|---|---|---|
| A | `signUp({email,password})` | `POST /signup` | `captcha_failed` | success | gated (2.21) OK |
| B | `signInAnonymously()` | `POST /signup` (empty email and phone) | `captcha_failed` | success | gated (2.21) OK |
| C | `signInWithPassword()` | `POST /token?grant_type=password` | `captcha_failed` | success | NOT gated (2.23). **CONFLICT** |
| D | `resetPasswordForEmail()` | `POST /recover` | `captcha_failed` | success | not specified |
| (other) | `signInWithOtp`, `resend` | `POST /otp`, `/resend`, `/magiclink` | `captcha_failed` | success | not specified |
| E | session refresh | `POST /token?grant_type=refresh_token` | success (exempt) | success | n/a, must stay ungated |
| F | PKCE, ID-token grants | `POST /token?grant_type=pkce` / `id_token` | success (exempt) | success | n/a |
| G | any call with the service-role key | same | success (admin bypass) | success | tests must use the anon key |

With the Cloudflare always-fail secret, A, B, C, D fail with `captcha_failed` even with a token. With the always-pass secret, any non-empty token is accepted by GoTrue's request flow (the dummy token is `XXXX.DUMMY.TOKEN.XXXX`).

Validation of config: if `enabled` is true and the secret is empty or the provider is not `hcaptcha`/`turnstile`, GoTrue's `CaptchaConfiguration.Validate()` fails and a running instance keeps its previous (possibly disabled) config. A hosted project can therefore show "enabled" in the API while not enforcing (see source 7).

Runtime result: **not measured**. Replace this section with the output of an owner-approved isolated or hosted run when one exists (the CI job draft is SUPERSEDED and never run).

## 4. Source evidence

GoTrue at commit `387e91f` (raw files under `https://raw.githubusercontent.com/supabase/auth/387e91f37e00b64b9060352988066bbb685f6e45/`):

| File:line | Evidence |
|---|---|
| `internal/api/api.go:229` | `r.With(api.verifyCaptcha).Route("/signup", ...)`. The same handler serves email sign-up and anonymous sign-in: when email and phone are empty it calls `SignupAnonymously` (after the anonymous rate limit). So one middleware gates both. |
| `internal/api/api.go:256, 259, 262, 265` | `verifyCaptcha` on `/recover`, `/resend`, `/magiclink`, `/otp`. |
| `internal/api/api.go:268` | `r.With(api.verifyCaptcha).Post("/token", api.Token)`. `/token` is the endpoint for `grant_type=password`. |
| `internal/api/api.go:337, 357` | `verifyCaptcha` on passkey authentication options and SSO. `/verify` has no captcha middleware. |
| `internal/api/middleware.go:247-286` | `verifyCaptcha`: returns early if `!config.Security.Captcha.Enabled` (251); skips when the request carries admin credentials (service role) (254-256); skips when `isIgnoreCaptchaRoute` (258); otherwise reads `gotrue_meta_security.captcha_token`, empty token returns `captcha_failed` "no captcha_token found", provider failure returns `captcha_failed` with provider error codes. |
| `internal/api/middleware.go:288-308` | `isIgnoreCaptchaRoute`: only for path `/token`; `pkce`, `refresh_token`, `id_token` return true; **`password` returns false**, `web3` returns false. There is no per-endpoint or per-user toggle. |
| `internal/conf/configuration.go:852-873, 926` | `CaptchaConfiguration{Enabled, Provider (default hcaptcha), Secret, Timeout (10s)}` under `SecurityConfiguration.Captcha` (`json:"captcha"`). Environment form `GOTRUE_SECURITY_CAPTCHA_ENABLED / _PROVIDER / _SECRET / _TIMEOUT` (derived from the struct nesting; not confirmed by running it). Hosted API field names used by the Management API: `security_captcha_enabled`, `security_captcha_provider`, `security_captcha_secret` (source 7). |
| `internal/security/captcha.go:87-92` | Provider URLs: `https://hcaptcha.com/siteverify`, `https://challenges.cloudflare.com/turnstile/v0/siteverify`. |
| `auth-js src/GoTrueClient.ts:484-490, 527, 604-627` | `signInAnonymously`, `signUp`, `signInWithPassword` read `options.captchaToken` and send it as `gotrue_meta_security: { captcha_token }`. The client sends a token only if the caller passes one. |

Settings are **project-wide**: one `security_captcha_enabled` flag per project, covering every route above (hosted dashboard: Authentication, Bot and Abuse Protection; local CLI: `[auth.captcha]` with `enabled`, `provider`, `secret`, which the CLI's own `config.toml` template lists as hcaptcha or turnstile).

Community confirmation that password sign-in is gated and that the service role bypasses it: sources 5 and 6.

## 5. Findings

1. **Conflict (from source).** With CAPTCHA protection on, `signInWithPassword` requires a captcha token. Req 2.23 ("SHALL NOT require a CAPTCHA token for sign-in with email and password") and the second half of Req 2.46 cannot both hold with GoTrue CAPTCHA enabled. The design's "password sign-in is not gated" is not achievable by configuration.
2. The gate is all-or-nothing per project. Sign-up and anonymous sign-in share one route, so they cannot be gated separately from each other either.
3. Refresh-token renewal is exempt, so signed-in sessions do not need a token again.
4. The service-role key bypasses the check. Automated tests for Req 2.46 must use the anon key, or they will pass for the wrong reason.

## 6. Options for OD9 (DECIDED: option A)

Nothing below is decided. Requirements and design stay unchanged until the owner answers.

| | A. Keep GoTrue CAPTCHA global; amend Req 2.23 | B. GoTrue CAPTCHA off; verify Turnstile in an Edge Function wrapper |
|---|---|---|
| Idea | Turnstile token is also sent on `signInWithPassword` (and on recovery). Use a Managed or invisible widget on the sign-in form. | Client calls an Edge Function that verifies Turnstile server-side, then creates the user or session. |
| Req impact | Amend 2.23, 2.46, task 7.5 (below). 2.21 and 2.22 unchanged. | 2.21 changes from "Auth_Service verifies" to "Edge Function verifies". 2.23 holds. |
| Security | Enforced by GoTrue for every route including `/otp`, `/recover`, `/resend`. Cannot be bypassed from the client. | **Bypassable.** The public anon key and `/auth/v1/signup` stay reachable, so a bot can skip the wrapper. Only closable for e-mail sign-up by setting `enable_signup = false` and creating users with the admin API from the function. Anonymous sign-in cannot be closed: it must stay enabled for the function to use it, so it is also open to direct calls. |
| Anonymous abuse | Mitigated by Turnstile. | Anonymous sign-in is effectively un-CAPTCHA'd. Remaining mitigations: per-IP anonymous rate limit, the 200 sandbox cap (D6), and expired anonymous user cleanup (Req 20.34). The cap bounds sandbox rows but a bot can fill all 200 slots and deny the demo to real visitors. |
| UX cost | Invisible or Managed widget on sign-in; a Turnstile failure can block a returning user. | None on sign-in. |
| Work and risk | Smallest. No new code path to secure. | More code (function, admin create user, session minting), larger attack surface, and a hand-built session for anonymous users is not supported by a public API. |

**Recommendation (not a decision): A, the simplest native Supabase solution.** It is the only option that keeps anonymous sign-in protected, and it costs one extra widget on the sign-in form. Amend Req 2.23 to: "THE ThenTide_App SHALL send a Turnstile token with a sign-in with e-mail and password request using an invisible or managed widget, and the Auth_Service SHALL reject a missing or invalid token."

**Interim fallback (OD9 is decided; this applies until the owner creates the Turnstile keys, OD10, and approves enabling them):** keep CAPTCHA disabled on the dev project (no change to hosted settings). Protect with Supabase rate limits, the 200 sandbox cap and cleanup, and keep `enable_anonymous_sign_ins` off in the hosted project until OD9 and the Turnstile keys exist. Code the client with the token passed on sign-up, anonymous and password sign-in behind one `captchaToken` argument so either outcome is a config change. If the owner picks B, do not enable anonymous sign-in on a hosted project without the cap.

## 7. Amendments required if the runtime run confirms the source

- `requirements.md` 2.23 and 2.46 (reword per option A, or option B with the changed 2.21). Add "recovery and resend also require the token" if password reset or resend exists in scope.
- `design.md`: decision row "CAPTCHA" (line 25) and the "Supabase CAPTCHA" research bullet / Limitation L6 (line 60): replace "password sign-in is not gated" with the measured result; add that refresh is exempt and that the service role bypasses captcha.
- `tasks.md` 7.5: pass `captchaToken` to `signInWithPassword` too and render the widget on the sign-in form; task 7.9 owner gate: record OD9 before enabling.
- Test task for 2.46: use the anon key; cover sign-in without token (expect `captcha_failed`) if option A.

## 8. Owner gates

- **OD9 (DECIDED, option A):** Turnstile on the password sign-in form; Req 2.21 to 2.23 amended; B kept only as a record. Outstanding: the CI matrix.
- **OD10** create the Turnstile widget and keys in the Cloudflare dashboard (owner task). Site key goes to `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; the secret goes only into Supabase Auth settings.
- Enabling CAPTCHA, or anonymous sign-ins, in the hosted Auth settings needs owner approval and project-ref confirmation (task 7.9). Not done here.
- Owner: only through an owner-approved isolated test strategy or hosted verification (the former plan to run `docs/spikes/s2-ci-job.yml` in CI is SUPERSEDED, Docker is not permitted), then paste the table into section 3.

## 9. Sources

1. Supabase, Enable CAPTCHA protection: https://supabase.com/docs/guides/auth/auth-captcha
2. Cloudflare, Turnstile test keys (sitekeys `1x00000000000000000000AA` pass, `2x00000000000000000000AB` fail, `3x00000000000000000000FF` interactive; secrets `1x…AA` pass, `2x…AA` fail, `3x…AA` already spent): https://developers.cloudflare.com/turnstile/reference/testing/
3. GoTrue `internal/api/middleware.go`, `api.go`, `conf/configuration.go`, `security/captcha.go` at commit 387e91f: https://github.com/supabase/auth/tree/387e91f37e00b64b9060352988066bbb685f6e45/internal
4. auth-js client: https://github.com/supabase/auth-js/blob/master/src/GoTrueClient.ts
5. Discussion, password sign-in with captcha enabled returns a missing-token error (grant_type password): https://github.com/orgs/supabase/discussions/36359
6. Discussion, service-role client bypasses captcha on `signInWithPassword`: https://github.com/orgs/supabase/discussions/30668
7. Discussion, enabling captcha through the Management API without a secret leaves it unenforced; reproduces the `verifyCaptcha` code and expected `captcha_failed` body: https://github.com/orgs/supabase/discussions/50758
8. Discussion, anonymous sign-in with captcha token: https://github.com/orgs/supabase/discussions/29396

Content from external pages was paraphrased.
