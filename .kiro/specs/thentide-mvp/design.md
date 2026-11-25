# Design Document: ThenTide MVP

## Overview

ThenTide is a time-based social archive. This document is the technical design for the Kiroween 2026 MVP defined in `requirements.md` (approved, Requirements 1 to 28). `THENTIDE_PRODUCT_SPEC.md` is the product reference. Where this design and the product specification differ, the approved requirements win, and the difference is noted in place.

The design has one central rule: **the database decides**. Every authorization and every time-based rule (sealing, opening, invitation expiry, early-opening expiry, Event phases, demo clocks) is evaluated inside PostgreSQL at request time. The client renders what the database allows. Scheduled jobs only persist transitions that the database already treats as effective, so a late or failed job never changes who can read or write what (Requirements 21.5, 21.13).

### Scope of this document

- In scope: architecture, repository layout, design system implementation, complete schema, Effective_Status derivation, RLS and privilege model, RPC and Edge Function catalogue, lifecycles, SSRF-safe metadata fetching, AI pipeline, notifications, demo isolation, scheduled workflows, hosting, correctness properties, error handling, testing strategy, traceability, limitations, and open decisions.
- Out of scope: `tasks.md`, application code, the Next.js scaffold, SQL migrations, Supabase resources, LICENSE, and deployment. Those come later and only after owner approval (Requirements 24.2, 24.12).

### Owner decisions already final

| Decision | Effect on the design |
|---|---|
| Sealed contents are unreadable by everyone (owner, Group_Creator, contributors, members, Admins, and server workers) until the authorized Opening_Timestamp. Metadata, contract, roster, countdown, and early-opening status stay readable (Req 27.18, 27.19). | Contribution metadata and payload live in separate tables with separate RLS. The AI worker also respects the barrier (see "AI architecture"). |
| Event Rooms are public, with a first-contribution disclosure and no private posting mode (Req 27.15, 27.16, 27.42). | Event_Records and Event_Posts are readable by all actors; the composer stores an acknowledgement per User. |
| Demo = one immutable read-only Showcase_Demo plus a per-session isolated Demo_Sandbox (Req 20). | `demo_scope` and `sandbox_id` columns on every demo-capable table; per-sandbox Demo_Clock; write-blocking triggers on showcase and template rows. |
| Annual_Record: one per calendar year, many years supported (Req 22). | `annual_records.year` unique, `annual_record_items` join table. |
| MIT is proposed and not confirmed. | No LICENSE file; README states no licence (Req 24.3). |
| Hosting is undecided (OD5). | The Next.js server runtime needs a Node-capable host: Vercel only after a terms check, Cloudflare Workers through the OpenNext adapter, or any Node host or container; no vendor-specific APIs in app code (Req 24.9, 24.10). See "Rendering, SEO and hosting". |
| AI provider: Google Gemini API free tier, model id from environment, $0 budget, no paid billing. Flag `allows_private_content = false`. | Eligibility gate in the `ai-worker` before any provider call: only public Event_Room records and Source_Cards and owner-seeded demo content are sent; capsule content never is (Req 12.25–12.29, 28.5, 28.11–28.13). See "AI architecture". |
| CAPTCHA: Cloudflare Turnstile through Supabase Auth CAPTCHA protection for sign-up, password sign-in, anonymous sign-in, and verification resend or password reset (owner decision OD9 option A, DECIDED; GoTrue also gates `/recover`, `/resend`, `/magiclink`, `/otp`; refresh and service-role calls are exempt). CI matrix (S2) outstanding; keys (OD10) not yet created. | `captchaToken` option on `signUp`, `signInWithPassword`, `signInAnonymously`, `resend`, and `resetPasswordForEmail`; web-only widget; secret key stored only in Supabase Auth settings (Req 2.21–2.23). See "CAPTCHA and anonymous account cleanup". |
| Hosted-Supabase workflow (owner decision, 2026-11-18): no local Supabase, local PostgreSQL or Docker on the owner machine; the only database is the hosted dev project `yozyuwvodwltxbzujofh`. **The Supabase MCP is the only route for any Supabase activity by Kiro** (project info, schema and migration-history inspection, `apply_migration`, `deploy_edge_function`, `generate_typescript_types`, `get_advisors`); the Supabase CLI, direct PostgreSQL connections, direct REST database calls and alternative MCP connections are never used. A migration is applied only after the owner's explicit approval of that particular migration, given in the conversation immediately before execution (workflow in `supabase/migrations/README.md`). Database tests are DEFERRED (Req 23.50 as rewritten 2026-11-18: no local or CI database, no test against a hosted project, no strategy selected; see Open Decisions) and never run against a hosted project. | `supabase/hosted-project.json` and `scripts/db-target-guard.ts` (a local preflight and validation tool, not an authorization system: refuses every hosted target as a test target, and requires the typed `--project-id` to equal the declared ref for hosted read checks and preflight; hosted writes are not gated by the guard, they are gated by the owner's explicit per-migration approval; Req 23.50, 24.12, 24.13). See "Testing Strategy". |
| Frontend framework (owner decision, 2026-11-17): the hackathon MVP is a conventional **Next.js 16.4.6 App Router** web application (React 19.3.1, TypeScript 6.0.3 strict, Tailwind CSS 4.3.5, pnpm 12.16.1) running on the normal Node server runtime (`next build` + `next start`), with no `output: "export"` and no SPA fallback rewrites. Expo / React Native Web was evaluated and **postponed until after the hackathon**; this is a framework change only, not a product redesign. | Req 1.1–1.4, 1.9, 1.12–1.14. See "Next.js framework and version pins", "Rendering, SEO and hosting", and "Native client (postponed)". |
| GitHub Actions is the only scheduler. pg_cron and every database-side scheduler are out of scope. | Req scope note, 21.1, 21.2. |
| Admins have no read path to sealed Contribution payloads except the report-review RPC `admin_inspect_reported_contribution`. | Req 3.20, 19.10, 19.14, 27.18, 27.36, 27.37, 27.43–27.45. See the RPC catalogue and RLS matrix. |
| Route list is exactly the approved list of Requirement 1.13, including `/annual-record/[year]` and `/demo/session/[id]`. | See "App Router route map". |

### Key architecture decisions

Each decision lists the alternatives considered and the trade-off accepted.

| # | Decision | Alternatives considered | Why this choice | Trade-off accepted |
|---|---|---|---|---|
| D1 | **All client writes go through security-definer RPCs.** Clients hold only `SELECT` privileges (on tables that have a read criterion); `INSERT`/`UPDATE`/`DELETE` are revoked from `anon` and `authenticated` on every table. The one exception is Storage uploads (`storage.objects` INSERT policy). | (a) RLS `INSERT`/`UPDATE` policies plus triggers per table. (b) A mix of both. | One enforcement point per operation, explicit transactions and row locks, structured error codes, and a trivially testable rule "no direct writes" (Req 27.5, 27.6, 27.9). Lifecycle columns are unwritable by construction. | More SQL functions to write. Mitigated by a small helper library (`app.*`) and a uniform RPC template. |
| D2 | **Effective_Status is computed by SQL functions** (`app.capsule_state`, `app.invitation_state`, `app.eor_state`, `app.event_phase`) and used by RLS, RPCs, and the Due_Worker. | Rely on the persisted status updated by a scheduler. | Requirement 21.13: a delayed worker must not change access. Monotonic derivation from deadlines makes this provable (Property 4). | Per-row function calls in RLS. Acceptable at MVP scale; indexes on `(opens_at, status)` and deadlines. |
| D3 | **Contribution metadata and payload are split** into `capsule_contributions` (type, author, `created_at`, consents) and `contribution_payloads` (text, URLs). | Column privileges plus a view that nulls payload columns; a security-definer read RPC for sealed capsules. | PostgreSQL RLS is row-level, not column-level. Two tables give two clean RLS predicates: metadata readable by the audience in any state, payload readable only when DRAFT/FILLING (audience), OPENED (audience or Public_Output), or CANCELLED (author). | One extra join for reads. |
| D4 | **Next.js 16.4.6 App Router on the Node server runtime** (`next build` + `next start`), Server Components by default, `@supabase/ssr` cookie sessions, no `output: "export"`. Decided by the owner on 2026-11-17. | (a) Expo SDK 58 + Expo Router + React Native Web with `web.output: "single"` (the previous decision: one design for web and later native, but a single-page export with one HTML file, per-host SPA fallback rewrites, weak crawler previews, and a React Native styling and testing stack for a web-only MVP); evaluated and **postponed** until after the hackathon. (b) Next.js with `output: "export"` (static, but dynamic user-created routes cannot be enumerated at build time and the proxy and cookie sessions do not run). | Server-rendered public pages with per-page `generateMetadata` (resolves the SPA SEO limitation), cookie-based sessions checked on the server, conventional web primitives (semantic HTML, CSS, Tailwind) for the design system, and one mainstream toolchain for the hackathon deadline. Backend design is unchanged. | Needs a Node-capable host (Vercel after the terms check, Cloudflare Workers through the OpenNext adapter, or any Node host or container); the former "any static host with one rewrite" portability no longer holds. Native apps wait for a later Expo client that reuses `src/domain`, brand config, tokens, and the same Supabase backend. |
| D5 | **Demo isolation by data scope, not by a separate environment.** `demo_scope` (`none`/`showcase`/`template`/`sandbox`) and `sandbox_id` on every demo-capable row; `app.clock_for(sandbox_id)` returns `now()` for `sandbox_id IS NULL`. | A second Supabase project for demo; a global simulated clock. | One project fits the free tier. Non-DEMO rows always have `sandbox_id IS NULL`, so their clock is `now()` unconditionally (Property 11). | Every policy must include a scope predicate. Enforced by a policy template and the authorization matrix tests (Req 23.23). |
| D6 | **Demo_Session_Identity = Supabase anonymous sign-in** (JWT claim `is_anonymous = true`), or an existing signed-in User. | Shared demo account; magic-link demo accounts. | No verification email needed (Req 2.19); each judge gets an isolated identity; Supabase documents that anonymous users use the `authenticated` role and are distinguished by `is_anonymous` ([Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous)). | Abuse risk (bots creating sessions). Mitigated by Turnstile CAPTCHA on every anonymous sign-in (Req 2.21), rate limits, the 200-sandbox cap, and cleanup of expired anonymous Auth users (Req 20.34). |
| D7 | **SSRF-safe metadata fetch uses a minimal HTTP/1.1 client over `Deno.connect` + `Deno.startTls`**, pinned to the validated IP, with DNS resolved by `Deno.resolveDns` (or DNS-over-HTTPS fallback). It fails closed into manual entry if pinning is unavailable. | `fetch()` with a pre-resolution check (vulnerable to DNS rebinding, because `fetch` resolves again); a third-party fetch proxy. | Requirement 11.13 requires connecting only to the validated address. `fetch` cannot be pinned. | A small custom HTTP client to maintain. An early verification spike is required (see Limitations L1). |
| D8 | **AI work runs in a queue table (`ai_jobs`) processed by an `ai-worker` Edge Function** behind one provider adapter interface. Jobs are claimed with `FOR UPDATE SKIP LOCKED`. | Synchronous provider calls in the add-content RPC; Supabase Queues (pgmq). | Requirement 12.3 forbids waiting; the retry policy and idempotency (Req 12.20, 12.22) map directly onto table columns. A plain table is visible in tests and needs no extra extension. | The `due-worker` (GitHub Actions every 5 to 15 minutes) is the only invoker of the `ai-worker`, so an AI result can lag by up to one worker interval. Requirement 12.3 ("queue ... in the background") is satisfied by that cadence. `pg_net` is not needed and not installed; adding it or any extension later needs a demonstrated requirement and the owner's explicit approval. |
| D9 | **Due_Worker = GitHub Actions cron → `due-worker` Edge Function (secret header) → `app.process_due_*` SQL functions.** Keepalive is a separate workflow and function with its own secret. | pg_cron only; Supabase scheduled functions. | Required by Requirement 21.1 and 21.2. pg_cron and every other database-side scheduler are out of scope for the MVP; GitHub Actions is the only scheduler. | GitHub schedules can be delayed; that is harmless because of D2. |
| D10 | **Single test runner for TypeScript: Vitest 5.1.0 with two projects** (`domain` in the Node environment, `ui` in jsdom 31.0.1 with `@testing-library/react` 16.3.3), plus fast-check 4.10.2 for properties, pgTAP for the database, and Deno test for Edge Functions. No browser-automation tool is part of the plan (OD13). | Jest with `jest-expo` and React Native Testing Library (the previous choice, tied to the postponed Expo stack); Jest with `next/jest`. | One runner and one config for app code, native ESM and TypeScript without a Babel transform, and DOM component tests that match the web-only frontend. | Async Server Components are not unit-testable in jsdom; they are covered later by browser-level checks (tool TBD, OD13) or manual checks, and their logic is kept in unit-testable modules. |
| D11 | **Canonical contract serialization is defined once as a byte format** and implemented twice: the shared TS module (`src/domain/contract`) and the SQL function `app.contract_canonical_text`. A cross-implementation property test asserts byte equality. | Serialize only in TS and send the bytes from the client; serialize only in SQL. | The server must produce stored bytes (trust boundary, Req 27.4), and the shared TS module is required by Requirement 25 for parsing and printing on the client. | Two implementations; mitigated by Property 3. The TS half (round trip, canonical bytes) runs as a pure property test; the cross-check against the SQL function needs a database and is DEFERRED until the owner approves an isolated test strategy (Req 23.50), so until then the SQL function gets manual owner review of the migration. |
| D12 | **Date arithmetic for horizons is one SQL function, `app.add_horizon`**, called by every seal path. The TS module `src/domain/dates` contains an independent reference model used for previews only and for property testing the SQL function. | Compute in TS on the client; compute in an Edge Function. | Requirement 25.13 requires one shared server-side calculation. PostgreSQL `timestamp + interval 'N months'` already clamps to the last day of the month. | Previews require a server round trip (`preview_seal`). |

### Research findings that shaped the design

- **Next.js 16 Proxy**: Next.js 16 renamed the `middleware` file convention to `proxy` (`proxy.ts` at the project root, exported function `proxy`), with the same request-interception role, and Proxy runs on the Node.js runtime ([Next.js Proxy](https://nextjs.org/docs/app/getting-started/proxy), [Renaming Middleware to Proxy](https://nextjs.org/docs/messages/middleware-to-proxy)). The session-refresh step therefore lives in a root `proxy.ts`.
- **Supabase SSR with Next.js**: `@supabase/ssr` provides a browser client and a cookie-based server client. Server Components cannot write cookies, so the access-token refresh has to happen in the proxy, which writes refreshed cookies onto both the request and the response it returns ([Supabase server-side client](https://github.com/supabase/supabase/blob/master/apps/docs/content/guides/auth/server-side/creating-a-client.mdx), [Supabase SSR frameworks notes](https://github.com/supabase/server/blob/main/docs/ssr-frameworks.md)). The server validates the user with `auth.getClaims()` (JWT signature checked) and never trusts `getSession()`, which reads the cookie without verification.
- **Expo (evaluated, postponed)**: the earlier design used Expo SDK 58 with Expo Router and `web.output: "single"` ([Expo SDK 58 changelog](https://expo.dev/changelog/sdk-58), [Expo static rendering](https://docs.expo.dev/router/web/static-rendering/)). A single-page export serves one HTML file for every URL, needs a per-host SPA rewrite, and cannot give per-page link previews. On 2026-11-17 the owner switched the hackathon MVP to Next.js and postponed native Expo development (see D4 and "Native client (postponed)").
- **Supabase Edge Functions limits**: 256 MB memory, 2 s CPU time per request, 150 s wall clock on the Free plan, outbound connections to ports 25 and 587 blocked, and `text/html` responses rewritten to `text/plain` without a custom domain ([Edge Functions limits](https://supabase.com/docs/guides/functions/limits)). The metadata fetcher only parses HTML; it never serves HTML, so the rewrite rule does not matter.
- **Raw TCP in the Edge Runtime**: Supabase's own SMTP example and Postgres client guidance rely on Deno TCP/TLS sockets, which indicates that `Deno.connect` and TLS upgrade are available ([SMTP example](https://github.com/supabase/supabase/blob/master/examples/edge-functions/supabase/functions/send-email-smtp/README.md), [connect to Postgres](https://supabase.com/docs/guides/functions/connect-to-postgres)). Availability of `Deno.resolveDns` and `Deno.startTls` with a custom SNI hostname in the hosted runtime is **not confirmed by documentation**. The design therefore includes a startup capability probe, a DNS-over-HTTPS fallback for resolution, and fail-closed behaviour.
- **Supabase anonymous sign-ins** use the `authenticated` role; policies distinguish them through the `is_anonymous` JWT claim; Supabase recommends CAPTCHA to limit abuse ([anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous), [security of anonymous sign-ins](https://supabase.com/kb/troubleshooting/security-of-anonymous-sign-ins-iOrGCL)).
- **Contrast check** (WCAG 2.x relative luminance, computed at design time): accessible ember `#9F533D` reaches 4.88:1 on background and 5.51:1 on surface but only 4.46:1 on muted surface `#EAE6DC`. The design forbids ember-accessible text on muted surface (see "Design system implementation").
- **Gemini model id**: third-party reports ([Apidog free-tier summary](https://apidog.com/blog/gemini-api-free-tier/), [aifreeapi.com](https://www.aifreeapi.com/en/posts/google-gemini-api-free-tier)) state that `gemini-3.8-flash` exists and is callable on the free tier without billing, with `gemini-3.6-flash` and `gemini-3.5-flash-lite` as other free ids. The official model list at [ai.google.dev/gemini-api/docs/models](https://ai.google.dev/gemini-api/docs/models) was not confirmed to name `gemini-3.8-flash` from the search snippet alone, so the id is treated as **reported, not verified by this design**. The model id is therefore never hard-coded: it comes from `AI_MODEL`, the default value in `.env.example` is `gemini-3.8-flash`, and the worker verifies it against the models endpoint at startup (see "AI architecture"). Free-tier limits and data-use terms change; the design stores no limit values in code (they come from environment variables).
- **Supabase CAPTCHA**: Supabase Auth verifies the Cloudflare Turnstile token server-side when CAPTCHA protection is enabled in the dashboard, and the client passes the token as `options.captchaToken` on `signUp`, `signInWithPassword`, `signInAnonymously`, and similar calls ([Supabase Auth CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha)). When protection is on, Supabase applies it to every covered auth call; source reading of GoTrue (spike S2) shows password sign-in is gated too, so the owner decided (OD9, option A) that password sign-in carries a Turnstile token as well (Req 2.21-2.23). The runtime matrix stays outstanding and DEFERRED (it needs an owner-approved isolated test strategy or hosted verification). Turnstile publishes dummy site and secret keys that always pass or always fail for tests ([Turnstile testing](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)).
- **Image decoding in Edge Functions**: the Edge Runtime allows 256 MB memory and 2 s CPU per request on the Free plan, so decoding and re-encoding a full image in WebAssembly does not fit (S3 local measurements, not hosted). The approved direction (OD11, Alternative A) re-encodes on the client, bounds the server work with a header-based dimension check and a 4,194,304 pixel cap, decodes only to validate, and sanitizes structurally. Uploads stay disabled (`MEDIA_UPLOADS_ENABLED=false`) until hosted validation passes (Limitation L16).
- **Storage deletes**: deleting rows directly in `storage.objects` leaves the files in the bucket; supported deletion goes through the Storage API, so cleanup uses the API with the service role in an Edge Function ([Supabase Storage delete objects](https://supabase.com/docs/guides/storage/management/delete-objects)).
- **Hosting a Next.js server**: a Next.js app with Proxy and server rendering needs a host that runs it: Vercel (natively), Cloudflare Workers through the OpenNext Cloudflare adapter, or any Node.js host or container running `next start`. Static-only hosting (for example Cloudflare Pages with a `_redirects` SPA rule) no longer applies, because the app is not a static export.
Content was rephrased for compliance with licensing restrictions.

## Architecture

### System context

```mermaid
flowchart TB
  subgraph Host["Next.js 16 server, Node runtime (host TBD: Vercel after terms check, Cloudflare Workers via OpenNext, or a Node host)"]
    PROXY["proxy.ts<br/>updateSession: getClaims, refreshed cookies,<br/>redirect to /sign-in?next=path"]
    RSC["Server Components, Server Actions,<br/>Route Handlers<br/>createServerClient: publishable key + user cookies only"]
    PROXY --> RSC
  end

  subgraph Client["Browser: ThenTide_App client components"]
    UI["Client components<br/>forms, theme toggle, nav state,<br/>Realtime, Turnstile"]
    DOM["Shared domain modules<br/>dates, contract, permissions,<br/>validation, vote model"]
    DATA["Data layer<br/>createBrowserClient + TanStack Query"]
    UI --> DOM
    UI --> DATA
  end
  Host -. "HTML + RSC payload, Set-Cookie (no-store)" .-> Client
  RSC --> DOM

  subgraph Supabase["Supabase project (Free plan)"]
    AUTH["Auth<br/>email+password, anonymous sign-in (demo)"]
    REST["PostgREST<br/>SELECT on tables + RPC"]
    RT["Realtime<br/>postgres_changes (RLS-checked)"]
    subgraph PG["PostgreSQL"]
      RLS["RLS policies<br/>app.* helper functions"]
      RPC["public.* RPCs<br/>SECURITY DEFINER, search_path=''"]
      EFF["Effective_Status functions<br/>app.capsule_state, app.event_phase,<br/>app.clock_for(sandbox_id)"]
      TBL["Tables + immutability triggers"]
    end
    STO["Storage<br/>private capsule-staging (insert-only for clients),<br/>private capsule-media (server writes only),<br/>public avatars, demo-media (read-only)"]
    subgraph EF["Edge Functions (Deno)"]
      META["fetch-source-metadata<br/>SSRF-safe pinned HTTP/1.1"]
      AIW["ai-worker<br/>provider adapter"]
      DUE["due-worker<br/>secret header"]
      KA["keepalive<br/>secret header, read-only"]
      MURL["media-url<br/>signed URL ≤300 s"]
      FIN["finalize-media<br/>validate, sanitize, move"]
    end
  end

  AIP["Google Gemini API (free tier)<br/>behind AiProvider adapter"]
  TURN["Cloudflare Turnstile<br/>verified by Supabase Auth"]
  WEB["Public web sources<br/>(user-supplied URLs)"]
  GHA["GitHub Actions<br/>keepalive (daily)<br/>due-worker (every 10 min)<br/>GitHub Actions is the only scheduler"]

  DATA -->|JWT| AUTH
  DATA -->|JWT| REST
  DATA -->|JWT| RT
  DATA -->|upload, JWT| STO
  DATA -->|JWT| META
  DATA -->|JWT| MURL
  DATA -->|JWT| FIN
  DATA -->|captchaToken| AUTH
  PROXY -->|getClaims, token refresh| AUTH
  RSC -->|user JWT from cookies| REST
  AUTH -->|verify token| TURN
  FIN -->|service role: stage read, move, delete| STO
  FIN -->|service role| PG
  REST --> RLS --> TBL
  REST --> RPC --> EFF
  RPC --> TBL
  RT --> RLS
  META -->|pinned IP| WEB
  META -->|service role| PG
  AIW -->|service role| PG
  AIW --> AIP
  DUE -->|service role| PG
  DUE --> AIW
  DUE -->|Auth admin API: delete expired anonymous users| AUTH
  DUE -->|Storage API: delete stale staging objects| STO
  KA -->|read-only query| PG
  MURL -->|service role sign| STO
  MURL -->|user JWT: app.can_read_media| PG
  GHA -->|x-thentide-keepalive-secret| KA
  GHA -->|x-thentide-worker-secret| DUE
```

### Layering rules

1. **Routes** (`app/`, Next.js App Router `page.tsx`/`layout.tsx`) compose feature components and hooks. They are Server Components by default; a file opts into the client with `"use client"` only for interactivity (theme toggle, nav active state, forms, Realtime, Turnstile). They contain no business rules beyond presentation.
2. **Feature modules** (`src/features/*`) hold hooks, components, and API wrappers for one product area.
3. **Shared domain modules** (`src/domain/*`) are pure TypeScript: no React, no Next.js, no `@supabase/*`, no DOM globals, no network. A future native client reuses them unchanged. They implement validation, date display, contract serialize/parse/print, vote resolution model, timeline grouping, and permission display helpers. They are the main targets of property-based tests (Req 1.5).
4. **Data layer** (`src/lib/supabase/{client.ts,server.ts,proxy.ts}`, `src/lib/api`) wraps supabase-js through `@supabase/ssr`. Server modules import `server-only`. Every RPC has a typed wrapper that maps error codes to `AppError` (see Error Handling).
5. **Backend** owns every decision. The client may pre-validate for faster feedback, using the same shared validation module, but the server re-validates everything (Req 27.9).

### Repository structure

```text
/                                   # repository root
  README.md  THENTIDE_PRODUCT_SPEC.md  KIRO_START_PROMPT.md
  package.json  pnpm-lock.yaml  .npmrc  tsconfig.json
  next.config.ts                    # no output: "export"; no SPA rewrites (checked by check-next-config.ts)
  proxy.ts                          # Next.js 16 Proxy (Node runtime): calls updateSession, route-access redirects
  postcss.config.mjs                # @tailwindcss/postcss
  eslint.config.mjs  vitest.config.ts
  .env.example                      # NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY / NEXT_PUBLIC_SITE_URL placeholders (+ NEXT_PUBLIC_TURNSTILE_SITE_KEY later)
  .gitignore                        # lists .env, .env.local, .next/; does NOT list .kiro
  .next/                            # build output (git-ignored)
  .kiro/  steering/  specs/thentide-mvp/  hooks/ (only if actually created)
  app/                              # Next.js App Router (see route map)
    layout.tsx  globals.css  not-found.tsx  loading.tsx
    (public)/  (auth)/  (app)/      # route groups, each with its own layout.tsx
  public/                           # static files served as-is (no _redirects)
  src/
    config/       brand.ts  env.ts  limits.ts
    domain/       dates/  contract/  capsule/  vote/  timeline/  validation/  permissions/  notifications/
    features/     auth/ (routeAccess.ts pure TS, used by proxy.ts)  profile/  home/  capsules/  groups/  invitations/  contributions/
                  events/  sources/  timeline/  then-now/  notifications/  moderation/  demo/  annual/  explore/
    components/   ui/ (Button, Card, Icon, Field, Badge, StatusLabel, Page; semantic HTML primitives)
                  shell/ (AppShell, BottomNav, Sidebar, TopBar)
                  timeline/ (Spine, Node, PhotoCard, Bridge, Branch, PresentMarker)
                  auth/ (TurnstileWidget.tsx, client component)  media/ (ImagePicker.tsx, client component)
    theme/        tokens.ts (single source of truth)  tokens.css (generated, committed)  typography.ts  spacing.ts
                  breakpoints.ts  motion.ts  fonts.ts (next/font/local)  ThemeProvider.tsx (next-themes)
    lib/          supabase/ (client.ts, server.ts, proxy.ts, types.gen.ts)  api/ (rpc wrappers)  errors.ts  query.ts
    hooks/        useBreakpoint.ts  useReducedMotion.ts  useKeyboardInset.ts
    utils/
  assets/
    fonts/        Newsreader/ (ttf + OFL.txt)  SourceSans3/ (ttf + OFL.txt)  IBMPlexMono/ (ttf + OFL.txt)
    images/  design/
  supabase/
    hosted-project.json   declared hosted dev project (no config.toml; no local stack)
    migrations/   README.md (MCP-only workflow)  0001_extensions.sql … (numbered, source of truth, Req 24.11; no approvals file: approval is the owner's explicit statement in the conversation)
    seed/         showcase.sql  template.sql  events.sql  annual.sql (applied by migration with app.demo_seed='on')
    tests/        database/*.test.sql (pgTAP)
    functions/
      _shared/    ssrf/ (url.ts, ip.ts, dns.ts, http1.ts, html-meta.ts)  ai/ (adapter.ts, providers/*, schema.ts,
                  citations.ts, evidence.ts, input.ts)  secrets.ts  db.ts  timing-safe.ts
      fetch-source-metadata/  ai-worker/  due-worker/  keepalive/  media-url/  finalize-media/
      tests/      *.test.ts (Deno test)
  tests/
    integration/  rls/*.test.ts  concurrency/*.test.ts  properties/*.property.test.ts (Vitest; DEFERRED, DB test environment undecided, never against the hosted project)
  scripts/        check-brand-literals.ts  check-tokens.ts  check-token-values.ts  check-lockfiles.ts
                  generate-theme-css.ts (--check mode = pnpm check:theme-css)  check-next-config.ts
                  db-target-guard.ts (local preflight: refuses any hosted test target, requires the typed project id to equal the declared one; Req 23.50)  check-secrets-in-bundle.ts
  .github/workflows/  ci.yml  supabase-keepalive.yml  process-due-actions.yml
```

### App Router route map

The URL paths are unchanged by the switch from Expo Router to the Next.js App Router; only the file layout changed. Route groups `(public)`, `(auth)`, and `(app)` do not appear in URLs. `(public)/layout.tsx` and `(app)/layout.tsx` render `AppShell` (bottom nav below 1024 px, sidebar at 1024 px and up); `(auth)/layout.tsx` renders a minimal centered layout. `(app)/layout.tsx` re-checks the session with `getClaims()` and redirects to `/sign-in?next=<path>` when there is none (defence in depth behind `proxy.ts`). Every segment may add `loading.tsx` (streaming fallback) and `not-found.tsx` (calls from `notFound()` in a page).

The route list is exactly the approved list of Requirement 1.13: `/`, `/home`, `/timeline`, `/explore`, `/explore/capsules/[id]`, `/events/[slug]`, `/groups`, `/groups/[id]`, `/demo`, `/demo/session/[id]`, and `/annual-record/[year]`, plus authentication, Profile, settings, invitation, notification, create, capsule-detail, and administration screens. Deliberate differences from product spec §15: Home is `/home` (landing and Home cannot both be `/`); public opened capsules live under `/explore/capsules/[id]`; the interactive demo sandbox lives under `/demo/session/[id]`; the Annual_Record lives under `/annual-record/[year]`. Group capsule detail screens use `/groups/[id]` and its child screens; personal capsule detail screens use `/capsules/[id]`.

| Route file | URL | Access (Req 2.20) | Notes |
|---|---|---|---|
| `app/layout.tsx` | – | – | Root layout: `<html lang="en">` with font CSS variables, `export const viewport`, config gate (Req 1.11; renders only `ConfigError` when invalid) → `ThemeProvider` (next-themes) → `QueryProvider` → children |
| `app/not-found.tsx`, `app/loading.tsx` | – | Public | Global not-found page and streaming fallback |
| `app/(public)/page.tsx` | `/` | Public | Landing with tagline (Req 1.8); signed-in Users see a "Go to Home" action; `generateMetadata` |
| `app/(auth)/sign-in/page.tsx`, `sign-up/page.tsx`, `verify-email/page.tsx` | `/sign-in` … | Public | `?next=` preserved (Req 2.12); only a same-origin relative path starting with a single `/` is honoured, anything else falls back to `/home` |
| `app/(app)/home/page.tsx` | `/home` | Protected | Archive_Pulse (Req 15) |
| `app/(app)/timeline/page.tsx` | `/timeline` | Protected | Req 17 |
| `app/(public)/explore/page.tsx` | `/explore` | Public | Req 8.15–8.19; `generateMetadata` |
| `app/(app)/groups/page.tsx` | `/groups` | Protected | Group_Capsules and Invitations only |
| `app/(app)/create/page.tsx` | `/create` | Protected | Choose Personal or Group |
| `app/(public)/explore/capsules/[id]/page.tsx` | `/explore/capsules/:id` | Public | Public_Output view of an opened public capsule; `generateMetadata` |
| `app/(app)/create/personal/page.tsx`, `create/group/page.tsx` | `/create/personal` … | Protected | Creation wizards |
| `app/(app)/groups/[id]/page.tsx`, `members/page.tsx`, `contract/page.tsx`, `contents/page.tsx`, `early-open/page.tsx`, `opening/page.tsx` | `/groups/:id`, `/groups/:id/...` | Protected | Group_Capsule detail; `opening/page.tsx` = Then_vs_Now_Presentation |
| `app/(app)/capsules/[id]/page.tsx`, `contents/page.tsx`, `opening/page.tsx` | `/capsules/:id/...` | Protected | Personal_Capsule detail; `opening/page.tsx` = Then_vs_Now_Presentation |
| `app/(app)/invitations/[id]/page.tsx` | `/invitations/:id` | Protected | Full contract before Accept/Decline (Req 6.5) |
| `app/(public)/events/[slug]/page.tsx` | `/events/:slug` | Public | Event_Room; `generateMetadata` |
| `app/(public)/profiles/[handle]/page.tsx` | `/profiles/:handle` | Public | Public Profile and Public_Output only; `generateMetadata` |
| `app/(public)/annual-record/[year]/page.tsx` | `/annual-record/:year` | Public | Four-digit check before any query (Req 22.11), otherwise `notFound()`; `generateMetadata` |
| `app/(app)/notifications/page.tsx` | `/notifications` | Protected | |
| `app/(app)/settings/page.tsx`, `profile/page.tsx`, `appearance/page.tsx`, `privacy/page.tsx` | `/settings/...` | Protected | |
| `app/(app)/admin/reports/page.tsx`, `admin/reports/[id]/page.tsx` | `/admin/reports` | Protected + Admin (server-checked) | Review queue (Req 19.5) |
| `app/(public)/demo/page.tsx` | `/demo` | Public | Interactive demo start screen and Showcase link; `generateMetadata` |
| `app/(public)/demo/showcase/page.tsx`, `capsules/[id]/page.tsx`, `events/[slug]/page.tsx` | `/demo/showcase/...` | Public | Read-only Showcase_Demo snapshots |
| `app/(app)/demo/session/[id]/layout.tsx`, `page.tsx`, `capsules/[id]/page.tsx`, `events/[slug]/page.tsx` | `/demo/session/:id`, `/demo/session/:id/...` | Owning Demo_Session_Identity only | Control panel (clock, fast-forward, reset, simulated actions) and every other Demo_Sandbox route (Req 2.20); ownership decided by the database (RLS on `demo_sandboxes`) |

**Route access table** (single source in `src/features/auth/routeAccess.ts`, also used by the unit tests and by the deferred browser-level route check, OD13):

| Class | Routes |
|---|---|
| Public (Anonymous_Visitor allowed) | `/`, `/sign-in`, `/sign-up`, `/verify-email`, `/explore`, `/explore/capsules/[id]`, `/events/[slug]`, `/demo`, `/demo/showcase/*`, `/annual-record/[year]`, `/profiles/[handle]` |
| Owner-only (owning Demo_Session_Identity) | `/demo/session/[id]` and every route below it |
| Protected (signed-in User) | `/home`, `/timeline`, `/groups`, `/groups/[id]` and children, `/create*`, `/capsules/[id]*`, `/invitations/[id]`, `/notifications`, `/settings/*` |
| Protected + Admin (server-checked) | `/admin/*` |

Route protection has three layers, all reading the access class from `routeAccess.ts` (pure TypeScript, no Next.js imports, so it is unit- and property-testable):

1. **Proxy** (`proxy.ts`, Node runtime): calls `updateSession(request)` from `src/lib/supabase/proxy.ts`, which refreshes the session with `supabase.auth.getClaims()` and returns the response that carries the refreshed cookies and `Cache-Control: private, no-store`. When there are no valid claims and the path is protected or owner-only, it returns a redirect to `/sign-in?next=<path>` that copies the refreshed cookies. The matcher excludes `_next/static`, `_next/image`, and static files.
2. **Protected layouts** (`(app)/layout.tsx`, `(app)/admin/layout.tsx`, `(app)/demo/session/[id]/layout.tsx`) call `getClaims()` again through the server client and redirect when it fails (defence in depth; the proxy can be bypassed by a misconfigured matcher).
3. **Database**: every read and write is decided by RLS and the RPCs. The Admin pages render the access-denied state when an admin RPC returns `TT_FORBIDDEN`; `/demo/session/[id]` shows the access-denied state when RLS returns no sandbox for the caller.

Every route not listed as public or owner-only is protected (Req 2.20). Layers 1 and 2 control navigation only; layer 3 enforces data access. Authenticated pages are dynamic (they read cookies), are never statically generated, and use no ISR; responses that set cookies are never cached.

### Next.js framework and version pins

- **Pins** (Req 1.1–1.4, 1.12): `next` 16.4.6, `react` and `react-dom` 19.3.1, `typescript` 6.0.3 (strict; TypeScript 7 is excluded because `typescript-eslint` 8.73.0 supports TypeScript below 6.1), `tailwindcss` and `@tailwindcss/postcss` 4.3.5, `@supabase/supabase-js` 2.119.0, `@supabase/ssr` 0.12.7, `next-themes` 0.4.6, `lucide-react` (exact pin chosen at scaffold time), `vitest` 5.1.0, `jsdom` 31.0.1, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, `fast-check` 4.10.2, `eslint` 9.39.5, `eslint-config-next` 16.4.6, `typescript-eslint` 8.73.0, and `server-only`. Package manager: pnpm 12.16.1 only (`packageManager` field in `package.json`).
- **Version workflow**: dependencies are added with `pnpm add --save-exact`; `.npmrc` keeps `save-exact=true`. `scripts/check-lockfiles.ts` fails CI if `package-lock.json` or `yarn.lock` exists or a range specifier (`^`, `~`, `*`, `latest`) appears in `package.json` (Req 1.3, 1.4).
- **Runtime**: the normal Next.js Node server (`next build` then `next start`). `next.config.ts` sets no `output: "export"` and defines no catch-all rewrites. `scripts/check-next-config.ts` loads the resolved config and fails CI if `output` is `"export"`, if a rewrite sends unknown paths to an entry page, or if any `NEXT_PUBLIC_*` name looks secret (contains `SECRET`, `SERVICE`, `PRIVATE`, or `KEY` other than `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`).
- The framework versions are recorded in the README (Req 1.12).

### Supabase in Next.js

| Context | Module | Client | Notes |
|---|---|---|---|
| Client components (forms, Realtime, Turnstile) | `src/lib/supabase/client.ts` | `createBrowserClient(url, publishableKey)` | One instance per browser tab; Realtime subscriptions live here. |
| Server Components, Server Actions, Route Handlers | `src/lib/supabase/server.ts` (`import 'server-only'`) | `createServerClient(url, publishableKey, { cookies })` with `cookies()` from `next/headers` | `getAll` reads the request cookies; `setAll` is wrapped in `try/catch` because Server Components cannot set cookies (the proxy already refreshed them). |
| Proxy | `src/lib/supabase/proxy.ts` (`updateSession`) | `createServerClient` bound to `request.cookies` and the response | Calls `supabase.auth.getClaims()` and nothing else before returning; writes refreshed cookies onto the request and the returned response; adds `Cache-Control: private, no-store`. |

- The server validates identity only with `getClaims()` (or `getUser()`), never with `getSession()`, whose cookie contents are not verified.
- The Next.js server holds only the publishable key and the user's own session cookies. **No service-role key, AI key, worker secret, or Turnstile secret exists anywhere in the Next.js app** (server or client). Server Actions call the same `SECURITY DEFINER` RPCs as the browser, with the user's JWT, so the backend rules (D1) are unchanged. Privileged work stays in Supabase RPCs and Edge Functions.
- When `validateEnv` fails, `proxy.ts` passes the request through without creating a Supabase client and server code creates none, so no Supabase request is sent (Req 1.11).

### Rendering, SEO and hosting

- **Rendering**: Server Components by default. Public pages (`/`, `/explore`, `/explore/capsules/[id]`, `/events/[slug]`, `/annual-record/[year]`, `/demo`, `/profiles/[handle]`) are server-rendered per request and export `generateMetadata` (title from `BRAND.productName`, description, Open Graph `og:title`, `og:description`, `og:image`, `og:url` from `NEXT_PUBLIC_SITE_URL`). Crawlers and link previews receive per-page metadata, which resolves the former single-page-export limitation (L9). Public data is read with the server client under the `anon` role, so RLS decides exactly as for a browser.
- **Direct navigation and refresh** (Req 1.9, 1.14): every route is served by the Next.js server, so a direct request or a reload of any approved path returns that route's page without host rewrite rules. `vercel.json` rewrites and `public/_redirects` are removed.
- **Browser-level route check** (Req 23.49; DEFERRED to the testing phase, tool TBD, OD13; reported as "DEFERRED (not run)", never passed): against a production server started by the owner (`next start`) with placeholder environment values (never a hosted Supabase project, and no local database), for every approved route (with a seeded example id, slug, and year for the dynamic ones) a direct request and a reload must render the page without a 404 or 500; protected routes redirect to `/sign-in?next=<path>` when signed out. With the placeholder environment, data-backed public pages render their "unavailable" state with Retry (Req 2.14), which still proves the route is served. The owner-only check for `/demo/session/[id]` (access-denied state for every identity other than the owner) is part of the same deferred check. It needs a real session, so it stays DEFERRED until the owner approves a safe isolated strategy (no local Supabase stack is permitted; Req 23.50).
- **Hosting** (OD5, still open; Req 24.9, 24.10): the server runtime needs a Node-capable host: Vercel (only after the owner records the provider, the date the plan terms were checked, and a statement that the terms permit the competition use), Cloudflare Workers through the OpenNext adapter, or any Node host or container running `next start`. App code uses no vendor-specific APIs, so the choice does not change the code. Static-only hosting is no longer possible.
- Environment: the client bundle inlines only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL`, and later the public `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (full table in "Design Verification Checklist").

### Native client (postponed)

Expo / React Native was evaluated as the frontend and postponed by the owner on 2026-11-17 until after the hackathon. Native store apps remain outside P0. A future Expo client will reuse `src/domain/**`, `src/config/brand.ts`, `src/theme/tokens.ts`, and the same Supabase backend (RPCs, RLS, Edge Functions). No monorepo is created now; the ESLint boundaries on `src/domain/**` and `src/config/**` keep those modules free of React, Next.js, `@supabase/*`, and DOM globals so they can move into a shared package later.

### Module boundaries (web only)

- The `.web.tsx` / `.native.tsx` platform-file policy is removed: the MVP is web only. Browser-only behaviour lives in client components (`"use client"`) under `src/components/**` and `src/features/**`.
- `src/domain/**` and `src/config/**` must not import `react`, `next`, `next/*`, or `@supabase/*`, and must not use DOM globals (`window`, `document`, `navigator`, `localStorage`). ESLint `no-restricted-imports` and `no-restricted-globals` enforce this for those paths (Req 1.5, 1.6). `src/theme/tokens.ts` follows the same rule.
- Server-only modules (`src/lib/supabase/server.ts`, `src/lib/supabase/proxy.ts`, Server Actions helpers) start with `import 'server-only'`, so a client import fails the build.

### Brand configuration module

`src/config/brand.ts` exports `BRAND = { productName: 'ThenTide', tagline: 'What we thought. What happened. What remains.', shortDescription, siteUrl }` as a frozen constant. `scripts/check-brand-literals.ts` scans `app/` and `src/` (excluding `src/config/brand.ts` and `*.test.*`) and fails CI if either literal appears (Req 1.7). The landing screen and Home render `BRAND.tagline` verbatim; a unit test asserts exact case-sensitive equality (Req 1.8, 15.2).

### Startup configuration gate

`src/config/env.ts` exports a pure `validateEnv(source)` that takes a plain record and returns either `{ ok: true, env }` or `{ ok: false, missing: string[] }` (empty or whitespace-only strings count as missing). The caller passes `{ NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL }` with static property access (required for Next.js build-time inlining of `NEXT_PUBLIC_*`). When the result is not ok, `app/layout.tsx` renders the `ConfigError` page naming each missing variable and nothing else (no shell, no providers); `proxy.ts` skips `updateSession`; the Supabase factories in `src/lib/supabase/*` are called only after the gate passes, so no request is sent (Req 1.10, 1.11).

## Components and Interfaces

### 1. Design system implementation

#### Theme tokens module

`src/theme/tokens.ts` is the single source of truth and, together with the generated `src/theme/tokens.css`, the only place in `app/` and `src/` allowed to contain colour values, font family names, and radius values (Req 18.1). `scripts/check-tokens.ts` fails CI on a hex, `rgb()`/`rgba()`, or `hsl()`/`hsla()` literal, a Tailwind arbitrary colour value (`-[#...]`, `-[rgb(...)]`, `-[hsl(...)]`), a `font-family` declaration, or a literal radius outside `src/theme/`. `scripts/check-token-values.ts` asserts that the token values equal the approved hex tables (Req 18.2, 18.3).

**CSS pipeline** (Tailwind CSS 4.3.5 through `@tailwindcss/postcss` in `postcss.config.mjs`):

1. `scripts/generate-theme-css.ts` reads `tokens.ts` and writes `src/theme/tokens.css` with CSS custom properties: the light palette on `:root` (also emitted for `[data-theme="light"]` so a scoped light wrapper works), the dark palette on `[data-theme="dark"]`, plus `--radius-card`, `--radius-control`, `--radius-chip`, and the shadow token. The file is committed; `pnpm check:theme-css` regenerates it in memory and fails CI if the committed file differs.
2. `app/globals.css` contains `@import "tailwindcss";`, imports `tokens.css`, and maps the variables with `@theme inline` (colours such as `--color-bg`, `--color-surface`, `--color-ink`, `--color-accent-text`; fonts `--font-display`, `--font-sans`, `--font-mono`; radii), so utilities like `bg-surface`, `text-ink`, `border-border`, `font-display`, and `rounded-card` exist and switch with the theme without a rebuild.
3. Components use only these utilities or `var(--…)`; there is no inline colour anywhere else.

```ts
export const light = {
  background: '#F3F0E8', surface: '#FFFEFB', surfaceMuted: '#EAE6DC',
  ink: '#26302F', textMuted: '#6D746F',
  teal: '#55796E', tealText: '#405F56',
  ember: '#B96D52', emberAccessible: '#9F533D',
  brass: '#B5965D', border: '#DCD7CB',
  success: '#55796E', warning: '#A56E37', danger: '#A84E43',
} as const;

export const dark = {
  background: '#172629', surface: '#203538', surfaceRaised: '#263F42',
  text: '#F3F0E8', textMuted: '#C5C9BF',
  sage: '#638A81', sageText: '#91B2A7',
  coral: '#C97962', stone: '#B7BAA7', brass: '#B7A47B', border: '#3A5050',
} as const;
```

A semantic layer (`src/theme/semantic.ts`, pure data) maps both palettes onto one role set, which `generate-theme-css.ts` emits as the CSS variables that components use through Tailwind utilities: `bg`, `surface`, `surfaceAlt` (light `surfaceMuted`, dark `surfaceRaised`), `text`, `textMuted`, `accent` (teal/sage), `accentText` (tealText/sageText), `now` (ember/coral), `nowText` (emberAccessible/coral where contrast allows, see below), `future` (brass), `border`, `focus`, `statusSuccess`, `statusWarning`, `statusDanger`. Dark-theme status roles reuse `sageText` (success), `brass` (warning), and `coral` (danger), each always paired with a text label and icon (Req 18.20).

#### Contrast verification

Computed with the WCAG 2.x relative luminance formula at design time; a unit test (`theme/contrast.test.ts`) recomputes these values so a token change cannot silently break Requirement 18.5.

| Text token | On background | On surface | On muted / raised surface | Rule |
|---|---|---|---|---|
| light `textMuted` #6D746F | **4.21** | 4.76 | **3.85 (muted)** | Allowed on surface only. Forbidden on background and `surfaceMuted`; text there uses `ink`. |
| dark `textMuted` #C5C9BF | 9.27 | 7.67 | 6.67 (raised) | Passes on all dark surfaces; the theme-independent rule below still limits `text-text-muted` to surface |
| light `tealText` #405F56 | 6.17 | 6.97 | 5.64 (muted) | Allowed on all light surfaces |
| light `emberAccessible` #9F533D | 4.88 | 5.51 | **4.46 (muted)** | Allowed on background and surface only. Forbidden on `surfaceMuted`; components that sit on muted surfaces use `ink` for text and ember only for non-text marks. |
| dark `sageText` #91B2A7 | 6.78 | 5.61 | 4.88 (raised) | Allowed on all dark surfaces |
| light `teal`, `ember`, `warning`, `brass` | 4.24 / 3.43 / 3.77 / 2.46 | – | – | Not used for body-size text; used for nodes, lines, fills, icons with labels |
| dark `coral` #C97962 | 4.75 | 3.93 | 3.42 | Text use only on dark background; otherwise marks only |

The hex tokens are owner-locked, so pairs below 4.5:1 are forbidden pairings rather than colour changes. The contrast test asserts ≥ 4.5:1 for every permitted pair in a declared `TEXT_PAIRS` table and < 4.5:1 for every entry of `FORBIDDEN_PAIRS` (light `textMuted` on background 4.21 and muted 3.85, light `emberAccessible` on muted 4.46, dark `coral` on surface 3.93 and raised 3.42). Components follow theme-independent usage rules (`TEXT_UTILITY_RULES` in `src/theme/contrast.ts`) so a pairing that passes in one theme cannot fail in the other: `text-text-muted` only on `bg-surface` (4.76 / 7.67), `text-now-text` only on `bg-bg` (4.88 / 4.75). `scripts/check-tokens.ts` rejects `text-text-muted` with `bg-bg` or `bg-surface-alt` (rule `text-muted-on-bg-or-muted`) and `text-now-text` with `bg-surface` or `bg-surface-alt` (rule `now-text-off-page-bg`) in the same class literal or CSS block; text that inherits its background from an ancestor is checked by review of each usage.

#### Typography

| Role | Family (local files) | CSS variable | Fallback stack |
|---|---|---|---|
| Display / headings | Newsreader 72pt Regular and SemiBold (400, 600) | `--font-display` | `Georgia, serif` |
| UI / body (≥ 16 px on sm) | Source Sans 3 Regular, Semibold, Bold (400, 600, 700) | `--font-sans` | `system-ui, sans-serif` |
| Dates / metadata | IBM Plex Mono Regular and Medium (400, 500) | `--font-mono` | `ui-monospace, monospace` |

- Font files are the existing local TTFs under `assets/fonts/Newsreader/`, `assets/fonts/SourceSans3/`, and `assets/fonts/IBMPlexMono/`, with the SIL Open Font License text `OFL.txt` next to each family (Req 18.7). `src/theme/fonts.ts` loads them with `next/font/local` (`display: "swap"`, `variable: "--font-display"` and so on, `fallback` set to the stacks above); the root layout puts the three variable class names on `<html>`. Next.js self-hosts the files from the build output; no font CDN is contacted.
- With `display: "swap"`, text renders immediately in the fallback family and swaps when the file loads; if a file fails to load, the fallback stack stays in place and content remains usable (Req 18.8).

#### Spacing, radii, borders, shadows

- Spacing scale: 4, 8, 12, 16, 20, 24, 32, 40, 56. Horizontal gutters: 16 px on sm (Req 18.18), 20 px on md, centered column max 720 px on lg.
- Radii: `card: 12`, `control: 10`, `chip: 14` (all within 10–14 px). Borders: 1 px using `border`. Shadow: one token `{ blur: 12, opacity: 0.08, offsetY: 2 }` (Req 18.10). No blur filters, translucent panels, or gradients (Req 18.11).

#### Breakpoints and responsive shell

- `breakpoints.ts`: `sm: 0–599`, `md: 600–1023`, `lg: ≥ 1024` (Req 18.14), mapped to Tailwind `--breakpoint-md: 600px` and `--breakpoint-lg: 1024px` in `@theme`. Layout switches use CSS media queries, so the server-rendered HTML is correct before hydration; `useBreakpoint()` (client, `matchMedia`) exists only for behaviour that cannot be expressed in CSS.
- `AppShell` (`src/components/shell/`) renders `TopBar`, a `<main>` landmark, `BottomNav` (`<nav aria-label="Primary">`) with exactly Home, Timeline, Explore, Groups, Create (in that order) below 1024 px, and `Sidebar` (same `<nav>` items plus a central column) at 1024 px and up (Req 18.12, 18.13). Both navs are rendered by the server; CSS hides the one that does not apply. The active item (client component reading `usePathname()`) sets `aria-current="page"` and changes the icon (filled variant marker plus bold label) in addition to colour.
- Viewport rule: the page column uses `max-w-full` and `min-w-0`; images use `w-full` with `aspect-ratio`; long URLs use `overflow-wrap: anywhere` (Req 18.15). No `overflow-x: hidden` is used to mask overflow. The deferred browser-level check (Req 23.15, OD13) would assert `document.documentElement.scrollWidth <= innerWidth` at 360 and 390 px.

#### Timeline components (`src/components/timeline`)

| Component | Behaviour |
|---|---|
| `TimelineSpine` | A 2 px vertical line in `accent`, left-aligned on sm (x = 24 px), centered on lg. Always visible at ≥ 360 px (Req 17.2). |
| `TimelineNode` | 12 px circle on the spine; filled for past, ring for future, `now` color for the present marker. Includes an accessible label "Opened 12 Mar 2026" etc. |
| `PhotoCard` | Image (aspect 4:3, `alt` from user description or "<item type>, <date>", Req 17.11) above the card text on sm, beside it on md+. Connected to its node by a 16 px horizontal connector. |
| `CapsuleBridge` | SVG path from the seal node to the future opening node. `variant="sealed"` uses `strokeDasharray="6 6"`; `variant="opened"` is solid (Req 17.3, 17.15, 13.16). The transition animates `strokeDashoffset` to solid in 400 ms. |
| `TimelineBranch` | Rendered only when a node has ≥ 2 distinct contributor Reflections or Event continuations, one entry per item (Req 17.7). |
| `PresentMarker` | Labeled "Now" with the local date in IBM Plex Mono. |

Grouping (`src/domain/timeline/group.ts`): `groupTimeline(items, now, timeZone)` returns `{ past, now, future }` using the local calendar day boundaries computed with `Intl.DateTimeFormat` for the User's time zone (Req 17.1). It is a pure function and a property-test target (Property 14).

#### Motion and reduced motion

- Allowed animations only: timeline node draw-in, seal closure, bridge completion, opening presentation unfold; each 150–600 ms (Req 18.22). They are declared in `src/theme/motion.ts` as CSS transitions and keyframes (durations and easings as tokens); a lint rule rejects `animation`/`transition` declarations and `animate-*` utilities outside `src/components/motion/`.
- Every animation is wrapped in `@media (prefers-reduced-motion: no-preference)` (Tailwind `motion-safe:`), so under `prefers-reduced-motion: reduce` elements render directly in the end state (Req 18.21). `useReducedMotion()` (client, `matchMedia`) is used only where JavaScript drives a transition, such as the bridge `strokeDashoffset`.

#### Focus, targets, keyboard, safe areas

- Semantic HTML primitives (`src/components/ui/`): actions are `<button>`, navigation is `<a>` through `next/link`, landmarks are `<header>`, `<nav>`, `<main>`, `<footer>`, and every form control has a `<label>` (or `aria-labelledby`) and an `aria-describedby` error slot. No clickable `<div>`.
- Focus indicator: a global `:focus-visible` ring, 2 px outline with 2 px offset in `ink` (light, ≥ 10.9:1 on all light surfaces) and `text` (dark, ≥ 9.8:1), both above the 3:1 minimum (Req 18.25).
- Every `Button`, `Field`, link-styled action, and nav item has `min-height: 44px` and `min-width: 44px` (Tailwind `min-h-11 min-w-11`); inline paragraph links are exempt (Req 18.16). Actions never depend on hover (Req 18.17).
- Safe areas and keyboard (Req 18.19): the root layout exports `viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content' }`; `BottomNav`, `TopBar`, and sticky actions pad with `env(safe-area-inset-*)`. With `resizes-content` the layout viewport shrinks when the on-screen keyboard opens; focused fields get `scroll-margin-block` equal to the nav height, and `Field` calls `scrollIntoView({ block: 'nearest' })` on focus. `useKeyboardInset` (client, `visualViewport.resize`) is a fallback for browsers that ignore `interactive-widget`.

#### Icon family

`lucide-react` (exact pin, line icons as inline SVG) wrapped by `Icon` with a fixed `strokeWidth={1.75}`, `aria-hidden` unless it carries meaning, and sizes 16/20/24 (Req 18.9). Lucide includes the lock, hourglass, and archive variants needed for sealing states. A lint rule forbids importing `lucide-react` outside `Icon`.

#### Theme preference

`ThemeProvider` (client component in `src/theme/ThemeProvider.tsx`) wraps next-themes 0.4.6 with `attribute="data-theme"`, `defaultTheme="system"`, `enableSystem`, and `disableTransitionOnChange`. The preference `'system' | 'light' | 'dark'` comes from the Profile (`profiles.theme`) and is mirrored in next-themes' local storage for first paint; next-themes sets `data-theme` on `<html>` with an inline script before hydration, so there is no flash of the wrong theme (`<html suppressHydrationWarning>`). Changing the preference calls `setTheme` and `update_profile`; the CSS variables switch immediately without reload (Req 18.4).

`ThenNowThemeScope` wraps the Then_vs_Now_Presentation in an element with its own `data-theme` attribute: `"dark"` when the stored preference is `system` or `dark`, `"light"` only when the explicit preference is `light` (Req 18.23, 18.24). Because the tokens are CSS custom properties and `@theme inline` utilities read `var(--…)`, the scoped attribute re-themes only that subtree; the theme change applies on the next render, well within 300 ms.

### 2. Client modules and interfaces

#### Data access

- Clients come from `@supabase/ssr` (see "Supabase in Next.js"): `createBrowserClient` in client components and `createServerClient` in Server Components, Server Actions, and Route Handlers. The session lives in cookies managed by `@supabase/ssr` and refreshed by `proxy.ts`; no session is kept in `localStorage`.
- `src/lib/api/rpc.ts` exposes one typed function per RPC, e.g. `api(supabase).voteEarlyOpen({ requestId, decision })`, taking either client. Each wrapper calls `supabase.rpc(name, args)` and converts errors through `toAppError()` (Error Handling).
- Server Components fetch the initial data for a page; client components hydrate TanStack Query with it and own subsequent refetches and mutations.
- TanStack Query keys: `['capsule', id]`, `['capsule', id, 'contributions']`, `['eor', capsuleId]`, `['notifications', 'unread']`, `['timeline', filter, direction]`, `['pulse', section]`, `['event', slug, 'records', phase]`, etc. Mutations invalidate the keys of the affected records; Realtime events invalidate the same keys.
- No authoritative capsule state is kept in local storage (product spec §11.5).

#### Turnstile widget

`src/components/auth/TurnstileWidget.tsx` is a plain client component. It loads the Cloudflare Turnstile script with `next/script` (`strategy="afterInteractive"`), renders the widget with `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, returns the token through an `onToken` callback, and exposes `reset()` for use after every failed attempt (tokens are single use). The auth forms pass the token as `options.captchaToken` (see "CAPTCHA and anonymous account cleanup"). If the site key is not configured, the widget renders "CAPTCHA is not configured" and the form stays disabled. No Turnstile secret exists in the Next.js app.

#### Image picker and client re-encode

`src/components/media/ImagePicker.tsx` (client component) uses `<input type="file" accept="image/jpeg,image/png,image/webp" multiple>`. Each selected file is decoded with `createImageBitmap(file, { imageOrientation: 'from-image' })`, so EXIF orientation is applied as pixel rotation, scaled so the longest side is at most 2,048 px, drawn to a canvas (`OffscreenCanvas` where available), and re-encoded with `convertToBlob`/`toBlob` to JPEG or WebP (PNG kept for images with transparency). Re-encoding is mandatory and drops all source metadata (Req 4.8). The re-encoded blob, not the original file, is uploaded to `capsule-staging`; `finalize-media` then validates it (C5 5a). While `MEDIA_UPLOADS_ENABLED=false` the picker is not rendered and photo contributions show `TT_MEDIA_UNAVAILABLE` text (Req 4.25, 4.26).

#### Shared domain module interfaces

```ts
// src/domain/dates
export type Horizon = 'P30D' | 'P6M' | 'P1Y' | 'P3Y' | 'P5Y';
export type FillingWindow = 'P7D' | 'P30D';
export function addHorizonReference(sealedAtUtcMs: number, h: Horizon): number; // reference model only
export function formatLocal(instantIso: string, tz?: string): { text: string; zoneLabel: string; isUtcFallback: boolean };

// src/domain/contract
export interface ContractVersion {
  schema: 'tt-contract/1'; version: number; fillingPeriod: FillingWindow;
  sealingDeadline: string;               // ISO 8601 UTC, millisecond precision, 'Z'
  openingHorizon: Horizon; visibility: 'GROUP_PRIVATE' | 'PUBLIC_ON_OPENING';
  allowedTypes: ContributionType[];      // non-empty, canonical enum order, no duplicates
  linkedEventId: string | null; earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS';
}
export function serializeContract(c: ContractVersion): string;                    // Capsule_Contract_Serializer
export function parseContract(s: string): Result<ContractVersion, ContractParseError>; // Capsule_Contract_Parser
export function printContract(c: ContractVersion, ctx: PrintContext): ContractText;   // Capsule_Contract_Printer
export interface ContractParseError { field: string; reason: 'missing' | 'malformed' | 'not_allowed' | 'invalid_timestamp' | 'not_json'; }

// src/domain/vote
export type Decision = 'ACCEPT' | 'REJECT';
export function resolveEarlyOpen(roster: string[], votes: Map<string, Decision>, now: number, expiresAt: number):
  'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

// src/domain/validation
export function validateSignUp(email: string, password: string): FieldErrors;
export function validateHandle(h: string): 'ok' | 'format';
export function validateProfileEdit(e: ProfileEdit): FieldErrors;       // all fields, whole-edit semantics
export function validateSourceUrl(u: string): 'ok' | 'empty' | 'too_long' | 'malformed' | 'scheme' | 'credentials';

// src/domain/timeline
export function groupTimeline(items: TimelineItem[], nowMs: number, tz: string): { past; now; future };
export function branchEntries(node: TimelineNode): BranchEntry[] | null;  // null when < 2

// src/domain/notifications
export function formatUnreadBadge(count: number): string | null;          // null for 0, '1'..'99', '99+'
```

`resolveEarlyOpen` is the reference model; the authoritative resolution is SQL (`public.vote_early_open_request`). Property 1 runs the model and the SQL function on the same generated inputs.

#### Contract canonical format (Req 25.1–25.5)

- A JSON object with keys in exactly this order: `schema`, `version`, `fillingPeriod`, `sealingDeadline`, `openingHorizon`, `visibility`, `allowedTypes`, `linkedEventId`, `earlyOpeningRule`.
- No insignificant whitespace; UTF-8; strings escaped as JSON (`\"`, `\\`, control characters as `\u00XX`); `linkedEventId` lowercase UUID or `null`; `allowedTypes` in the enum order `text, prediction, photo, source_link, video_link`; timestamps `YYYY-MM-DDTHH:MM:SS.sssZ`.
- Parser: `JSON.parse` inside try/catch → `not_json`; then field-by-field validation in the key order above, returning the first failing field (Req 25.3). Unknown extra keys → `malformed` on field `"<root>"`. The parser never returns a partial object and never writes.
- Printer: produces `ContractText { sections: { title, lines[] }[] }` stating every field, the opening date rule "sealing timestamp plus opening horizon", the exact Opening_Timestamp once sealed (from context), the unanimous early-opening rule, member rights, immutability after sealing, the publication consent rule, the AI_Processing_Consent rule (each contributor controls only their own Contributions, Req 28.10), and the minimum of 2 Accepted_Members at the Sealing_Deadline (Req 5.6, 5.7, 25.4). Dates render with `formatLocal`.

### 3. Backend function conventions

- Schemas: `public` (exposed RPCs only, no tables except those read directly), `app` (helper functions, not exposed through the Data API), `private` (worker-only functions such as `process_due_*`, `claim_ai_jobs`), plus the tables. Tables live in `public` so PostgREST can serve `SELECT` with RLS.
- Every function: `SECURITY DEFINER` only when needed, `SET search_path = ''`, fully qualified identifiers, `auth.uid()` as the only identity source (Req 2.15, 27.3). Every `SECURITY DEFINER` function begins with an explicit authorization check (`app.require_*`) before it reads or writes anything. The complete function registry with caller roles and authorization rules is in "Design Verification Checklist" (b), and a pgTAP test enumerates `pg_proc` to assert that every `SECURITY DEFINER` function has `proconfig` containing `search_path=""`, that `PUBLIC` has no `EXECUTE`, and that its grants equal the registry.
- Privileges: migrations run `REVOKE ALL ON ALL TABLES/FUNCTIONS/SEQUENCES IN SCHEMA public FROM anon, authenticated, public;` and `ALTER DEFAULT PRIVILEGES ... REVOKE EXECUTE ON FUNCTIONS FROM public, anon, authenticated` (Supabase grants execute on new public functions by default). Each RPC then gets an explicit `GRANT EXECUTE ... TO authenticated` (and `anon` only for public read RPCs). `private.*` functions are granted to `service_role` only. `app.*` helpers used inside RLS expressions get `GRANT USAGE ON SCHEMA app` and `EXECUTE` to `anon, authenticated`; they are not reachable through PostgREST because `app` is not an exposed schema.
- Identity helpers:
  - `app.uid()` = `auth.uid()`.
  - `app.is_anon_session()` = `coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)`.
  - `app.is_full_user()` = `auth.uid() IS NOT NULL AND NOT app.is_anon_session()` AND a `profiles` row with `kind = 'user'` exists.
  - `app.is_admin()` = `app.is_full_user() AND EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid())`.
- RPC template:

```sql
create function public.<name>(<args>) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_now timestamptz;
begin
  perform app.require_full_user();                -- or app.require_demo_operator(<sandbox>)
  -- 1. lock rows in a fixed order: capsule → request → member rows
  -- 2. app.materialize_capsule(capsule_id)  -- persist effective transitions first
  -- 3. v_now := app.clock_for(<sandbox_id of target>)
  -- 4. validate role, state, contract version, dates; on failure: perform app.fail('TT_<CODE>', jsonb detail)
  -- 5. write rows; 6. app.audit(...); 7. app.notify(...) (idempotent)
  return jsonb_build_object('ok', true, ...);
end $$;
```

- `app.fail(code, detail)` raises `SQLSTATE 'P0001'` with `MESSAGE = code` and `DETAIL = detail::text`. Any exception aborts the whole transaction, so validation failures leave stored data unchanged (Req 27.8).
- `app.audit(action, target_type, target_id, metadata, actor_kind, sandbox_id)` (migration 0001; the last two arguments are optional): `SECURITY DEFINER`, appends one `public.audit_log` row in the caller's transaction (a failed insert fails the operation). `actor_id = auth.uid()` (null for worker calls); `actor_kind` is the given value or derived (no uid: `system`; anonymous Auth session: `demo_operator`; otherwise `user`; Admin RPCs pass `admin`); `demo_scope` and `sandbox_id` follow `p_sandbox_id`. It references `public.audit_log` (task 5.6) by late binding, so it must not be called before that table exists. No API role has EXECUTE on `app.fail` or `app.audit`.

### 4. RPC function catalogue

Notation: **Actor** = who may call; **Locks** = rows locked `FOR UPDATE`; **Side effects** = audit (A) and notifications (N). All times come from `app.clock_for(sandbox_id)` (Server_Time for non-demo rows). All RPCs run in one transaction (Req 27.7).

#### Profiles and auth

| RPC | Actor | Validations | Side effects | Error codes |
|---|---|---|---|---|
| trigger `app.on_auth_user_created` (on `auth.users` insert) | system | Skip when `is_anonymous` (an anonymous identity gets a `demo_operator` profile only when `demo_start` runs, so it can own sandbox rows that reference `profiles`); generate handle from email local part: lowercase, non-`[a-z0-9_]` → `_`, trim to 24, pad to ≥ 3, append `_` + 4 random digits until unique | Profile row with display name = handle, theme `system` | – |
| `update_profile(p_handle, p_display_name, p_bio, p_avatar_path, p_theme)` | full User, own profile | All fields validated together; any failure rejects the whole edit with a list of field errors (Req 2.9–2.11). Avatar path must be in bucket `avatars` under `<uid>/`, object size ≤ 3 MB and MIME in the allowed list (read from `storage.objects.metadata`). | – | `TT_VALIDATION` (detail `{fields:{handle:'format'|'taken', displayName:'length', …}}`) |
| `acknowledge_event_room_notice()` | full User | – | Sets `profiles.event_room_notice_ack_at` | – |

Auth flows (sign-up, sign-in, resend verification, sign-out, anonymous sign-in) use supabase-js Auth APIs directly; see Error Handling for code mapping (Req 2.1–2.7, 2.13, 2.18). Supabase Auth settings: confirm email on, minimum password length 8, email/password provider on, anonymous sign-ins on, rate limits at defaults or stricter, and CAPTCHA protection on with the Cloudflare Turnstile provider (dashboard setting; the Turnstile **secret key** is entered only there).

##### CAPTCHA and anonymous account cleanup

- **Sign-up and anonymous demo sign-in** (Req 2.21, 2.22): the auth form (client component, browser Supabase client) renders `TurnstileWidget` and passes the widget token as `options.captchaToken` to `supabase.auth.signUp({ email, password, options: { captchaToken } })` and `supabase.auth.signInAnonymously({ options: { captchaToken } })`. Supabase Auth verifies the token with Turnstile server-side. A missing or invalid token yields an Auth error, no account and no session are created, and the UI shows "The CAPTCHA check failed. Try again." (error code `AUTH_CAPTCHA_FAILED`, mapped from the Auth `captcha_failed` error). The widget is reset after every failed attempt because a token is single use.
- **Password sign-in, resend and reset** (Req 2.21, 2.23; OD9 DECIDED, option A): the sign-in screen renders `TurnstileWidget` and passes `options: { captchaToken }` to `signInWithPassword`. The same widget and option are used for `resend` (verification email) and `resetPasswordForEmail` if implemented, because GoTrue gates `/recover`, `/resend`, `/magiclink`, and `/otp` under the same project-wide switch. Session refresh (`refresh_token` grant, including the refresh performed by `proxy.ts`) is exempt and sends no token; the service-role key bypasses the check. Tests must therefore use the anon key. Outstanding: the runtime matrix has not run and cannot run without a database environment (`docs/spikes/s2-ci-job.yml` is SUPERSEDED, it uses Docker); it can only be satisfied by an owner-approved isolated test strategy or hosted verification. Do not report S2 as passed until it has run. No hosted Auth setting is changed by this decision; enabling it on the dev project is the owner gate in task 7.9 after the keys (OD10) are created.
- **Keys**: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public, added to `.env.example` as a placeholder when the widget is built) is inlined in the client bundle. The secret key lives only in Supabase Auth settings and is never in the repository, the client bundle, the Next.js server, or any Edge Function.
- **Test keys** (Req 23.46): any future test environment uses Cloudflare's published dummy keys. The "always passes" site key `1x00000000000000000000AA` with the secret `1x0000000000000000000000000000000AA` would go into the Auth config of an owner-approved isolated test environment (DEFERRED; none exists, no local or Docker stack is permitted, and the hosted dev project's Auth settings are not changed for tests), and the "always fails" secret `2x0000000000000000000000000000000AA` is used by the negative tests. Tests that call Auth directly use the anon key (never the service-role key, which bypasses CAPTCHA) and send the dummy token `XXXX.DUMMY.TOKEN.XXXX` as `captchaToken`. These dummy keys are public by design and carry no risk; the production keys are created by the owner (OD10).
- **Expired anonymous Auth user cleanup** (Req 20.34), a Due_Worker step performed by the `due-worker` Edge Function:
  1. SQL function `private.list_expired_anonymous_users(p_limit)` (service role only) returns Auth user ids where `auth.users.is_anonymous = true` **and** the user's `demo_sandboxes` row has `expires_at ≤ now()` (or was already deleted) **and** the user holds no data outside a sandbox. "No data outside a sandbox" is evaluated by `private.anonymous_user_has_foreign_data(uid)`, which checks every table with an author, owner, member, or recipient column for rows where `demo_scope <> 'sandbox'` (or `sandbox_id` is null) referencing the user. The check list is generated from a catalogue table `private.user_reference_columns`, and a pgTAP test asserts that every `public` column that references `profiles(id)` or `auth.users(id)` is registered there, so a new table cannot silently bypass the check.
  2. For each id returned (in batches of at most 50), the Edge Function calls the **Auth admin API** `supabase.auth.admin.deleteUser(id)` with the service-role client. The Auth admin API is chosen over a SQL `DELETE FROM auth.users` because it goes through the supported Auth service (sessions, identities, refresh tokens, and MFA rows are cleaned by GoTrue and the schema is not Supabase-internal API surface), and the service-role key never leaves the Edge Function. A SQL delete by a restricted role was evaluated and rejected: it needs a role with write access to the `auth` schema and bypasses GoTrue's invariants for a marginal speed gain that the 50-per-run batch does not need.
  3. The function re-checks eligibility immediately before each delete (the user may have started a new sandbox), skips and reports ineligible ids, and records failures in `worker_errors` without stopping the run. Non-anonymous users are never selected, and an anonymous user that holds any non-sandbox data is skipped.
  4. Deleting the Auth user cascades to `profiles` (`ON DELETE CASCADE` on `auth_user_id`) and, through the profile, to rows that exist only in a sandbox; the sandbox itself has already been deleted by step 3 of the Due_Worker (see "Due_Worker body").

#### Capsule lifecycle

| RPC | Actor | Locks | Validations | Side effects | Error codes |
|---|---|---|---|---|---|
| `create_personal_capsule(p_title, p_description, p_filling_window, p_opening_horizon, p_event_id)` | full User | – | Options in allowed sets; title 1–120 | Capsule DRAFT, visibility PRIVATE, `kind='personal'`, owner = uid (no client visibility input, Req 3.1, 14.2) | `TT_VALIDATION` |
| `start_filling(p_capsule_id)` | owner | capsule | DRAFT | FILLING; `sealing_deadline = now + window` (Req 3.4). A | `TT_STATE` |
| `set_personal_horizon(p_capsule_id, p_horizon)` | owner | capsule | Effective DRAFT/FILLING before deadline (Req 3.19) | A | `TT_CAPSULE_SEALED_DATES` (Req 3.9) |
| `set_personal_visibility(p_capsule_id, p_visibility, p_confirmed boolean)` | owner | capsule | Effective DRAFT/FILLING; `p_confirmed = true` (Req 14.3) | A (consent change) | `TT_CONFIRMATION_REQUIRED`, `TT_CAPSULE_SEALED` |
| `preview_seal(p_capsule_id)` | owner | – | Effective FILLING | Returns `{ sealed_at: now, opens_at: app.add_horizon(now, h) }` | `TT_STATE` |
| `seal_personal_capsule(p_capsule_id, p_expected_opens_at)` | owner | capsule | Personal; effective FILLING; `now < sealing_deadline`; computed `opens_at` within the same minute as `p_expected_opens_at` (else `TT_CONFIRMATION_STALE` so the confirm step re-displays exact dates, Req 3.8) | SEALED, `sealed_at = now`, `opens_at = app.add_horizon(now, h)` (Req 3.5, 3.7). A, N (capsule sealed) | `TT_GROUP_MANUAL_SEAL` if group (Req 5.12), `TT_CAPSULE_SEALED` |
| `create_group_capsule(p_title, p_description, p_filling_period, p_opening_horizon, p_visibility, p_allowed_types, p_event_id)` | full User | – | Options from platform lists; ≥ 1 allowed type (Req 5.1, 5.2, 5.5) | DRAFT group capsule with draft terms; no Contract_Version yet | `TT_VALIDATION` |
| `confirm_group_contract(p_capsule_id)` | Group_Creator | capsule | DRAFT | Contract_Version 1 created with `sealing_deadline = date_trunc('milliseconds', now) + period` (client deadline ignored, Req 5.3, 5.4); creator added as ACCEPTED member with version 1 and `accepted_at` (Req 5.8); status FILLING; `in_force_version = 1`. A | `TT_STATE` |
| `propose_contract_version(p_capsule_id, p_opening_horizon, p_visibility, p_allowed_types, p_event_id)` | Group_Creator | capsule | Effective FILLING before deadline; no pending proposal (Req 5.17); at least one changeable term differs from the in-force version; filling period and deadline are copied unchanged from the in-force version (Req 5.16, see note below) | New version `n+1`; creator acceptance recorded (Req 5.13). A, N (proposed Contract_Version to each other member) | `TT_PROPOSAL_PENDING`, `TT_DEADLINE_IMMUTABLE`, `TT_CAPSULE_SEALED` |
| `accept_contract_version(p_capsule_id, p_version)` | Accepted_Member | capsule | Version is the pending proposal; before deadline | Acceptance row; if every current Accepted_Member has accepted → `in_force_version = p_version` (Req 5.18). A | `TT_NOT_MEMBER`, `TT_VERSION_NOT_PENDING`, `TT_CAPSULE_SEALED` |
| `cancel_capsule(p_capsule_id)` | owner (personal) or Group_Creator | capsule | Effective DRAFT, or FILLING before deadline (Req 3.15, 3.16) | CANCELLED; contributions retained; INVITED invitations → EXPIRED; A; N (capsule cancelled to other Accepted_Members and to Invitees that were INVITED, Req 5.21) | `TT_CANNOT_CANCEL` |

The deadline-change prohibition (Req 5.16) is structural: `propose_contract_version` has no filling period or deadline parameter, and a generic `propose_contract_terms(jsonb)` path does not exist. If a future client sends those keys through an extended signature, the function raises `TT_DEADLINE_IMMUTABLE`.

#### Invitations and membership

| RPC | Actor | Locks | Validations | Side effects | Error codes |
|---|---|---|---|---|---|
| `invite_member(p_capsule_id, p_invitee_handle)` | Group_Creator, full User | capsule | Effective FILLING before deadline; invitee is a full User profile, not the creator; no INVITED/ACCEPTED invitation exists (unique partial index backs this, Req 6.2, 6.3) | Invitation INVITED, `expires_at = least(now + 14 days, sealing_deadline)` (Req 6.1). N (capsule invitation) | `TT_NOT_CREATOR`, `TT_ALREADY_INVITED`, `TT_STATE` |
| `accept_invitation(p_invitation_id, p_contract_version)` | Invitee | capsule, invitation | Effective INVITED (`now < expires_at`), `now < sealing_deadline`, `p_contract_version = in_force_version` (Req 6.6–6.8) | ACCEPTED, `accepted_version`, `accepted_at`; member joins roster. A. N (contract acceptance → Group_Creator) | `TT_VERSION_STALE` (Req 6.7), `TT_INVITATION_EXPIRED`, `TT_CAPSULE_SEALED`, `TT_INVITATION_CLOSED` |
| `decline_invitation(p_invitation_id)` | Invitee | invitation | Effective INVITED | DECLINED. N (contract decline → Group_Creator) (Req 6.9) | `TT_INVITATION_CLOSED` |

Members are never removed in the MVP: there is no remove-member RPC, so the roster can only grow until the deadline and is frozen after it (Req 6.15).

#### Contributions, consents, reflections

| RPC | Actor | Locks | Validations | Side effects | Error codes |
|---|---|---|---|---|---|
| `add_contribution(p_capsule_id, p_type, p_text, p_prediction_text, p_video_url, p_source jsonb, p_event_id)` | owner or Accepted_Member | capsule (share lock) | Effective FILLING, `now < sealing_deadline` (Req 4.1–4.3, 3.11); type permitted; text 1–10,000 (Req 4.6); video URL http(s) ≤ 2,048 (Req 4.15); source URL rules (Req 11.5) and commentary ≤ 2,000; content check (Req 19.11) | Metadata row (`publish_publicly=false`, `ai_processing_consent=false`, `created_at=now`) + payload row (Req 4.4). If content check fails: stored with `content_check_status='failed'`, system report OPEN, N (content check notice) (Req 19.12). If group: N (new group Contributions, dedupe-while-unread, Req 16.16, 16.17). If source link: Source_Card row with `metadata_status='pending'`; the client then calls `fetch-source-metadata`. | `TT_CAPSULE_SEALED`, `TT_NOT_MEMBER`, `TT_TYPE_NOT_ALLOWED`, `TT_VALIDATION` |
| `edit_contribution(p_contribution_id, …)` / `delete_contribution(p_contribution_id)` | author only (not creator, not Admin, Req 4.19) | capsule, contribution | Effective FILLING before deadline (Req 4.18) | Payload update / row delete (cascade to media rows; the permanent Storage objects are removed by the Due_Worker orphan-cleanup step through the Storage API) | `TT_NOT_AUTHOR`, `TT_CAPSULE_SEALED` |
| `set_publish_publicly(p_contribution_id, p_value)` | author only | contribution | `true` allowed only while editable (Req 14.9, 14.17); `false` allowed any time on a Group_Capsule (withdrawal, Req 14.10) | A (consent change). Public_Output reads re-evaluate per query, so removal is immediate | `TT_NOT_AUTHOR`, `TT_CONSENT_LOCKED` |
| `set_ai_processing_consent(p_contribution_id, p_value)` | author only | contribution | Editable only (Req 28.2–28.4); independent of `publish_publicly` (Req 28.8) | `true` → enqueue capture job if eligible; `false` → set pending job and snapshot to `not_requested`. A | `TT_NOT_AUTHOR`, `TT_CONSENT_LOCKED` |
| `private.finalize_media_asset(p_uploader uuid, p_contribution_id, p_staging_path, p_final_path, p_mime, p_size, p_width, p_height, p_checksum)` (**service role only**; no client grant; called by the `finalize-media` Edge Function after it has processed the file, Req 4.21, 4.22) | `service_role` (worker); the *uploader identity is passed explicitly and re-verified inside the function* | contribution, capsule | Re-checks, in one transaction, that `p_uploader` is the contribution author and the capsule owner or Accepted_Member, the capsule Effective_Status is FILLING and `now < sealing_deadline`, the capsule is not in a sandbox (Req 20.29), the contribution has < 5 assets (Req 4.7), `MEDIA_UPLOADS_ENABLED` is true, MIME ∈ jpeg/png/webp, size ≤ 3,145,728, width and height ≤ 2,048, `p_staging_path` is under `staging/<capsule_id>/<p_uploader>/` and `p_final_path` under `capsule/<capsule_id>/<contribution_id>/` | `media_assets` row (Req 4.16, 4.22). A | `TT_MEDIA_TOO_LARGE`, `TT_MEDIA_TYPE`, `TT_MEDIA_LIMIT`, `TT_MEDIA_DIMENSIONS`, `TT_CAPSULE_SEALED`, `TT_NOT_MEMBER`, `TT_DEMO_UPLOADS_DISABLED` |
| `add_reflection(p_contribution_id, p_body)` | owner or Accepted_Member | – | Capsule effective OPENED; body 1–5,000 (Req 13.11, 13.12) | New `contribution_reflections` row; original untouched (Req 13.13). N (Then-vs-Now Reflection to other members of a group, Req 16.18) | `TT_VALIDATION`, `TT_NOT_OPENED` |

#### Early opening

| RPC | Actor | Locks | Validations | Side effects | Error codes |
|---|---|---|---|---|---|
| `create_early_open_request(p_capsule_id, p_proposed_open_at)` | member of frozen roster | capsule | `app.materialize_capsule` first; effective SEALED (Req 7.1); `proposed > now` (Req 7.3); `proposed < effective opens_at` (Req 7.4); no PENDING request (effective, Req 7.5, partial unique index) | Request PENDING, `expires_at = least(now + 168 h, proposed)` (Req 7.6); no vote recorded for the requester (Req 7.24). A. N (early-opening request to every roster member including the requester, Req 7.7) | `TT_NOT_MEMBER`, `TT_DATE_NOT_FUTURE`, `TT_DATE_NOT_EARLIER`, `TT_REQUEST_PENDING`, `TT_STATE` |
| `vote_early_open_request(p_request_id, p_decision)` | member of frozen roster | capsule, then request (`SELECT … FOR UPDATE`, fixed order) | Request belongs to the capsule (Req 7.12); effective state PENDING (`now < expires_at`, Req 7.23, 7.27); voter on roster (Req 7.10); unique `(request_id, voter_id)` (Req 7.11) | See resolution algorithm below. A. N (outcome to every roster member when terminal, Req 7.15) | `TT_NOT_ELIGIBLE`, `TT_REQUEST_CLOSED`, `TT_DUPLICATE_VOTE`, `TT_WRONG_CAPSULE` |

Vote resolution (inside the same transaction, Req 7.13, 7.14, 7.25):

```text
lock capsule row; lock request row
if request.status <> 'PENDING' or v_now >= request.expires_at: fail TT_REQUEST_CLOSED
insert vote (unique violation → TT_DUPLICATE_VOTE)
if decision = REJECT: request.status := REJECTED, closed_at := v_now
else if count(ACCEPT votes) = count(app.frozen_roster(capsule)):
     request.status := APPROVED, closed_at := v_now
     capsule.opens_at := request.proposed_open_at   -- the only writer of opens_at after seal (Req 7.28)
audit; if terminal: notify roster (idempotency key 'eor_outcome:<request>:<recipient>')
```

Concurrency (Req 7.26, 23.28): every vote transaction takes the same two row locks in the same order, so votes on one request are serialized. The second transaction re-reads the request after the first commits (READ COMMITTED re-check under `FOR UPDATE`), sees a terminal status, and fails with `TT_REQUEST_CLOSED`. Duplicate concurrent votes by the same member are stopped by the unique constraint even before the lock. The Opening_Timestamp is written at most once because only the transition PENDING → APPROVED writes it, and that transition can happen only once per request. No RPC lets the Group_Creator or an Admin close a request or set `opens_at` (Req 7.29, 27.38).

#### Event Rooms and follows

| RPC | Actor | Validations | Side effects | Error codes |
|---|---|---|---|---|
| `add_event_record(p_event_id, p_kind, p_subkind, p_text, p_source jsonb)` | full User with `event_room_notice_ack_at` set | `app.allowed_record_kind(event, now)` must equal `p_kind` (Req 9.4, 9.6, 9.9, 9.11–9.14); text 1–2,000; content check (reject on fail, Req 19.16) | Event_Record with `kind` from server; N (Event-activity to Followers except the author, dedupe-while-unread, Req 26.12–26.14); AI capture job (Req 28.9) | `TT_PREDICTION_CUTOFF`, `TT_EVENT_WINDOW`, `TT_REFLECTION_NOT_OPEN`, `TT_CONTENT_CHECK`, `TT_NOTICE_REQUIRED` |
| `edit_prediction(p_record_id, p_text)` / `delete_prediction(p_record_id)` | author | Kind prediction, `now < prediction_cutoff_at` (Req 9.7, 27.40) | – | `TT_PREDICTION_FROZEN`, `TT_NOT_AUTHOR` |
| `add_event_post(p_event_id, p_parent_post_id, p_text)` | full User with notice ack | Any phase (Req 9.16); 1–2,000; content check | Post; no follower notification (Req 26.15) | `TT_CONTENT_CHECK` |
| `edit_event_post` / `delete_event_post` | author | – | – | `TT_NOT_AUTHOR` |
| `save_post_to_event_record(p_post_id)` | post author | Kind allowed now (Req 10.6) | New Event_Record copying the text with its own `created_at`; `saved_from_post_id` set; post unchanged (Req 10.4, 10.7) | `TT_NOT_AUTHOR`, `TT_PHASE_DISALLOWS` |
| `add_item_to_capsule(p_source_type, p_source_id, p_capsule_id)` | author of the post/record | Capsule effective FILLING, caller is owner or Accepted_Member, type permitted (Req 10.8, 10.9) | Contribution copy linked to source, consents false | `TT_CAPSULE_SEALED`, `TT_NOT_MEMBER`, `TT_TYPE_NOT_ALLOWED` |
| `save_event_source_card(p_event_id, p_url, p_commentary, p_record_id)` | full User | URL rules, commentary ≤ 2,000 | Source_Card bound to the Event (Req 8.7); never creates an Event (Req 8.14) | `TT_VALIDATION` |
| `set_source_manual_metadata(p_source_card_id, p_title, p_publisher, p_published_on)` | author | Card status `metadata_unavailable`; title 1–300, publisher 0–200 (Req 11.14) | `metadata_status='user_entered'` | `TT_VALIDATION` |
| `follow_event(p_event_id)` | full User | Event exists, non-sandbox (or own sandbox) | `INSERT … ON CONFLICT (user_id, event_id) DO NOTHING`; returns ok either way (Req 26.1, 26.4) | `TT_SIGN_IN_REQUIRED` for anonymous (Req 26.6) |
| `unfollow_event(p_event_id)` | full User | – | `DELETE … WHERE user_id = uid AND event_id = p_event_id`; ok even if 0 rows (Req 26.2, 26.5, 26.16) | – |
| `admin_upsert_event(…)` | Admin | Category enum, slug format, dates (Req 8.1–8.5, 8.9–8.11) | A | `TT_FORBIDDEN`, `TT_VALIDATION` |

#### Reads that need server-side shaping

Plain lists use direct `SELECT` through RLS (events, event records, posts, notifications, follows). These RPCs return shaped, paginated data with keyset cursors (`(timestamp, id)` encoded as an opaque base64 string) and page size 20 (Req 8.17, 9.21, 15.6, 16.8, 17.8, 19.5):

| RPC | Purpose |
|---|---|
| `list_explore_events(p_category, p_cursor)` | Events with phase (anon allowed) |
| `list_recent_public_capsules(p_cursor, p_days)` | Public_Output capsules (Explore uses no day limit; Home uses 30 days, Req 15.5) |
| `get_public_capsule(p_capsule_id)` | One opened Public_Output capsule with its Public_Output contributions (`app.contribution_in_public_output`), public author fields only; `TT_NOT_FOUND` otherwise (anon allowed) |
| `get_archive_pulse_section(p_section, p_cursor)` | One section per call so a failure is isolated (Req 15.9) |
| `get_timeline(p_filter, p_direction, p_cursor)` | `p_filter ∈ {all, mine, groups, events}`; `p_direction ∈ {past, future}` from now; items exclude sealed payloads (Req 17.10) |
| `get_capsule_overview(p_capsule_id)` | Effective status, dates, contract, roster or roster count (Invitee), EOR status and non-voters (Req 7.21, 27.19, 27.21) |
| `get_presentation(p_contribution_id)` | Then_vs_Now sections filtered to what the caller may read (Req 13.19, 27.25) |
| `get_annual_record(p_year)` | Eligible items only (Req 22.4–22.6) |
| `count_unread_notifications()` | Badge count |

#### Notifications, reports, moderation

| RPC | Actor | Behaviour | Error codes |
|---|---|---|---|
| `mark_notification_read(p_notification_id)` | recipient | `read_at = coalesce(read_at, now())`; returns `{ related_type, related_id, accessible }` where `accessible` is evaluated with the caller's rights at Server_Time (Req 16.9, 16.10) | `TT_NOT_FOUND` |
| `report_content(p_target_type, p_target_id, p_category, p_comment)` | full User | Target readable by caller (`app.can_read_target`, Req 19.13); category in list; comment ≤ 1,000; not own content; no OPEN report by the same reporter on the same target (partial unique index, Req 19.4) | `TT_VALIDATION`, `TT_ALREADY_REPORTED`, `TT_FORBIDDEN` |
| `admin_list_reports(p_cursor)` | Admin | OPEN reports oldest first, 20 per page (Req 19.5) | `TT_FORBIDDEN` (Req 19.6) |
| `admin_get_report_target(p_report_id)` | Admin | For targets that are **not** capsule Contributions (Event_Records, Event_Posts, Event_Room Source_Cards, reflections of opened capsules): returns the target for an OPEN report. If the report targets a capsule Contribution (or its Source_Card or media), the function returns only the target type and id and tells the client to use `admin_inspect_reported_contribution`; it never returns Contribution payloads (Req 27.36, 27.37) | `TT_FORBIDDEN`, `TT_USE_INSPECT_RPC` |
| `admin_inspect_reported_contribution(p_report_id, p_reason)` | Admin (dedicated report-review function, Req 27.43) | See the detailed contract below | `TT_FORBIDDEN`, `TT_VALIDATION`, `TT_REPORT_NOT_OPEN`, `TT_REPORT_TARGET_MISMATCH`, `TT_NOT_FOUND` |
| `admin_authorize_media_view(p_report_id, p_asset_id, p_reason)` | Admin; companion of the inspect function, called only by `media-url` | Same Admin, OPEN report, and reason checks; asset must belong to the reported Contribution; writes `admin_inspect_media` audit entry in the same transaction; returns the storage path only | `TT_FORBIDDEN`, `TT_VALIDATION`, `TT_REPORT_NOT_OPEN`, `TT_REPORT_TARGET_MISMATCH`, `TT_NOT_FOUND` |
| `admin_moderate(p_report_id, p_action, p_reason)` | Admin | `p_action ∈ {restrict, quarantine}`; reason 1–500; sets target `moderation_state`; report RESOLVED; `moderation_actions` + audit row with resulting visibility (Req 19.7, 19.9, 19.10, 19.15) | `TT_VALIDATION`, `TT_FORBIDDEN` |
| `admin_dismiss_report(p_report_id)` | Admin | DISMISSED; audit (Req 19.8) | `TT_FORBIDDEN` |
| `admin_add_annual_item(p_year, p_contribution_id)` | Admin | Eligibility (Req 22.4) | `TT_NOT_ELIGIBLE`, `TT_FORBIDDEN` (Req 22.7) |

##### `admin_inspect_reported_contribution(p_report_id uuid, p_reason text)` (Req 27.43–27.45, 19.10, 19.14, 3.20)

This is the **only** Admin read path to Contribution payloads and media. Admins hold no `SELECT` privilege and no RLS policy on `contribution_payloads`, `media_assets`, `capsule_contributions`, or Contribution-parent `source_cards`; the Admin column of the RLS matrix reads "RPC only" for those tables.

```sql
create function public.admin_inspect_reported_contribution(p_report_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.reports; c public.capsule_contributions; v_len int := char_length(btrim(coalesce(p_reason,'')));
begin
  -- 1. Admin role (admin_users), from auth.uid() only; anonymous sessions and demo identities fail
  if not app.is_admin() then perform app.fail('TT_FORBIDDEN', '{}'); end if;
  -- 2. reason 1..500 (after trimming)
  if v_len < 1 or char_length(p_reason) > 500 then perform app.fail('TT_VALIDATION', '{"fields":{"reason":"length"}}'); end if;
  -- 3. report: lock row; must be OPEN and a contribution target; sandbox/showcase/template rows are refused
  select * into r from public.reports where id = p_report_id for update;
  if not found then perform app.fail('TT_NOT_FOUND','{}'); end if;
  if r.status <> 'OPEN' then perform app.fail('TT_REPORT_NOT_OPEN','{}'); end if;
  if r.target_type <> 'contribution' then perform app.fail('TT_REPORT_TARGET_MISMATCH','{}'); end if;
  -- 4. exactly the reported contribution, nothing else is selected
  select * into c from public.capsule_contributions where id = r.target_id and demo_scope = 'none';
  if not found then perform app.fail('TT_NOT_FOUND','{}'); end if;
  -- 5. audit in the same transaction BEFORE returning content; if this insert fails the call fails
  perform app.audit('admin_inspect_contribution', 'contribution', c.id,
     jsonb_build_object('admin', auth.uid(), 'report_id', r.id, 'reason', p_reason, 'capsule_effective_status',
       (app.capsule_state((select cap from public.capsules cap where cap.id = c.capsule_id))).status));
  -- 6. return only this contribution: metadata, payload, media descriptors (no signed URL here)
  return jsonb_build_object('contribution', to_jsonb(c), 'payload', (select to_jsonb(p) from public.contribution_payloads p where p.contribution_id = c.id),
                            'source_card', (select to_jsonb(s) from public.source_cards s where s.contribution_id = c.id),   -- the Contribution's own link card, if any
                            'media', (select coalesce(jsonb_agg(jsonb_build_object('asset_id', m.id, 'mime', m.mime_type, 'width', m.width_px, 'height', m.height_px)), '[]'::jsonb)
                                      from public.media_assets m where m.contribution_id = c.id));
end $$;
revoke all on function public.admin_inspect_reported_contribution(uuid, text) from public, anon;
grant execute on function public.admin_inspect_reported_contribution(uuid, text) to authenticated;
```

- **Media**: the response contains media descriptors only. To view an image the Admin client calls the `media-url` Edge Function with `{ asset_id, report_id, reason }`; the function, using the caller's JWT, calls the companion RPC `admin_authorize_media_view(p_report_id, p_asset_id, p_reason)` (SECURITY DEFINER, `authenticated`): it applies the same checks (Admin role, report OPEN, reason 1 to 500) plus "the asset belongs to the reported Contribution", writes an `admin_inspect_media` audit entry in the same transaction, and returns only the storage path. Only then does `media-url` sign a URL valid for at most 300 s with the service role. There is no way to obtain a URL for an asset of another Contribution, and the service-role client is never reachable from the browser.
- **Refused by construction**: another Contribution of the same capsule (the function selects by `r.target_id` only), the whole capsule (no capsule rows are returned), a report that is RESOLVED or DISMISSED (`TT_REPORT_NOT_OPEN`, Req 27.44), a non-Admin (`TT_FORBIDDEN`), a missing or over-long reason (`TT_VALIDATION`), a report whose target is not a Contribution (`TT_REPORT_TARGET_MISMATCH`), and any sandbox or showcase row.
- **No write path**: the function performs no `UPDATE` or `DELETE` on any content, membership, `opens_at`, Early_Open_Request, or vote row; its only writes are the `audit_log` insert (and the `FOR UPDATE` lock on the report row). It does not change the report status; resolution is a separate `admin_moderate` or `admin_dismiss_report` call (Req 27.43 (f)).
- **State coverage**: it works for any Effective_Status (SEALED, and FILLING for a Contribution reported after a content-check failure, Req 19.14). Requiring the same reason, OPEN report, and audit entry for every state keeps one path and no partial exceptions. Once the report is RESOLVED or DISMISSED, access ends.
- **Audit action names** (`audit_log.action`): `admin_inspect_contribution`, `admin_inspect_media`, plus the existing `admin_moderate`, `admin_dismiss_report`, `consent_change`, `terms_change`, `seal`, `roster_freeze`, `vote`, `open`, `publication`, `capsule_cancel`, `metadata_fetch_error`, `anonymous_user_deleted`, `sandbox_deleted`, `ai_provider_model_check`. Each entry records the acting User or system actor, the action type, the target, and a Server_Time timestamp (Req 14.13).
- **Tests** (Req 23.44): see the Testing Strategy mapping for the pgTAP cases (the Admin cannot `SELECT` the payload table; cannot inspect an unreported or other Contribution; succeeds only with the three conditions; writes exactly one audit row; denied after RESOLVED or DISMISSED; cannot write anything; owner, Group_Creator, authors, and members remain denied sealed payloads).

#### Demo

| RPC | Actor | Behaviour | Error codes |
|---|---|---|---|
| `demo_start()` | any authenticated identity (anonymous or User) | `pg_advisory_xact_lock(hashtext('thentide.demo_sandbox.create'))`; return existing active sandbox for `auth.uid()` (Req 20.22); else count active (`expires_at > now()`); if ≥ 200 fail (Req 20.23, 20.24); else (for an anonymous identity, first insert its `demo_operator` profile if missing) insert sandbox (`clock_at = template.initial_clock_at`, `expires_at = now() + 24 h`) and clone the template (see Demo isolation); the caller's own expired sandbox is RETIRED first (`UPDATE ... set retired_at = now()`, never a delete) so the partial unique owner index (`where retired_at is null`) holds; the cap counts only unexpired, unretired sandboxes; the clone runs through `app.clone_template_into_sandbox` in the same transaction. Amended 2026-11-22 (owner remediation direction, KH-4): users never authorize deletion; only the `service_role` worker purges expired or retired sandboxes | `TT_DEMO_CAPACITY` |
| `demo_fast_forward(p_sandbox_id, p_target)` | Demo_Operator of that sandbox | `p_target > clock_at` and `≤ app.sandbox_ff_limit(sandbox)` (Req 20.12, 20.13); set `clock_at`; `app.materialize_sandbox(sandbox)` (persists transitions using the sandbox clock and notifies the operator) | `TT_DEMO_TARGET_INVALID`, `TT_DEMO_NOT_OWNER` (Req 20.14) |
| `demo_reset(p_sandbox_id)` | Demo_Operator | retire the old sandbox (`retired_at = now()`), create a NEW sandbox for the same owner with the same `created_at` and `expires_at` (no expiry extension) and `clock_at = template.initial_clock_at`, and clone the template into it, all in one transaction (Req 20.16); any failure rolls everything back and the old sandbox stays active. Returns the new `sandbox_id` and `previous_sandbox_id`; the client must switch to the new id, and the old id is refused. Nothing is deleted in the user session; the `service_role` worker purges the retired sandbox later. Amended 2026-11-22 (decision "Sandbox purge path for demo_reset/demo_start", KH-3) | `TT_DEMO_NOT_OWNER` |
| `demo_simulate_accept(p_sandbox_id, p_invitation_id)` / `demo_simulate_vote(p_sandbox_id, p_request_id, p_persona_id, p_decision)` | Demo_Operator | Target row and persona belong to this sandbox; persona `kind='demo_persona'` (Req 20.17, 20.18); delegates to the same internal functions as `accept_invitation`/`vote_early_open_request` with `p_actor = persona`, `p_simulated = true` | `TT_DEMO_NOT_PERSONA`, `TT_DEMO_NOT_OWNER`, and every code of the delegated RPC |
| `get_demo_session(p_sandbox_id)` | Demo_Operator of that sandbox | read-only dashboard read (KH-6, 2026-11-22): `app.require_demo_operator(p_sandbox_id)` first, then returns `{sandbox: {id, clock_at, created_at, expires_at}, capsules: [{id, kind, title, status, sealing_deadline, opens_at}], events: [{id, slug, title, starts_at, ends_at, status, phase}]}` for rows with `sandbox_id = p_sandbox_id` and `demo_scope = 'sandbox'` only; capsule `status` and `opens_at` are the effective values from `app.capsule_state`, event `phase` from `app.event_phase` on the sandbox clock; no payloads, consent flags, owner or author ids. Replaces direct client reads of `capsules.sandbox_id`, `demo_sandboxes.owner_id` and the nonexistent `effective_opens_at`, which `0005` does not grant | `TT_SIGN_IN_REQUIRED`, `TT_DEMO_NOT_OWNER` (also for an expired or retired sandbox) |

Every RPC whose target row has `demo_scope = 'showcase'` or `'template'` fails with `TT_DEMO_READ_ONLY` before any write; the write-blocking trigger is a second line of defence (Req 20.4).

### 5. Edge Functions

All functions live in `supabase/functions/`, share code from `_shared/`, and read secrets from `Deno.env`. None of these secrets reach the client (Req 11.7, 12.21, 14.15).

| Function | Auth | `verify_jwt` | Purpose |
|---|---|---|---|
| `fetch-source-metadata` | User JWT (verified with `supabase.auth.getUser`) | true | Fetch metadata for one Source_Card the caller authored, then write the result with the service role. |
| `ai-worker` | Header `x-thentide-worker-secret` | false | Claim and process AI_Jobs. Invoked by `due-worker` only (no `pg_net`, no database trigger kick-off). |
| `due-worker` | Header `x-thentide-worker-secret` | false | Due_Worker body (Req 21.2, 21.6). |
| `keepalive` | Header `x-thentide-keepalive-secret` | false | One read-only query (Req 21.1). |
| `media-url` | User JWT | true | Read the `media_assets` row with the **user-scoped client** (the RLS policy applies `app.can_read_media`, so an unauthorized caller gets no row, Req 4.13) or, for an Admin report review, call `admin_authorize_media_view(report_id, asset_id, reason)` (audited); then sign with the service role for at most 300 s (Req 4.12, 4.13, 27.27, 27.43). |
| `finalize-media` | User JWT (uploader identity from the verified token only) | true | Validate, structurally sanitize (no server re-encode), move, and register one staged image; returns `TT_MEDIA_UNAVAILABLE` while `MEDIA_UPLOADS_ENABLED` is false (Req 4.20–4.23). See "5a. Media staging and finalization". |

Secret comparison (`_shared/timing-safe.ts`): both the received header and the expected secret are hashed with SHA-256 (`crypto.subtle.digest`), and the 32-byte digests are compared with a constant-time loop. A missing header, wrong secret, or unset expected secret returns `401` with body `{"error":"unauthorized"}` and performs no database call (Req 21.3).

Environment variables (server only, Supabase function secrets): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (provided by the platform), `WORKER_SECRET`, `KEEPALIVE_SECRET`, `AI_ENABLED`, `AI_PROVIDER` (`gemini`), `AI_MODEL` (default `gemini-3.8-flash`, see "AI architecture"), `AI_MODEL_FALLBACK` (a model id verified against the models list, for example `gemini-3.6-flash`), `AI_PROVIDER_API_KEY`, `AI_ALLOWS_PRIVATE_CONTENT` (default `false`; the Gemini free-tier provider refuses `true` at startup), `AI_DAILY_LIMIT_GLOBAL`, `AI_DAILY_LIMIT_PER_USER`, `AI_PROMPT_VERSION`, `METADATA_DOH_URL` (default `https://cloudflare-dns.com/dns-query`), `EXTERNAL_FETCH_ENABLED` (default `false`, Req 11.25), `MEDIA_UPLOADS_ENABLED` (default `false`, Req 4.25). The worker secret lives only in Supabase function secrets and the GitHub Actions secret; the database stores no worker secret and makes no outbound HTTP call. The complete list of variables, where each lives, and whether it may reach a client is in "Design Verification Checklist" (d).

### 5a. Media staging and finalization (`finalize-media`)

**Storage layout** (Req 4.11, 4.20–4.22):

| Bucket | Public | Who writes | Object name | Limits |
|---|---|---|---|---|
| `capsule-staging` | no | Clients: **INSERT only**, through the storage policy below. The service role reads and deletes. | `staging/{capsule_id}/{auth.uid()}/{uuid}` | `file_size_limit = 3145728` (3 MB), `allowed_mime_types = image/jpeg, image/png, image/webp` (declared type; the real type is sniffed later) |
| `capsule-media` | no | **Server only** (the `finalize-media` function with the service role); no client INSERT, UPDATE, DELETE, or SELECT policy | `capsule/{capsule_id}/{contribution_id}/{uuid}.{ext}` | same limits |

**Staging INSERT policy** (the only client write path to Storage for capsule media):

```sql
create policy staging_insert on storage.objects for insert to authenticated
with check (bucket_id = 'capsule-staging' and app.staging_upload_allowed(name));
-- no SELECT, UPDATE, or DELETE policy for clients on this bucket
```

`app.staging_upload_allowed(p_name)` is `STABLE SECURITY DEFINER`, `search_path = ''`: it splits the name into `staging / capsule_id / uid / uuid` (exactly four segments, `capsule_id` and `uuid` valid UUIDs), requires `uid = auth.uid()` and `app.is_full_user()`, loads the capsule, requires `demo_scope = 'none'` (no uploads in sandboxes, Req 20.29), requires that the caller is the owner of a Personal_Capsule or an Accepted_Member of a Group_Capsule, requires `app.capsule_state(capsule).status = 'FILLING'` (which implies `now() < sealing_deadline`, Req 4.20), requires `MEDIA_UPLOADS_ENABLED = true` (default false, Req 4.25), and requires fewer than 20 existing objects under the caller's prefix for that capsule (bounds staging abuse). It returns false otherwise, so the upload is rejected before any bytes are stored. Deleting a staged object by the client is not offered: unfinalized objects are removed by the failure path or the 24-hour cleanup, which keeps the policy surface to one statement.

**Finalization flow** (`POST /functions/v1/finalize-media` with `{ contribution_id, staging_path }`; the uploader identity is `auth.uid()` from the verified JWT and is never taken from the body):

1. **Pre-check** with `private.finalize_precheck(p_uploader, p_contribution_id, p_staging_path)` (service role): the staging path has the form `staging/{capsule_id}/{p_uploader}/{uuid}` (ownership), the contribution belongs to that capsule and is authored by the uploader, the uploader is the owner or an Accepted_Member, the capsule Effective_Status is FILLING, the capsule is not in a sandbox, and the contribution has fewer than 5 assets. Failure returns a coded error and deletes the staged object.
2. **Download** the staged object through the Storage API (service role) with a hard cap of 3,145,728 bytes read. Larger → reject.
3. **Sniff the type from the bytes** (Req 4.21): JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP`. Anything else → `TT_MEDIA_TYPE`. A declared `Content-Type` that disagrees with the sniffed type → `TT_MEDIA_TYPE`.
4. **Bounded header parse** before decoding: read only the container header (JPEG SOFn, PNG IHDR, WebP VP8/VP8L/VP8X) within a fixed byte budget. Longest side must be <= 2,048 px and total pixels (width x height) must be <= 4,194,304 (2,048 x 2,048). Over the limit -> `TT_MEDIA_DIMENSIONS` (the server never resizes; the client has already rescaled, Req 4.8). A header that cannot be parsed within the budget -> `TT_MEDIA_TYPE`. The pixel cap comes from the S3 data: decode-to-validate at 2,048 x 2,048 used 118 MiB peak and 0.16 to 0.66 s CPU on the benchmark machine, while a 12 MP image already exceeded 256 MiB; a decompression bomb therefore fails here before any decoder runs.
5. **Independent decode and validation, then structural sanitization (no server re-encode)** (Req 4.21): decode the pixels once with a pinned WebAssembly decoder only to validate the file (malformed or truncated -> `TT_MEDIA_TYPE`), require the decoded width and height to equal the header values (mismatch -> `TT_MEDIA_DIMENSIONS`), for JPEG require a valid EOI marker with no trailing data, and require the EXIF orientation to be absent or 1 (otherwise `TT_MEDIA_ORIENTATION`; the client has already applied orientation by pixel rotation, Req 4.8). Then rewrite the container structurally from the validated bytes: JPEG keeps only SOI, DQT, DHT, SOF, SOS data and EOI and drops every APPn (EXIF, XMP, IPTC, ICC) and COM segment; PNG keeps only IHDR, PLTE, tRNS, IDAT, IEND; WebP keeps only VP8/VP8L/VP8X (without EXIF/XMP/ICC flags) and ALPH chunks. Every segment length is validated. The decoded pixels are discarded and never re-encoded. Output larger than 3 MB -> reject.
6. **Checksum**: SHA-256 of the sanitized bytes (hex).
7. **Move**: upload the sanitized bytes to `capsule-media` at `capsule/{capsule_id}/{contribution_id}/{uuid}.{ext}` (`upsert: false`), then call `private.finalize_media_asset(...)` (RPC catalogue), which repeats the authorization and state checks in one transaction because the capsule may have sealed while the image was processed, and inserts the `media_assets` row (Req 4.16, 4.22).
8. **Cleanup**: on success delete the staged object through the Storage API. On **any** failure at steps 1–7, delete the staged object (and the just-written final object if the RPC failed), create no `media_assets` row, and return `{ error: '<TT_CODE>' }`, which the client shows with the reason (Req 4.23).

**Staging expiry** (Req 4.24): the Due_Worker step "staging cleanup" lists staged objects older than 24 hours and deletes them **through the Storage API** (`storage.from('capsule-staging').remove([...])`, service role, batches of 100, at most 500 per run). The listing uses the read-only SQL function `private.list_stale_staging_objects(p_limit)` (a `SELECT` on `storage.objects` by `created_at < now() - interval '24 hours'`, service role only). This read-only SQL listing is a deliberate exception: the Storage API lists one folder at a time, and the `staging/{capsule}/{uid}/` layout would need one call per capsule-and-user pair inside the 150-second budget. **No SQL `DELETE` on `storage.objects` is used anywhere**, because that would leave the files behind. A second step removes permanent objects that have no `media_assets` row for more than one hour (`private.list_orphan_media_objects`), for example after a Contribution was deleted, again through the Storage API.

**Feasibility, gate and status of image processing in the Edge Runtime** (owner decision OD11: Alternative A approved as the design direction; hosted validation outstanding):

- Budget: the Free plan allows 2 s CPU and 256 MB memory per request. After step 4 the maximum image is 2,048 x 2,048 = 4.19 megapixels. Spike S3 measured, in plain Deno 2.1.10 on one slow machine (not the hosted Edge Runtime), full decode plus re-encode at about 2.5 to 6.0 s CPU (over the 2 s limit) and decode-to-validate plus structural sanitize at 0.16 to 0.66 s CPU and 118 MiB peak. That is why the server does not re-encode. These local numbers do not prove hosted compatibility.
- **Gate** (Req 4.25, 4.26): `MEDIA_UPLOADS_ENABLED` defaults to false. While false, no staging upload policy grants access, `finalize-media` returns `TT_MEDIA_UNAVAILABLE`, and photo contributions are disabled, while every other function keeps working. It may be set to true only after (a) the client re-encoder and the server validator and sanitizer are implemented, (b) the security tests of Req 23.48 pass, and (c) an owner-approved hosted Edge Runtime validation confirms CPU, memory and WebAssembly decoder behaviour. A hosted probe that fails keeps uploads disabled.
- Residual risk: the server decodes only to validate and never re-encodes, so a crafted file that decodes cleanly is stored as the original pixel data with metadata removed. The server never serves it as HTML; clients render it with the browser decoder. This is the approved trade-off weakening the earlier "server re-encodes" wording.

### 6. SSRF-safe metadata fetching (`fetch-source-metadata`)

#### Why not `fetch()`

`fetch()` resolves the hostname itself at connection time. A pre-check followed by `fetch()` is open to DNS rebinding: the first lookup returns a public address and the second returns `127.0.0.1` or `169.254.169.254`. Requirement 11.13 requires the connection to go to the validated address. The fetcher therefore resolves once, validates, and opens a raw socket to that IP.

#### Runtime capabilities and the startup probe

| Capability | API | Status | If missing |
|---|---|---|---|
| TCP to an IP literal | `Deno.connect({ hostname: ip, port, transport: 'tcp' })` | Indicated by Supabase examples (SMTP, Postgres clients) | Fail closed: `metadata_unavailable` + manual entry (Req 11.14) |
| TLS upgrade with SNI and certificate check against the original hostname | `Deno.startTls(conn, { hostname: originalHost })` | Stable Deno API; hosted availability **unconfirmed** | Fail closed (Req 11.14) |
| DNS resolution | `Deno.resolveDns(host, 'A' \| 'AAAA', { signal })` | Hosted availability **unconfirmed** | Use DNS-over-HTTPS (`fetch` to a fixed resolver, `accept: application/dns-json`). The resolver host is fixed configuration, not user input, so normal `fetch` is acceptable for it. |

`_shared/ssrf/capabilities.ts` runs once per worker cold start:

```ts
export const caps = {
  connect: typeof Deno.connect === 'function',
  startTls: typeof Deno.startTls === 'function',
  resolveDns: typeof Deno.resolveDns === 'function',
};
export const pinningAvailable = caps.connect && caps.startTls;
```

The flag `EXTERNAL_FETCH_ENABLED` (default `false`, Req 11.25, 11.26) is checked first: while it is false, every request returns `{ status: 'metadata_unavailable', manualEntry: true }` and makes no DNS lookup or outbound connection, and manual metadata entry is the owner-accepted temporary production fallback. The flag may be set true only after the hosted probe result is recorded with owner approval. If `pinningAvailable` is false, every request returns `{ status: 'metadata_unavailable', manualEntry: true }` and makes no outbound connection. A first-slice **verification spike** (Limitations L1) deploys a probe function to the development project, records the three capability flags, and performs one pinned HTTPS fetch to a known public site. The result is written into the README and `tech.md` steering.

#### Pipeline

```mermaid
flowchart TD
  A["Input: source_card_id (caller is author)"] --> B["Load URL from DB<br/>(never from request body)"]
  B --> C{"validateUrl<br/>Req 11.5, 11.10"}
  C -- fail --> U["metadata_unavailable<br/>generic error to client"]
  C -- ok --> D["start 10 s deadline timer<br/>(Req 11.17)"]
  D --> E["resolve A + AAAA<br/>(resolveDns or DoH)"]
  E --> F{"every address allowed?<br/>classifyIp (Req 11.12)"}
  F -- no --> U
  F -- yes --> G["Deno.connect(ip, port)<br/>+ startTls(hostname) for https"]
  G --> H["HTTP/1.1 GET, no cookies,<br/>no auth headers (Req 11.21)"]
  H --> I{"status 301/302/303/307/308?"}
  I -- yes, hop ≤ 3 --> C
  I -- 4th redirect --> U
  I -- no --> J{"content-type text/html or<br/>application/xhtml+xml? (Req 11.19)"}
  J -- no --> U
  J -- yes --> K["read body ≤ 2,097,152 bytes<br/>(Req 11.18)"]
  K -- over limit --> U
  K --> L["extract metadata from markup<br/>(no JS, no subresources, Req 11.20)"]
  L --> M["write Source_Card fields,<br/>metadata_status = ok"]
```

#### URL validation (`_shared/ssrf/url.ts`, also mirrored in `src/domain/validation`)

1. Reject empty input or length > 2,048 characters.
2. Parse with WHATWG `URL`; parse failure → malformed. `URL` normalizes IPv4 shorthand (`0x7f.1`, `2130706433`) into dotted form, so later checks see the real address.
3. Scheme must be `http:` or `https:`.
4. `username` or `password` non-empty → reject (credentials).
5. Port: empty (default) or exactly `80` for http / `443` for https; any other value → no connection, `metadata_unavailable` (Req 11.10). Steps 1–4 are submission errors (Req 11.5); step 5 is a metadata outcome.
6. Hostname `localhost`, or ending in `.localhost` → refused (Req 11.12).
7. If the hostname is an IP literal (`[v6]` or dotted IPv4), classify it directly and skip DNS.

#### Address classifier (`_shared/ssrf/ip.ts`)

`classifyIp(addr: string): 'allowed' | 'prohibited'` parses strictly (IPv4: four decimal octets 0–255, no leading zeros; IPv6: RFC 4291 text with `::` compression and an optional embedded dotted IPv4 tail) into bytes, then:

- IPv4 prohibited CIDRs: `0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4, 255.255.255.255/32`.
- IPv6 prohibited: `::/128, ::1/128, fc00::/7, fe80::/10, ff00::/8, 2001:db8::/32`.
- Embedded IPv4: `::ffff:0:0/96` (mapped), `::/96` (compatible, excluding `::` and `::1` handled above), `64:ff9b::/96` (NAT64) → extract the low 32 bits and classify as IPv4. A prohibited embedded address → prohibited (Req 11.12).
- Extra hardening beyond Req 11.12 (stricter, so compatible): `2002::/16` (6to4) with a prohibited embedded IPv4 in bits 16–47, `2001::/32` (Teredo), and `100::/64` (discard-only) are prohibited.
- Any parse failure → prohibited (fail closed).
- When an allowed address is an IPv4-embedded IPv6 form, the connection uses the extracted IPv4 address.

Every resolved address must be allowed. If any is prohibited, no connection is made to any address of that hostname (Req 11.12). The first allowed address (IPv4 first, then IPv6) is the pinned target (Req 11.13).

#### Minimal HTTP/1.1 client (`_shared/ssrf/http1.ts`)

- Request: `GET <path+query> HTTP/1.1`, headers `Host`, `User-Agent: ThenTideMetadata/1.0 (+<siteUrl>)`, `Accept: text/html,application/xhtml+xml`, `Accept-Encoding: identity`, `Connection: close`. No `Cookie`, `Authorization`, or API-key headers are ever added; `Set-Cookie` responses are ignored and nothing is stored (Req 11.21).
- Response: status line and headers capped at 32 KB; `Transfer-Encoding: chunked` and `Content-Length` supported; otherwise read until close. Any `Content-Encoding` other than `identity` → `metadata_unavailable`.
- Body: a byte counter aborts at 2,097,152 bytes, discards the buffer, and closes the socket (Req 11.18).
- Deadline: one `AbortController` created just before the first `Deno.connect`; `setTimeout(10_000)` aborts it and closes the current connection; every read and DNS lookup after that observes the signal. The timer spans all redirects (Req 11.17).
- Redirects: `Location` resolved against the current URL; the new URL goes through URL validation, DNS, and the classifier again; at most 3 redirects are followed; a 4th → `metadata_unavailable` (Req 11.15, 11.16).

#### Metadata extraction (`_shared/ssrf/html-meta.ts`)

A small streaming tokenizer that reads only up to `</head>` (or 512 KB of markup, whichever comes first) and extracts: `<title>`, `og:title`, `og:site_name`, `og:description` / `meta name=description` (truncated to 500 characters), `og:image` (stored as a URL string only, never downloaded), `article:published_time` / `datePublished` meta, and `<link rel=canonical>`. Entities are decoded with a fixed table. No script execution, DOM, or subresource requests (Req 11.20). Full article text is never stored (Req 4.17).

#### Outcomes and logging

- Success → `metadata_status = 'ok'` and fields stored.
- Validation refusal, timeout, size limit, content-type mismatch, redirect limit, port refusal, prohibited address, or missing pinning → `metadata_status = 'metadata_unavailable'`, no audit entry.
- Other errors (TLS failure, connection reset, parse error) → `metadata_unavailable` plus an audit entry `{ category, scheme, hostname, at }` without query string, credentials, or body (Req 11.23).
- The client receives only `{ status: 'metadata_unavailable', manualEntry: true }` in every failure case (Req 11.22). The UI then offers manual entry (Req 11.3, 11.14).
- Sandbox Source_Cards never trigger a fetch (Req 20.30); the function returns `metadata_unavailable` without network access.

### 7. AI architecture

#### Components

```mermaid
flowchart LR
  ENQ["app.enqueue_ai_job()<br/>(called by add RPCs, consent RPC,<br/>open step)"] --> Q[("ai_jobs")]
  DUE["due-worker (every 10 min)"] -- "invokes: claim and process queued jobs, retry sweep" --> W["ai-worker"]
  W -- "private.claim_ai_jobs(n)<br/>FOR UPDATE SKIP LOCKED" --> Q
  W --> EN{"AI_ENABLED and provider configured?"}
  EN -- "no" --> UN["snapshot unavailable<br/>no provider call"]
  EN -- "yes" --> G{"eligibility gate (before any provider call)<br/>buildProviderInput()"}
  G -- "ineligible" --> NR["snapshot not_requested<br/>or job deferred"]
  G -- "eligible" --> LIM{"ai_usage_daily<br/>atomic increment within limits?"}
  LIM -- "limit reached" --> UN
  LIM -- "ok" --> RS["buildRetrievedSourceSet()"]
  RS --> AD["AiProvider.generate()<br/>(Gemini free tier adapter)"]
  AD --> V["validate schema<br/>validateCitations()<br/>deriveEvidenceLabel()"]
  V --> S[("ai_context_snapshots /<br/>presentation_sections")]
```

#### Provider adapter interface (`_shared/ai/adapter.ts`, Req 12.23)

```ts
export interface AiProvider {
  readonly name: string; readonly model: string;
  readonly allowsPrivateContent: boolean;                 // provider configuration flag (Req 28.12); false for the free tier
  generate(req: AiRequest, signal: AbortSignal): Promise<AiRawResult>;   // throws AiProviderError
  checkModel?(signal: AbortSignal): Promise<{ ok: boolean; resolvedModel: string }>;  // optional startup check
}
export type AiRequest =
  | { kind: 'capture_snapshot'; promptVersion: string; target: TargetText; sources: RetrievedSource[] }
  | { kind: 'opening_presentation'; promptVersion: string; target: TargetText; capture: SnapshotSummary | null;
      sources: RetrievedSource[]; perspectives: PerspectiveInput[] };
export class AiProviderError extends Error { constructor(public category: 'unreachable'|'rate_limited'|'bad_output'|'auth'|'other') { super(category); } }
export function getProvider(env): AiProvider | null;   // null when AI_ENABLED is false, or AI_PROVIDER / key is not configured
```

The adapter interface is the stable seam (Req 12.23). Providers are thin modules under `_shared/ai/providers/`; the MVP ships `gemini.ts`. A later paid or privacy-preserving provider is added as another module with `allowsPrivateContent = true`; no change to the job queue, the eligibility gate's structure, the validation pipeline, or the schema is needed (the gate's rule 1 is already conditional on the flag). A `RecordingProvider` test double records every `AiRequest` it receives (Req 23.26, 23.45) and returns scripted results, and its `allowsPrivateContent` is settable per test.

#### Initial provider: Google Gemini API free tier (Req 12.25, 28.11, 28.12)

- **Budget and billing**: 0 USD. No paid billing is enabled on the Google project that owns the API key. The key is created in Google AI Studio for a project without a billing account, so the free tier cannot bill. The key is stored only as the Supabase function secret `AI_PROVIDER_API_KEY` (Req 12.21, 14.15).
- **Flag**: the Gemini free-tier provider declares `allowsPrivateContent = false`; `getProvider` refuses to start it with `AI_ALLOWS_PRIVATE_CONTENT=true` because the free tier may use submitted content to improve Google's products and allow human review (Req 28.13 text is shown to Users).
- **Model id**: read from `AI_MODEL`; the shipped default in `.env.example` is `gemini-3.8-flash`, the id named by the owner. Third-party sources report that this id exists on the free tier, but the official model list was not confirmed by this design (see "Research findings"), so the id is never hard-coded and is checked at runtime:
  1. On the first request after a cold start (and at most once per hour), the worker calls the Gemini `models.list` endpoint (or `models.get` for the configured id) and caches the result.
  2. If `AI_MODEL` is present in the list and supports `generateContent`, it is used.
  3. If it is absent, the worker uses `AI_MODEL_FALLBACK` (an id that the same check confirms; the documented fallback is `gemini-3.6-flash`, a current Flash id reported free, or the newest Flash or Flash-Lite id returned by `models.list` if the owner leaves the variable empty), writes an `ai_provider_model_check` audit entry naming the missing and the substituted id (ids only), and continues.
  4. If neither is available the provider reports `unavailable`; jobs become `unavailable` without retries and the app continues without AI (Req 12.16).
  The model recorded in each snapshot (`ai_context_snapshots.model`) is the id actually used.
- **Not a grounded or live fact-checking service** (Req 12.29): the adapter sends no `google_search`/grounding tool and no URL-context tool, so the model cannot browse. The prompt tells the model it may use only the supplied sources, and the UI makes no claim of web search, search grounding, or live fact-checking. `Retrieved_Source_Set` is the only evidence (see below); when it does not establish support or contradiction the label is `UNVERIFIED` or `INSUFFICIENT_EVIDENCE` (`deriveEvidenceLabel`).
- **Structured output**: the adapter requests JSON output matching `CaptureOutput` / `PresentationOutput` (response schema), and the validation pipeline below treats the response as untrusted input.

#### Jobs, idempotency, claiming

- `ai_jobs` is unique on `(target_type, target_id, job_type, prompt_version)` (Req 12.22). `app.enqueue_ai_job` uses `INSERT … ON CONFLICT DO NOTHING`. If a `ready` snapshot already exists for the same target and prompt version, nothing is enqueued and the existing snapshot is returned.
- `private.claim_ai_jobs(p_limit int)` selects jobs with `status IN ('queued','awaiting_retry') AND next_attempt_at <= now()` ordered by `next_attempt_at`, `FOR UPDATE SKIP LOCKED`, sets `status = 'running'`, `locked_at = now()`, and returns them. A job `running` for more than 5 minutes is treated as stale and becomes `awaiting_retry` (worker crash recovery).
- Retry policy (Req 12.20, 21.6, 21.8): after a failed attempt, if `retry_count < 3`, set `status = 'awaiting_retry'`, `next_attempt_at = now() + 60 s`, store `error_summary` (category only). The next attempt increments `retry_count`. A failure when `retry_count = 3` sets the job and its snapshot or presentation to `failed`. Total attempts are at most 4 (the first plus 3 retries).
- Invocation: there is no database trigger kick-off and no `pg_net`. The `due-worker` (GitHub Actions every 10 minutes, inside the required 5 to 15 minute range) invokes the `ai-worker`, which claims queued jobs. Consequence: an AI job can wait up to one worker interval (about 10 minutes, longer if GitHub delays the schedule) before it starts; the UI shows the pending status meanwhile (Req 12.3 requires only that the work is queued in the background). Adding `pg_net` or any extension later needs a demonstrated requirement and the owner's explicit approval.
- Free-tier cost controls: at most 10 jobs per worker invocation; one provider call per job; output token cap per prompt; capture jobs only for eligible targets (below); results cached by the idempotency key; no AI calls for sandbox rows (Req 20.30); daily request limits (below).

#### Daily request limits and the `AI_ENABLED` switch (Req 12.26–12.28)

- **Switch**: `AI_ENABLED` (default `false` until the owner sets the key; owner-accepted temporary MVP configuration, seeded AI demonstration content is labelled as demo data, `AI_MODEL` and `AI_MODEL_FALLBACK` stay configurable, no key is created and no live call is made; OD8 live verification is outstanding and blocks only task 25.12). When it is not `true`, or `getProvider` returns null, `app.enqueue_ai_job` is not reached for new targets (the enqueue helper reads a one-row `private.ai_runtime_config` table that the `ai-worker` startup keeps in sync with the environment, and the add RPCs set the target's `ai_status = 'unavailable'` directly); no `ai_jobs` row is queued, no provider call happens, and every non-AI function works (Req 12.28).
- **Counter table**:

```sql
create table private.ai_usage_daily (
  id bigint generated always as identity primary key,
  usage_date date not null,                       -- UTC day
  scope text not null check (scope in ('global','user')),
  user_id uuid null references public.profiles(id) on delete cascade,
  requests int not null default 0 check (requests >= 0),
  check ((scope = 'user') = (user_id is not null))
);
create unique index ai_usage_daily_key on private.ai_usage_daily
  (usage_date, scope, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));   -- conflict target of the atomic upsert
```

- **Atomic increment** (`private.ai_reserve(p_user uuid, p_global_limit int, p_user_limit int) returns boolean`, service role only): one statement per scope, `INSERT … ON CONFLICT (…) DO UPDATE SET requests = ai_usage_daily.requests + 1 WHERE ai_usage_daily.requests < p_limit RETURNING requests`. If the global statement returns no row the limit is reached; if the per-user statement then returns no row the function decrements the global counter in the same transaction and returns false. Because the check and the increment are a single conditional upsert, concurrent workers cannot exceed a limit. The reservation is made **after** the eligibility gate and **before** the provider call. `p_user` is the author of the target (the User whose action caused the job); for public Event_Room material that is the Event_Record or Source_Card author, and for jobs with no User (seed-time generation) only the global counter is used.
- **When a limit is reached**: no provider call is made, the job stays `awaiting_retry` with `next_attempt_at` set to the next UTC midnight (a limit wait does not count as a retry attempt) if the content is still eligible, and the target's snapshot or presentation status is `unavailable`, shown as "Context unavailable". Creating the User's content already succeeded (Req 12.27).
- **Defaults** (environment variables, owner can change them): `AI_DAILY_LIMIT_GLOBAL=200` and `AI_DAILY_LIMIT_PER_USER=20`, deliberately below the published free-tier quota of the chosen model so that a quota change cannot cause billing (there is no billing to cause) or silent failures. Defaults are recorded as Open Decision OD12.

#### Eligibility gate (Req 12.3, 28.5, 28.6, 28.9, 28.11, 27.18)

`buildProviderInput(job, provider)` is the only function that reads target content for AI. It runs in the `ai-worker` **before any provider call, any usage reservation, and any content read beyond the target's identity and kind**, and it re-evaluates everything at call time because consent, status, and configuration can change after enqueue. Evaluation order and outcomes:

1. **Configuration**: `AI_ENABLED` false or no provider → `unavailable`, no call.
2. **Demo scope**: target row has `demo_scope` of `template`, `sandbox`, or `showcase` → no call; the row keeps its seeded or cloned content, or `unavailable` for records added in a sandbox (Req 20.30).
3. **Target class**:
   - **Public Event_Room material** (an `event_records` row, or a `source_cards` row whose parent is an Event_Record, Event_Post, or Event, all `moderation_state = 'visible'`) → eligible, under the public notice, without per-record consent (Req 28.9, 28.11 (a)).
   - **Capsule content** (a `capsule_contributions` row, a Source_Card whose parent is a Contribution, a Reflection, or capsule-level Then-vs-Now synthesis) → **ineligible whenever `provider.allowsPrivateContent` is false, regardless of `ai_processing_consent`** (Req 28.5, 28.11). Outcome: no call, no usage reservation, target status `not_requested`, job `not_requested`, UI text "AI context not available for private content". This includes Personal_Capsule content, Group_Capsule content, and private Reflections.
   - Capsule content when `provider.allowsPrivateContent` is true (a future provider): eligible only if `ai_processing_consent = true` (Req 28.5, 28.6); otherwise `not_requested` with the text "AI context not requested". If the capsule is effectively SEALED the job is `deferred` until `opens_at` because the sealed barrier applies to server workers too (Req 27.18); a deferred capture snapshot is labelled "Context generated after opening" and uses only sources retrieved before `sealed_at`.
4. **Seed-time demo generation** (Req 28.11 (b)): demo AI content is generated by the project owner running `scripts/seed-demo-ai.ts` locally with the owner's key against the owner-written demonstration text; it writes the results into seed SQL as `is_demo_content = true` rows. The running `ai-worker` never generates content for `showcase`, `template`, or `sandbox` rows.
5. **Capsule-level synthesis input** (future privacy-preserving provider only): includes only Contributions of the same capsule with `ai_processing_consent = true`, plus public Event_Records of the linked Event; non-consented Contributions are dropped before the `AiRequest` object is built, so they never reach the adapter (Req 28.6, 23.26).
6. Only after the gate returns `eligible` does the worker reserve a usage slot (`private.ai_reserve`) and call the provider.

Consent flags (`ai_processing_consent`) are retained and stored independently of `publish_publicly` (Req 28.8) so that a future provider with `allowsPrivateContent = true` can honour them without a schema change. While the flag is false, `set_ai_processing_consent` still stores the value, but the Contribution form shows "AI context not available for private content" instead of an active control (Req 28.7).

#### Retrieved_Source_Set (Req 12.9)

`buildRetrievedSourceSet(job)` returns items `{ sourceId, url, title, publisher, publishedAt, retrievedAt, excerpt }` from exactly two places:

- Source_Cards attached to the target (or to the target Contribution) whose metadata was fetched under Requirement 11 (`excerpt` = stored description, ≤ 500 characters), and
- curated `event_sources` of the linked Event (`excerpt` = curator-written summary).

The model receives source IDs, never free-form URLs to cite. No web search is performed.

#### Structured output schema (`_shared/ai/schema.ts`)

```ts
type CaptureOutput = {
  classification: 'factual_claim' | 'opinion' | 'prediction' | 'personal_experience' | 'insufficient_evidence';
  summary: { text: string; citationIds: string[] }[];             // one entry per claim sentence
  claims: { text: string; stances: { sourceId: string; stance: 'supports' | 'contradicts' | 'addresses_without_resolving' }[] }[];
  missingEvidence: boolean;
};
type PresentationOutput = {
  knownThen: Section; happenedLater: Section; biggerPicture: Section;
  perspectives: { sourceRef: { type: 'contribution' | 'event_record' | 'source'; id: string }; text: string; citationIds: string[] }[];
  outcome: 'measurable' | 'subjective' | 'unresolved';
};
type Section = { paragraphs: { text: string; citationIds: string[] }[]; missingEvidence: boolean };
```

Validation pipeline (pure functions in `_shared/ai/`, unit and property tested):

1. Schema validation (zod or a hand-written validator). Failure → `AiProviderError('bad_output')` → retry policy.
2. `validateCitations(output, retrievedSet)`: every `citationId`/`sourceId` not in the set is dropped; a paragraph or claim left with zero citations is marked `unsourced: true` and rendered with the "unsourced" label (Req 12.10, 12.12). Citations are stored as `{ title, url, publisher, publishedAt, retrievedAt }` copied from the retrieved set, never from model text (Req 12.11).
3. `deriveEvidenceLabel(stances)` for `factual_claim` (computed by the server, not taken from the model; Req 12.5, 12.6):
   - no stance from any retrieved source → `UNVERIFIED`;
   - ≥ 1 `supports` and ≥ 1 `contradicts` → `DISPUTED_OR_CONTESTED`;
   - ≥ 1 `contradicts` and 0 `supports` → `CONTRADICTED_BY_AVAILABLE_SOURCES`;
   - ≥ 1 `supports` and 0 `contradicts` → `SUPPORTED_BY_AVAILABLE_SOURCES`;
   - only `addresses_without_resolving` → `INSUFFICIENT_EVIDENCE`.
   Stances that reference sources outside the set are removed before derivation.
4. Disagreement: when both stances exist, each position is stored as a separate entry with its citations and the label is DISPUTED; no single verdict is stored (Req 12.13).
5. Missing evidence: a section with `missingEvidence = true` or with no validated citations stores no generated text and renders the missing-evidence label (Req 12.14, 13.9).

#### Statuses

| Status | Meaning | Client display (Req 12.17) |
|---|---|---|
| `pending` | Queued, running, awaiting retry, or deferred | "Context pending" |
| `ready` | Validated content stored | AI-generated container with label |
| `unavailable` | Provider not configured, or provider unreachable while retries remain | "Context unavailable" |
| `failed` | Retries exhausted | "Context could not be generated" |
| `not_requested` | Capsule content with a provider that does not allow private content (text "AI context not available for private content"), or consent false with a provider that allows it (text "AI context not requested") (Req 13.18, 28.5) | The text in the previous column; no classification, summary, or label |

Provider not configured, `AI_ENABLED` false, or daily limit reached: the record is saved normally, no provider call is made, no retry is consumed, and the snapshot is `unavailable` (Req 12.16, 12.27, 12.28, 13.7).

#### Prompt versioning

Prompts live in `_shared/ai/prompts/<version>.ts` as constants (`capture.v1`, `presentation.v1`). `AI_PROMPT_VERSION` selects the active version. Changing the version creates new jobs only for new targets or explicit admin re-runs; existing snapshots keep their recorded version (Req 12.8).

#### Then-vs-Now assembly (Req 13)

`get_presentation(contribution_id)` returns:

- `then`: original payload, media references, Source_Card, `created_at` (Req 13.2), straight from the original rows;
- `knownThen`: the capture snapshot (or its status);
- `happenedLater`, `biggerPicture`: presentation sections (or status);
- `perspectives`: presentation perspective entries filtered so each `sourceRef` is readable by the caller, plus the caller-readable contributions themselves (Req 13.19);
- `now`: Reflections ordered by `created_at` (Req 13.3);
- `outcome`: measurable / subjective / unresolved (Req 13.8), never right or wrong.

When the capsule opens, the open step calls `app.enqueue_ai_job` for each Contribution of type text, prediction, or source link, but the eligibility gate decides (Req 13.4). With the free-tier provider (`allowsPrivateContent = false`) no capsule Contribution is eligible, so every Personal_Capsule and Group_Capsule opens with: **Then** (original payload, media, source link, timestamp), **Now** (the User's Reflections, which can be added and read normally, Req 13.11), and each AI-generated section ("What was known then", "What happened later", "Different perspectives" from AI, "The bigger picture") showing the text "AI context not available for private content" (Req 13.18). The "Different perspectives" section still lists the other readable Contributions and Reflections of the capsule verbatim (human content, no AI), limited to what the viewer may read (Req 13.19). With a future provider that allows private content, consented Contributions show "AI context not requested" when consent is false and pending or ready AI sections otherwise. The screen renders Then and Now immediately and labels pending AI sections (Req 13.5).

Demo AI content (Req 13.20, 12.18, 20.30): the Showcase_Demo and Demo_Template carry AI-generated sections that the **owner generated once at seed time** from owner-written demonstration text (`scripts/seed-demo-ai.ts`, owner key, run locally, output committed as seed SQL). Rows carry `is_demo_content = true`, and the client renders a "Demo data" label next to the AI-generated label. Demo_Sandboxes copy those rows, make no AI calls and no source metadata fetch, and set the AI status of every record added in the sandbox to `unavailable`. The opened Showcase_Demo Group_Capsule therefore shows a complete Then_vs_Now_Presentation without any runtime provider call.

### 8. Notification processing

- **Single recipient**: each row has one `recipient_id` (Req 16.2).
- **Idempotency key**: `"<type>:<activity_id>:<recipient_id>"`, where `activity_id` identifies the triggering fact (for example `capsule_opened:<capsule_id>`, `eor_outcome:<request_id>`, `invitation:<invitation_id>`). Unique index on `idempotency_key`; inserts use `ON CONFLICT DO NOTHING`, so repeated Due_Worker runs and retried requests create no duplicates (Req 16.3, 21.9).
- **Dedupe while unread**: column `dedupe_scope` (`capsule_id` for new group Contributions, `event_id` for Event activity). Partial unique index `(recipient_id, type, dedupe_scope) WHERE read_at IS NULL AND dedupe_scope IS NOT NULL` makes a second unread notification of the same scope a no-op (Req 16.17, 26.13).
- **Actor exclusion**: `app.notify` drops the acting User from recipient lists, except for `early_open_request` where the requester is included (Req 16.4, 7.7).
- **Payload limits**: `payload` is a JSON object built by `app.notification_payload(type, ids)` containing only IDs, the type, and display data the recipient can already read (capsule title for members and invitees, Event title). No contribution text, media, or AI content is ever included (Req 16.5, 27.26). A CHECK constraint limits payload keys to an allow list per type.
- **Deep links**: the client opens a notification with `mark_notification_read`, which returns `accessible` computed at Server_Time. The client navigates only if `accessible` is true; otherwise it keeps the notification read and shows "This item is no longer available" (Req 16.9, 16.10). If the RPC fails, the item stays unread and an error is shown (Req 16.11).
- **Sandbox**: notifications for sandbox activity go only to the Demo_Operator; personas never receive notifications (Req 20.28).

Recipients by activity (Req 16.1):

| Type | Trigger | Recipients |
|---|---|---|
| capsule invitation | `invite_member` | Invitee |
| contract acceptance / decline | `accept_invitation` / `decline_invitation` | Group_Creator |
| proposed Contract_Version | `propose_contract_version` | Other Accepted_Members |
| new group Contributions | `add_contribution` in a group | Other Accepted_Members (dedupe while unread) |
| early-opening request | `create_early_open_request` | Every roster member including requester |
| early-opening outcome | terminal transition | Every roster member |
| capsule sealed | seal persistence | Owner or roster |
| capsule cancelled | cancel by creator or at deadline | Per Req 5.19, 5.21 |
| capsule opened | open persistence | Owner or roster (Req 3.14) |
| Event activity | `add_event_record` | Followers except author (dedupe while unread) |
| Then-vs-Now Reflection | `add_reflection` in a group | Other Accepted_Members |
| content check notice | content check failure | Author |

#### Realtime

- Channel `notifications:<uid>`: `postgres_changes` on `public.notifications` with filter `recipient_id=eq.<uid>` for INSERT and UPDATE. Realtime checks RLS for each subscriber, so only the recipient receives rows. On each event the client refetches `count_unread_notifications()` (Req 16.13).
- Channel `eor:<capsule_id>`: `postgres_changes` on `early_open_requests` and `early_open_votes` with filter `capsule_id=eq.<id>`; RLS restricts delivery to roster members (Req 16.13, 27.19).
- Badge formatting: `formatUnreadBadge` (hidden at 0, exact 1–99, "99+" at 100 or more, Req 16.12).
- Fallback: if the channel status is not `SUBSCRIBED` within 10 s or drops, the client refreshes the count and list when the Notification view opens, and on app focus (Req 16.14). No background polling (free-tier boundary).

### 9. Demo isolation

#### Data scopes

Every demo-capable table has `demo_scope app.demo_scope NOT NULL DEFAULT 'none'` and `sandbox_id uuid NULL REFERENCES demo_sandboxes(id) ON DELETE CASCADE`, with `CHECK ((demo_scope = 'sandbox') = (sandbox_id IS NOT NULL))`. A trigger `app.assert_same_scope` on child tables checks that a child row has the same `demo_scope` and `sandbox_id` as its parent (capsule, event, contribution, request), so a non-DEMO row can never point at demo data or the other way round.

| Scope | Readable by | Writable by | Clock |
|---|---|---|---|
| `none` | Normal RLS | RPCs | `now()` |
| `showcase` | Everyone, including Anonymous_Visitors (Req 20.3) | Nobody through any API (Req 20.4) | None: fixed persisted status, phase, and snapshot label (Req 20.2, 9.23) |
| `template` | Nobody through the client API | Nobody through any API | Template initial clock (used only for cloning) |
| `sandbox` | Only the Demo_Operator, until `expires_at` (Req 20.9, 20.25) | Demo RPCs and normal RPCs acting as the operator or as a persona | `demo_sandboxes.clock_at` |

Write blocking: trigger `app.block_frozen_demo_writes` on every demo-capable table raises `TT_DEMO_READ_ONLY` for INSERT/UPDATE/DELETE of `showcase` or `template` rows unless `current_setting('app.demo_seed', true) = 'on'`. Only seed migrations run `SET LOCAL app.demo_seed = 'on'`; no exposed function sets it, and PostgREST clients cannot issue `SET`.

#### Clock resolution

```sql
create function app.clock_for(p_sandbox_id uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when p_sandbox_id is null then now()
              else (select s.clock_at from public.demo_sandboxes s where s.id = p_sandbox_id) end
$$;
```

All Effective_Status functions take the row's `sandbox_id`. For `sandbox_id IS NULL` the result is `now()` with no table read, so no demo operation can influence it (Req 20.20).

#### Showcase_Demo

Seeded rows (Req 20.1): one Group_Capsule stored as two snapshot rows sharing `showcase_group_key` (`snapshot_label` "Before opening" with status SEALED and "After opening" with status OPENED), a frozen Contract_Version, ≥ 3 persona members, one Demo_Event with Predictions, Live_Experiences, and Event_Reflections (each record has a fixed `snapshot_phase`), one Early_Open_Request with ≥ 1 vote, a Then_vs_Now_Presentation with demo-labelled AI content, ≥ 2 perspectives, and an Annual_Record year with ≥ 3 eligible Contributions (Req 22.3). Effective_Status for `showcase` rows returns the persisted status. The SEALED snapshot obeys the sealed barrier: its payload rows are not readable (Req 20.3). Showcase records appear in Public_Output only with the demo label; template and sandbox rows never do (Req 20.32, 20.27).

#### Demo_Sandbox creation (`demo_start`)

```text
BEGIN
  pg_advisory_xact_lock(hashtext('thentide.demo_sandbox.create'))   -- serializes creation (Req 20.24)
  if exists active sandbox for auth.uid(): return it                  -- Req 20.22
  if count(active sandboxes) >= 200: fail TT_DEMO_CAPACITY            -- Req 20.23
  retire the caller's expired sandbox (retired_at = now())            -- never a delete
  insert demo_sandboxes(owner_id = auth.uid(), clock_at = template.initial_clock_at,
                        created_at = now(), expires_at = now() + interval '24 hours')
  clone (app.clone_template_into_sandbox, under the sandbox_clone token): for each template table in FK order,
         insert copies with derived new UUIDs (app.clone_id(old, sandbox)), demo_scope = 'sandbox', sandbox_id = new id,
         operator placeholder → auth.uid(), persona IDs unchanged (shared persona profiles, not cloned),
         contract canonical text and hash copied verbatim; timestamps copied verbatim
COMMIT
```

Timestamps are copied verbatim because they are evaluated against the sandbox's own clock, which starts at the template's initial clock. The operator gets exactly the role the template marks with the placeholder (owner, Group_Creator, or Accepted_Member, Req 20.8). The template contains a FILLING Group_Capsule with a persona holding an INVITED invitation, a SEALED Group_Capsule with ≥ 3 members whose opening is reachable, a Demo_Event whose three phases are reachable, demo AI content, ≥ 2 perspectives, and presentation content (Req 20.6).

#### Operating rules

- All normal RPCs work on sandbox rows when the caller is the operator; the role, membership, record-state, and sealed checks are identical, with `app.clock_for(sandbox_id)` as the clock (Req 20.10, 20.11). A Demo_Clock grants no extra access.
- Fast-forward limit: `app.sandbox_ff_limit(s) = greatest(max(effective opens_at of sandbox capsules), max(ends_at + 24 h of sandbox events))`.
- Opening after fast-forward: `demo_fast_forward` materializes transitions synchronously and the presentation content is cloned (no AI), so the Then_vs_Now_Presentation is readable as soon as the RPC returns; the client navigates there on success (Req 20.15).
- Simulated actions set `simulated = true` on `invitations` acceptance and `early_open_votes`; the UI shows "Simulated" (Req 20.19).
- No uploads: `app.staging_upload_allowed` returns false for capsules with `demo_scope <> 'none'`, and `finalize-media` and `private.finalize_media_asset` fail with `TT_DEMO_UPLOADS_DISABLED`; sandbox rows reference read-only `demo-media` objects (Req 20.29).
- New records added in a sandbox get AI status `unavailable` and no fetch (Req 20.30).
- An anonymous session (`is_anonymous`) can read what an Anonymous_Visitor reads and can write only inside its own sandbox (Req 20.31): every non-demo RPC calls `app.require_full_user()`, and every RLS policy that grants more than public reads requires `app.is_full_user()` or sandbox ownership.
- Labels: every screen that shows a showcase or sandbox record or the Demo_Clock renders a persistent "Demo" / "Simulation" banner, plus the snapshot label for showcase rows (Req 20.5).

#### The four demo safeguards

| # | Safeguard | Where it is enforced |
|---|---|---|
| S1 | **No AI and no metadata fetch in sandboxes** (Req 20.30). `ai-worker` eligibility gate rule 2 refuses `showcase`, `template`, and `sandbox` rows; `fetch-source-metadata` returns `metadata_unavailable` without network access for sandbox Source_Cards; AI status of records added in a sandbox is set to `unavailable`. | C5, C7 |
| S2 | **Anonymous sessions write only to their own sandbox** (Req 20.31, 20.43). Every non-demo RPC starts with `app.require_full_user()`; the `demo_*` RPCs start with `app.require_demo_operator(sandbox_id)`; storage upload helper requires `app.is_full_user()` and `demo_scope = 'none'`. | C3, C4, DM RLS |
| S3 | **Atomic creation and the 200 cap** (Req 20.23, 20.24). `demo_start` takes `pg_advisory_xact_lock`, counts unexpired, unretired sandboxes, and inserts in one transaction; the partial unique index on `demo_sandboxes(owner_id) where retired_at is null` is a second guard. | C4 `demo_start`, DM |
| S4 | **Idempotent re-init** (Req 20.22). A second `demo_start` by the same identity returns the existing valid (unexpired, unretired) sandbox, retires an expired one of the same owner first (the worker deletes it later), and creates no second active sandbox. | C4 `demo_start` |

#### Expiry and deletion

RLS and RPC guards check `now() < expires_at` (Server_Time, not the Demo_Clock), so a sandbox is unusable at 24 h even before deletion (Req 20.25). The Due_Worker deletes expired sandboxes with `SET LOCAL app.sandbox_purge = '<id>'` (which lets the append-only triggers accept the cascade for that sandbox only) and `DELETE FROM demo_sandboxes WHERE id = <id>`; `ON DELETE CASCADE` removes every row carrying the ID and nothing else (Req 20.26).

#### Isolation argument (no demo path changes Server_Time-based authorization of non-DEMO records)

1. Every non-DEMO row has `sandbox_id IS NULL` (CHECK constraint), so its clock is `now()` by the first branch of `app.clock_for`, which reads no table (Req 20.20).
2. Demo RPCs (`demo_*`) only update `demo_sandboxes` rows owned by the caller and rows `WHERE sandbox_id = <caller's sandbox>`; the scope trigger forbids cross-scope references, so cascades and clones cannot reach non-DEMO rows (Req 20.21).
3. Reset and purge set `app.sandbox_purge` to one ID; the append-only triggers accept deletions only for rows with that `sandbox_id`.
4. Showcase and template rows cannot be written by any API path (trigger plus RPC guard).
5. Therefore persisted status, timestamps, and `opens_at` of non-DEMO capsules and events can change only through non-demo RPCs and the Due_Worker's non-demo steps, both of which use `now()`. Requirements 23.14, 23.38, and 23.40 test this by snapshotting every non-DEMO capsule and event row before and after each demo operation.

### 10. Scheduled workflows (GitHub Actions)

| Workflow | Schedule (UTC cron) | Call | Secret | Behaviour |
|---|---|---|---|---|
| `supabase-keepalive.yml` | `17 3 * * *` (daily) | `POST <SUPABASE_URL>/functions/v1/keepalive` | `KEEPALIVE_SECRET` | Function runs `select app.keepalive()` (one `SELECT` on `profiles` with `LIMIT 1`), modifies nothing (Req 21.1) |
| `process-due-actions.yml` | `*/10 * * * *` (every 10 min, inside the required 5–15 min range) | `POST <SUPABASE_URL>/functions/v1/due-worker` | `WORKER_SECRET` | Runs the Due_Worker steps and prints the JSON counts (Req 21.2, 21.10) |

- Secrets are stored in GitHub Actions secrets and in Supabase function secrets, never in the repository (Req 21.4, 24.8). Workflows use `curl --fail-with-body` with `--max-time 120`; a non-2xx response fails the run, which emails the repository owner.
- GitHub cron runs in UTC, has a 5-minute minimum interval, can be delayed under load, and is disabled after 60 days without repository activity in public repositories. The README states that the keepalive is a prototype mitigation, not an availability guarantee (Req 21.11), and documents re-enabling a disabled workflow. Delays never affect access because of D2.
- `workflow_dispatch` is enabled on both workflows for manual runs.

#### Due_Worker body (Req 21.6, order preserved)

`due-worker` (Edge Function) runs:

1. `private.process_due_transitions(p_limit := 500)`, which executes, in order:
   a. **Seal**: FILLING Personal_Capsules and FILLING Group_Capsules with ≥ 2 Accepted_Members whose deadline ≤ clock: `status = SEALED`, `sealed_at = sealing_deadline`, `opens_at = app.add_horizon(sealing_deadline, horizon of the in-force version)`; freeze roster (`capsule_roster_snapshot` rows, audit with roster count and `sealed_at`, Req 6.13); expire INVITED invitations (Req 6.14); notify sealed.
   b. **Cancel**: FILLING Group_Capsules with < 2 Accepted_Members past the deadline: CANCELLED, audit, notify creator and members (Req 5.19).
   c. **Expire invitations**: INVITED with `expires_at ≤ clock` (Req 6.10).
   d. **Expire Early_Open_Requests**: PENDING with `expires_at ≤ clock` → EXPIRED; notify outcome (Req 7.16, 7.22).
   e. **Open**: SEALED with `opens_at ≤ clock` → OPENED; notify each authorized recipient (Req 3.14, 7.18); run public-release content checks for Public on opening capsules (Req 19.11, 19.12); enqueue presentation jobs (Req 13.4).
   Each item runs inside its own `BEGIN … EXCEPTION WHEN OTHERS` block (a subtransaction). A failing item records `{ item_type, item_id, error }` in `worker_errors` and the loop continues (Req 21.7). Rows are selected with `FOR UPDATE SKIP LOCKED` so concurrent runs do not double-process; transitions are written with `WHERE status = <expected>` guards and notifications use idempotency keys, so a repeated run applies each transition once (Req 21.9).
   Non-demo rows use `now()`. Sandbox rows use their sandbox clock. Showcase and template rows are excluded by `WHERE demo_scope IN ('none','sandbox')` (Req 21.12).
2. **AI retries**: claim eligible jobs (`awaiting_retry` or `queued`, `retry_count < 3`, `next_attempt_at ≤ now()`, which is ≥ 60 s after the previous attempt) and process them in-process within a 100 s budget (Req 21.6, 21.8).
3. **Sandbox deletion** (Req 20.26): `private.process_due_sandboxes(p_limit := 50)` deletes sandboxes with `expires_at ≤ now()`, one per subtransaction, each with `set local app.sandbox_purge = '<id>'`; the cascade removes only rows carrying that `sandbox_id`. The owner ids of the deleted sandboxes are recorded in `private.sandbox_cleanup_queue (owner_id, deleted_at)` in the same transaction so step 4 can find them even though the sandbox rows are gone.
4. **Anonymous Auth user cleanup** (Req 20.34, always after step 3 so the sandbox data is already gone): the `due-worker` function reads up to 50 candidates from `private.list_expired_anonymous_users` (anonymous Auth users whose sandbox is expired or deleted, or whose id is in `sandbox_cleanup_queue`) and deletes each with the Auth admin API under the rules in "CAPTCHA and anonymous account cleanup". Each deletion re-checks `is_anonymous = true` and `private.anonymous_user_has_foreign_data(uid) = false` immediately before the call, writes an `anonymous_user_deleted` audit entry (user id only), and removes the queue row. Non-anonymous accounts and anonymous accounts holding data outside a sandbox are never deleted.
5. **Staging cleanup** (Req 4.24): list staged objects older than 24 hours (`private.list_stale_staging_objects`) and delete them through the Storage API (see "5a. Media staging and finalization"); then remove orphaned permanent media objects with no `media_assets` row for more than one hour.
6. Return `{ sealed, cancelled, invitationsExpired, requestsExpired, opened, aiJobsRetried, sandboxesDeleted, anonymousUsersDeleted, stagingObjectsDeleted, failed: { … } }` (Req 21.7, 21.10). Steps 3 to 5 are idempotent: deleting an already-deleted sandbox, user, or object is a no-op.

**Cleanup sequence, in one picture** (sandbox expires at 24 h; every step safe to repeat):

```mermaid
sequenceDiagram
  participant GH as GitHub Actions (every 10 min)
  participant DW as due-worker (service role)
  participant DB as PostgreSQL
  participant AU as Auth admin API
  participant ST as Storage API
  GH->>DW: POST + worker secret
  DW->>DB: process_due_transitions, AI retries
  DW->>DB: process_due_sandboxes (cascade delete by sandbox_id, queue owner ids)
  DW->>DB: list_expired_anonymous_users
  loop each candidate (≤ 50)
    DW->>DB: re-check is_anonymous and no data outside sandbox
    DW->>AU: deleteUser(id)
    DW->>DB: audit anonymous_user_deleted, dequeue
  end
  DW->>DB: list_stale_staging_objects / list_orphan_media_objects
  DW->>ST: remove([...])
  DW-->>GH: JSON counts
```

`app.materialize_capsule(id)` runs steps a, b, and e for a single capsule. RPCs call it before acting, so persisted status matches Effective_Status whenever a write depends on it.

#### Scheduler scope

GitHub Actions is the **only** scheduler in the MVP. `pg_cron` and every other database-side scheduler are excluded (Requirements, "Scope and Priority"); the design adds no `cron.schedule` job, does not enable the extension, and has no optional pg_cron path. The Due_Worker and keepalive are idempotent, so a delayed, duplicated, or skipped GitHub run changes nothing about access (D2), only how soon transitions are persisted and notifications appear.

## Data Models

The DDL below is the design-level schema. Migrations will implement it in numbered files; names and types are binding, and minor additions (for example extra indexes found during load testing) are allowed if they do not weaken a constraint. All timestamps are `timestamptz` and stored in UTC (Req 3.17, 8.13). Extensions: `pgcrypto` (UUIDs, digests), `citext` (not required; handles are already lowercase), `pgtap` (tests only; not installed, database tests are DEFERRED). `pgcrypto` and `uuid-ossp` are already installed on the hosted project, so the first migration needs no new extension. `pg_net` is not needed and not installed.

### Enumerated types (schema `app`)

```sql
create type app.capsule_kind        as enum ('personal','group','annual');
create type app.capsule_status      as enum ('DRAFT','FILLING','SEALED','OPENED','CANCELLED');
create type app.visibility          as enum ('PRIVATE','GROUP_PRIVATE','PUBLIC_ON_OPENING');
create type app.filling_window      as enum ('P7D','P30D');
create type app.opening_horizon     as enum ('P30D','P6M','P1Y','P3Y','P5Y');
create type app.contribution_type   as enum ('text','prediction','photo','source_link','video_link');
create type app.invitation_status   as enum ('INVITED','ACCEPTED','DECLINED','EXPIRED');
create type app.eor_status          as enum ('PENDING','APPROVED','REJECTED','EXPIRED');
create type app.vote_decision       as enum ('ACCEPT','REJECT');
create type app.event_category      as enum ('world_international','politics_policy','local_community','sports',
  'science_research','technology_innovation','business_economy','entertainment','movies_tv_music',
  'culture_society','gaming','education','environment_climate','personal_milestones','other');   -- Req 8.2
create type app.event_status        as enum ('scheduled','live','ended','archived');               -- curation status; phase is derived
create type app.event_phase         as enum ('BEFORE','DURING','AFTER');
create type app.event_record_kind   as enum ('prediction','live_experience','event_reflection');
create type app.prediction_subkind  as enum ('prediction','expectation');
create type app.metadata_status     as enum ('pending','ok','metadata_unavailable','user_entered');
create type app.ai_status           as enum ('pending','ready','unavailable','failed','not_requested');
create type app.ai_job_type         as enum ('capture_snapshot','opening_presentation');
create type app.ai_job_status       as enum ('queued','running','awaiting_retry','deferred','succeeded','failed','unavailable','not_requested');
create type app.ai_classification   as enum ('factual_claim','opinion','prediction','personal_experience','insufficient_evidence');
create type app.evidence_label      as enum ('SUPPORTED_BY_AVAILABLE_SOURCES','CONTRADICTED_BY_AVAILABLE_SOURCES',
  'DISPUTED_OR_CONTESTED','UNVERIFIED','INSUFFICIENT_EVIDENCE');
create type app.outcome_label       as enum ('measurable','subjective','unresolved');
create type app.notification_type   as enum ('capsule_invitation','contract_acceptance','contract_decline',
  'contract_version_proposed','group_contributions','early_open_request','early_open_outcome','capsule_sealed',
  'capsule_cancelled','capsule_opened','event_activity','then_now_reflection','content_check_notice');
create type app.report_category     as enum ('harassment_abuse','hate_discrimination','privacy_violation','illegal_content','spam','other');
create type app.report_status       as enum ('OPEN','RESOLVED','DISMISSED');
create type app.moderation_state    as enum ('visible','restricted','quarantined');
create type app.moderation_action   as enum ('restrict','quarantine','dismiss');
create type app.content_check       as enum ('pending','passed','failed');
create type app.demo_scope          as enum ('none','showcase','template','sandbox');
create type app.profile_kind        as enum ('user','demo_persona','demo_operator');   -- demo_operator: profile row created by demo_start for an anonymous Demo_Session_Identity, deleted with its Auth user
create type app.theme_preference    as enum ('system','light','dark');
create type app.target_type         as enum ('contribution','event_record','event_post','source_card','reflection','profile');
```

Category display names ("World and international affairs", …, "Other") live in `src/domain/events/categories.ts`. Using an enum makes an unsupported category a type error that the database rejects (Req 8.3).

### Shared column groups

- **Demo columns** (on every table marked "demo-capable"): `demo_scope app.demo_scope not null default 'none'`, `sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade`, `check ((demo_scope = 'sandbox') = (sandbox_id is not null))`. Showcase-capable tables also have `snapshot_label text null` (required when `demo_scope = 'showcase'`), and `is_demo_content boolean not null default false` where AI output is stored.
- **Moderation columns** (on content tables): `moderation_state app.moderation_state not null default 'visible'`.

### Identity and administration

```sql
create table public.profiles (               -- demo-capable (personas only)
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete cascade,
  kind app.profile_kind not null default 'user',
  handle text not null check (handle ~ '^[a-z0-9_]{3,30}$'),                     -- Req 2.8
  display_name text not null check (char_length(display_name) between 1 and 50), -- Req 2.10
  bio text not null default '' check (char_length(bio) <= 280),
  avatar_path text null,
  theme_preference app.theme_preference not null default 'system',
  event_room_notice_ack_at timestamptz null,                                     -- Req 27.15
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((kind in ('user','demo_operator')) = (auth_user_id is not null)),
  check (kind = 'demo_persona' or id = auth_user_id)
);
create unique index profiles_handle_lower on public.profiles (lower(handle));    -- case-insensitive uniqueness

create table public.admin_users (            -- no client privileges at all (Req 27.34, 27.35)
  user_id uuid primary key references public.profiles(id) on delete cascade,
  granted_at timestamptz not null default now(), note text not null default ''
);
```

### Events and Event Rooms

```sql
create table public.events (                 -- demo-capable, showcase-capable
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{1,100}$'),
  title text not null check (char_length(title) between 1 and 200),
  category app.event_category not null,
  parent_event_id uuid null references public.events(id),
  starts_at timestamptz not null, ends_at timestamptz not null,
  prediction_cutoff_at timestamptz not null,
  status app.event_status not null default 'scheduled',
  outcome_summary text null,                  -- curated outcome shown in After (Req 9.18)
  snapshot_phase app.event_phase null,        -- showcase only (Req 9.23)
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),                              -- Req 8.11
  check (prediction_cutoff_at <= starts_at),                -- Req 8.10
  check (parent_event_id is null or parent_event_id <> id)  -- Req 8.5 (self)
);
-- trigger app.events_defaults: prediction_cutoff_at := coalesce(new.prediction_cutoff_at, new.starts_at) (Req 8.9)
-- trigger app.events_tree_guard: recursive CTE rejects cycles and depth > 3 (Req 8.4, 8.5)
create index events_category_starts on public.events (category, starts_at);

create table public.event_sources (          -- curated seeded sources (part of Retrieved_Source_Set)
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  url text not null check (char_length(url) <= 2048), title text not null, publisher text null,
  published_at timestamptz null, retrieved_at timestamptz not null, curator_summary text not null default '',
  demo_scope …, sandbox_id …
);

create table public.event_follows (          -- demo-capable
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  demo_scope …, sandbox_id …,
  primary key (user_id, event_id)            -- Req 26.3
);

create table public.event_posts (            -- social content, separate table (Req 10.1)
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  parent_post_id uuid null references public.event_posts(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(), edited_at timestamptz null,
  moderation_state …, demo_scope …, sandbox_id …, snapshot_label text null
);
create index event_posts_event_created on public.event_posts (event_id, created_at desc, id);

create table public.event_records (          -- preserved records
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  kind app.event_record_kind not null,                       -- server-assigned (Req 9.14)
  prediction_subkind app.prediction_subkind null,
  body text not null check (char_length(body) between 1 and 2000),
  saved_from_post_id uuid null references public.event_posts(id) on delete set null,  -- Req 10.4, 10.7
  created_at timestamptz not null default now(),             -- Server_Time (Req 9.10)
  edited_at timestamptz null,
  ai_status app.ai_status not null default 'pending',
  moderation_state …, demo_scope …, sandbox_id …, snapshot_label text null, snapshot_phase app.event_phase null,
  check ((kind = 'prediction') = (prediction_subkind is not null))
);
create index event_records_event_created on public.event_records (event_id, created_at desc, id);  -- Req 9.20
create index event_records_author_created on public.event_records (author_id, created_at);        -- Req 17.9

create table public.source_domain_policies ( -- thumbnail display permission (Req 11.8, 11.9)
  domain text primary key, thumbnail_display_permitted boolean not null default false
);

create table public.source_cards (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id),
  event_id uuid null references public.events(id),                    -- required when parent is Event_Room
  event_record_id uuid null references public.event_records(id) on delete cascade,
  event_post_id uuid null references public.event_posts(id) on delete cascade,
  contribution_id uuid null references public.capsule_contributions(id) on delete cascade,
  url text not null check (char_length(url) between 1 and 2048),
  url_host text not null,
  title text null check (title is null or char_length(title) <= 300),
  publisher text null check (publisher is null or char_length(publisher) <= 200),
  published_at timestamptz null, description text null check (description is null or char_length(description) <= 500),
  thumbnail_url text null check (thumbnail_url is null or char_length(thumbnail_url) <= 2048),
  category app.event_category null,
  commentary text not null default '' check (char_length(commentary) <= 2000),   -- Req 11.2, 11.6
  metadata_status app.metadata_status not null default 'pending',
  metadata_retrieved_at timestamptz null,
  ai_status app.ai_status not null default 'pending',
  saved_at timestamptz not null default now(),
  moderation_state …, demo_scope …, sandbox_id …,
  check (num_nonnulls(contribution_id, event_id) >= 1),
  check (contribution_id is null or (event_record_id is null and event_post_id is null))
);
create index source_cards_author_saved on public.source_cards (author_id, saved_at);
create index source_cards_event on public.source_cards (event_id, saved_at desc);
```

### Capsules, contracts, membership

```sql
create table public.capsules (               -- demo-capable, showcase-capable
  id uuid primary key default gen_random_uuid(),
  kind app.capsule_kind not null,
  owner_id uuid null references public.profiles(id),            -- personal owner / Group_Creator; null for annual
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  status app.capsule_status not null default 'DRAFT',
  visibility app.visibility not null,
  filling_window app.filling_window not null,
  opening_horizon app.opening_horizon not null,                 -- personal: live value; group: mirrors in-force version
  draft_allowed_types app.contribution_type[] null,             -- group DRAFT terms before v1
  draft_event_id uuid null references public.events(id),
  event_id uuid null references public.events(id),
  filling_started_at timestamptz null,
  sealing_deadline timestamptz null,
  sealed_at timestamptz null,
  opens_at timestamptz null,
  initial_opens_at timestamptz null,                            -- opens_at at seal, kept for audit
  opened_at timestamptz null, cancelled_at timestamptz null,
  in_force_version int null,
  public_release_checked_at timestamptz null,                  -- Req 19.11 release check done
  showcase_group_key text null,
  created_at timestamptz not null default now(),
  demo_scope …, sandbox_id …, snapshot_label text null,
  check (kind <> 'personal' or visibility in ('PRIVATE','PUBLIC_ON_OPENING')),        -- Req 14.1
  check (kind <> 'group' or visibility in ('GROUP_PRIVATE','PUBLIC_ON_OPENING')),
  check (kind = 'annual' or owner_id is not null),
  check (opens_at is null or sealed_at is null or opens_at > sealed_at),               -- Req 3.10
  check (status not in ('SEALED','OPENED') or (sealed_at is not null and opens_at is not null)),
  check (status = 'DRAFT' or kind = 'annual' or sealing_deadline is not null)
);
create index capsules_opens_status on public.capsules (opens_at, status);              -- Req 3.18
create index capsules_deadline_status on public.capsules (sealing_deadline, status);
create index capsules_owner_created on public.capsules (owner_id, created_at);
create index capsules_public_opened on public.capsules (opens_at desc) where visibility = 'PUBLIC_ON_OPENING';

create table public.capsule_contract_versions (   -- immutable snapshots (Req 5.15)
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  version_no int not null check (version_no >= 1),
  canonical_text text not null,                      -- Capsule_Contract_Serializer output (Req 25.1)
  canonical_sha256 bytea not null,
  filling_window app.filling_window not null, sealing_deadline timestamptz not null,
  opening_horizon app.opening_horizon not null, visibility app.visibility not null,
  allowed_types app.contribution_type[] not null check (cardinality(allowed_types) >= 1),
  linked_event_id uuid null references public.events(id),
  proposed_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  demo_scope …, sandbox_id …,
  primary key (capsule_id, version_no)
);
-- trigger: canonical_text must equal app.contract_canonical_text(<columns>) on insert; UPDATE/DELETE always rejected

create table public.contract_acceptances (       -- append-only
  capsule_id uuid not null, version_no int not null,
  user_id uuid not null references public.profiles(id),
  accepted_at timestamptz not null default now(),
  simulated boolean not null default false,
  demo_scope …, sandbox_id …,
  primary key (capsule_id, version_no, user_id),
  foreign key (capsule_id, version_no) references public.capsule_contract_versions on delete cascade
);

create table public.invitations (                -- demo-capable
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  invitee_id uuid not null references public.profiles(id),
  inviter_id uuid not null references public.profiles(id),
  status app.invitation_status not null default 'INVITED',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,               -- least(created_at + 14 days, sealing_deadline) (Req 6.1)
  responded_at timestamptz null, accepted_version int null,
  simulated boolean not null default false,
  demo_scope …, sandbox_id …,
  check (expires_at <= created_at + interval '14 days')
);
create unique index invitations_one_open on public.invitations (capsule_id, invitee_id)
  where status in ('INVITED','ACCEPTED');        -- Req 6.2
create index invitations_invitee on public.invitations (invitee_id, status);

create table public.capsule_members (            -- Accepted_Members (including the Group_Creator)
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  accepted_version int not null, accepted_at timestamptz not null,
  is_creator boolean not null default false,
  invitation_id uuid null references public.invitations(id),
  demo_scope …, sandbox_id …,
  primary key (capsule_id, user_id)               -- Req 6.11
);

create table public.capsule_roster_snapshots (   -- frozen roster written at seal persistence (Req 6.13)
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  frozen_at timestamptz not null,
  demo_scope …, sandbox_id …,
  primary key (capsule_id, user_id)
);
```

### Contributions, media, reflections

```sql
create table public.capsule_contributions (      -- METADATA (readable by audience in every state)
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  content_type app.contribution_type not null,
  created_at timestamptz not null default now(),             -- Server_Time (Req 4.4)
  publish_publicly boolean not null default false,           -- Req 4.4, 14.5
  ai_processing_consent boolean not null default false,      -- Req 4.4, 28.1
  event_id uuid null references public.events(id),           -- Req 8.8 (zero or one)
  source_item_type app.target_type null, source_item_id uuid null,   -- Add to capsule link (Req 10.8)
  content_check_status app.content_check not null default 'pending',
  ai_status app.ai_status not null default 'not_requested',
  moderation_state …, demo_scope …, sandbox_id …, snapshot_label text null
);
create index contributions_capsule_created on public.capsule_contributions (capsule_id, created_at);
create index contributions_author_created on public.capsule_contributions (author_id, created_at);  -- Req 17.9
create index contributions_event on public.capsule_contributions (event_id) where event_id is not null;

create table public.contribution_payloads (      -- PAYLOAD (sealed barrier applies)
  contribution_id uuid primary key references public.capsule_contributions(id) on delete cascade,
  body_text text null check (body_text is null or char_length(body_text) between 1 and 10000),   -- Req 4.6
  video_url text null check (video_url is null or (char_length(video_url) <= 2048 and video_url ~* '^https?://')),
  image_description text null check (image_description is null or char_length(image_description) <= 500),
  payload_sha256 bytea not null,                 -- integrity metadata; recomputed by trigger
  updated_at timestamptz not null default now(),
  demo_scope …, sandbox_id …
);

create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  bucket text not null check (bucket in ('capsule-media','demo-media')),
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp')),   -- Req 4.10
  size_bytes int not null check (size_bytes between 1 and 3145728),                         -- Req 4.9
  width_px int not null check (width_px between 1 and 2048),
  height_px int not null check (height_px between 1 and 2048),                              -- Req 4.8
  checksum_sha256 text not null check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  demo_scope …, sandbox_id …
);
-- trigger: at most 5 rows per contribution_id (Req 4.7)

create table public.contribution_reflections (   -- "Now" (Req 13.11, 13.13)
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  moderation_state …, demo_scope …, sandbox_id …
);
create index reflections_contribution on public.contribution_reflections (contribution_id, created_at);
```

### Early opening

```sql
create table public.early_open_requests (        -- retained audit record (Req 7.20)
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  proposed_open_at timestamptz not null,
  status app.eor_status not null default 'PENDING',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,               -- least(created_at + 168 h, proposed_open_at) (Req 7.6)
  closed_at timestamptz null,
  demo_scope …, sandbox_id …, snapshot_label text null,
  check (expires_at <= proposed_open_at), check (proposed_open_at > created_at)
);
create unique index eor_one_pending on public.early_open_requests (capsule_id) where status = 'PENDING';  -- Req 7.5

create table public.early_open_votes (           -- append-only (Req 7.20)
  request_id uuid not null references public.early_open_requests(id) on delete cascade,
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  voter_id uuid not null references public.profiles(id),
  decision app.vote_decision not null,
  voted_at timestamptz not null default now(),
  simulated boolean not null default false,
  demo_scope …, sandbox_id …,
  primary key (request_id, voter_id)             -- Req 7.11
);
```

### AI

```sql
create table public.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  target_type app.target_type not null, target_id uuid not null,
  job_type app.ai_job_type not null, prompt_version text not null,
  status app.ai_job_status not null default 'queued',
  retry_count int not null default 0 check (retry_count between 0 and 3),
  next_attempt_at timestamptz not null default now(), locked_at timestamptz null,
  error_summary text null check (error_summary is null or char_length(error_summary) <= 500),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (target_type, target_id, job_type, prompt_version)                      -- Req 12.22
);
create index ai_jobs_due on public.ai_jobs (next_attempt_at) where status in ('queued','awaiting_retry','deferred');

create table public.ai_context_snapshots (       -- separate from originals (Req 12.1)
  id uuid primary key default gen_random_uuid(),
  target_type app.target_type not null, target_id uuid not null,
  prompt_version text not null,
  status app.ai_status not null,
  classification app.ai_classification null,
  evidence_label app.evidence_label null,
  summary jsonb null,                             -- [{ text, citationIds[], unsourced }]
  positions jsonb null,                           -- per-claim positions when sources disagree (Req 12.13)
  missing_evidence boolean not null default false,
  provider text null, model text null, generated_at timestamptz null,
  generated_after_opening boolean not null default false,
  is_demo_content boolean not null default false,
  demo_scope …, sandbox_id …,
  unique (target_type, target_id, prompt_version),
  check (evidence_label is null or classification = 'factual_claim'),
  check (status <> 'ready' or (classification is not null and provider is not null and model is not null and generated_at is not null))
);

create table public.ai_citations (               -- one row per validated citation (Req 12.11)
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid null references public.ai_context_snapshots(id) on delete cascade,
  presentation_id uuid null references public.then_now_presentations(id) on delete cascade,
  source_kind text not null check (source_kind in ('source_card','event_source')),
  source_id uuid not null,
  title text not null, url text not null, publisher text null, published_at timestamptz null,
  retrieved_at timestamptz not null,
  demo_scope …, sandbox_id …,
  check (num_nonnulls(snapshot_id, presentation_id) = 1)
);
-- trigger app.citation_in_retrieved_set: source_id must belong to the job's Retrieved_Source_Set (Req 12.10)

create table public.then_now_presentations (
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  prompt_version text not null, status app.ai_status not null,
  known_then_snapshot_id uuid null references public.ai_context_snapshots(id),
  happened_later jsonb null, bigger_picture jsonb null,   -- Section objects
  perspectives jsonb null,                                 -- [{ sourceRef:{type,id}, text, citationIds[] }]
  outcome app.outcome_label null,
  provider text null, model text null, generated_at timestamptz null,
  is_demo_content boolean not null default false,
  demo_scope …, sandbox_id …,
  unique (contribution_id, prompt_version)
);
```

### Notifications, reports, moderation, audit

```sql
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  type app.notification_type not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and app.payload_keys_allowed(type, payload)),
  idempotency_key text not null unique,                   -- Req 16.3
  dedupe_scope uuid null,
  read_at timestamptz null, created_at timestamptz not null default now(),
  demo_scope …, sandbox_id …
);
create unique index notifications_unread_dedupe on public.notifications (recipient_id, type, dedupe_scope)
  where read_at is null and dedupe_scope is not null;     -- Req 16.17, 26.13
create index notifications_recipient_created on public.notifications (recipient_id, created_at desc, id);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid null references public.profiles(id),   -- null for system content-check reports
  source text not null default 'user' check (source in ('user','system_content_check')),
  target_type app.target_type not null, target_id uuid not null,
  category app.report_category not null,
  comment text not null default '' check (char_length(comment) <= 1000),   -- Req 19.3
  status app.report_status not null default 'OPEN',
  created_at timestamptz not null default now(), resolved_at timestamptz null,
  check ((source = 'user') = (reporter_id is not null))
);
create unique index reports_one_open on public.reports (reporter_id, target_type, target_id) where status = 'OPEN';  -- Req 19.4
create index reports_open_created on public.reports (created_at) where status = 'OPEN';

create table public.moderation_actions (         -- append-only, Admin read only (Req 27.32)
  id uuid primary key default gen_random_uuid(),
  moderator_id uuid not null references public.profiles(id),
  report_id uuid null references public.reports(id),
  target_type app.target_type not null, target_id uuid not null,
  action app.moderation_action not null,
  reason text not null check (char_length(reason) between 1 and 500),
  previous_state app.moderation_state not null, resulting_state app.moderation_state not null,
  created_at timestamptz not null default now()
);

create table public.audit_log (                  -- append-only, Admin read only (Req 14.13, 27.32)
  id bigint generated always as identity primary key,
  actor_id uuid null, actor_kind text not null check (actor_kind in ('user','admin','system','demo_operator','demo_persona')),
  action text not null, target_type text not null, target_id uuid null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  demo_scope …, sandbox_id …
);
create index audit_target on public.audit_log (target_type, target_id, created_at);

create table public.worker_errors (              -- per-item Due_Worker failures (Req 21.7); service only
  id bigint generated always as identity primary key,
  run_id uuid not null, item_type text not null, item_id uuid null,
  error_category text not null, created_at timestamptz not null default now()
);

create table public.content_blocklist (          -- Admin-maintained (Req 19.11)
  id uuid primary key default gen_random_uuid(),
  term text not null unique check (char_length(term) between 2 and 100),
  created_at timestamptz not null default now()
);
```

### Annual Record

```sql
create table public.annual_records (             -- showcase-capable
  id uuid primary key default gen_random_uuid(),
  year int not null unique check (year between 1000 and 9999),   -- Req 22.1
  capsule_id uuid not null unique references public.capsules(id),  -- capsule kind = 'annual', owner null
  title text not null, editorial_summary text not null default '',
  demo_scope …, sandbox_id …
);

create table public.annual_record_items (
  annual_record_id uuid not null references public.annual_records(id) on delete cascade,
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  added_by uuid null references public.profiles(id), added_at timestamptz not null default now(),
  demo_scope …, sandbox_id …,
  primary key (annual_record_id, contribution_id)
);
-- Eligibility (Req 22.4–22.6) is enforced at insert (trigger) AND at read time (get_annual_record filters again),
-- so later consent withdrawal or moderation removes an item from display immediately.
```

### Demo

```sql
create table public.demo_templates (
  id text primary key,                           -- e.g. 'thentide-v1'
  initial_clock_at timestamptz not null,
  is_active boolean not null default true,
  operator_placeholder_id uuid not null          -- persona-like placeholder profile replaced by the operator at clone
);

create table public.demo_sandboxes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,                        -- auth.uid() of the Demo_Session_Identity (may be anonymous)
  template_id text not null references public.demo_templates(id),
  clock_at timestamptz not null,                 -- Demo_Clock
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,               -- created_at + 24 h (Req 20.25)
  check (expires_at = created_at + interval '24 hours')
);
create unique index demo_one_active_per_owner on public.demo_sandboxes (owner_id);  -- at most 1 row per owner; expired rows are deleted before a new start
create index demo_sandboxes_expires on public.demo_sandboxes (expires_at);
```

`demo_start` retires the caller's own expired sandbox (`retired_at`, no delete) before inserting a new one, so the partial unique index on `owner_id where retired_at is null` matches "at most one active sandbox" (Req 20.22); retired rows may coexist per owner until the worker purges them.

### Entity relationship diagram

```mermaid
erDiagram
  profiles ||--o{ capsules : "owns / creates"
  profiles ||--o{ capsule_members : "is member"
  profiles ||--o{ invitations : "invited"
  profiles ||--o{ capsule_contributions : "authors"
  profiles ||--o{ event_records : "authors"
  profiles ||--o{ event_posts : "authors"
  profiles ||--o{ event_follows : "follows"
  profiles ||--o{ notifications : "receives"
  profiles ||--o| admin_users : "may be"
  events ||--o{ events : "parent of"
  events ||--o{ event_records : "has"
  events ||--o{ event_posts : "has"
  events ||--o{ event_sources : "curated"
  events ||--o{ event_follows : "followed by"
  events ||--o{ source_cards : "context"
  capsules ||--o{ capsule_contract_versions : "versions"
  capsule_contract_versions ||--o{ contract_acceptances : "accepted by"
  capsules ||--o{ invitations : "offers"
  capsules ||--o{ capsule_members : "roster"
  capsules ||--o{ capsule_roster_snapshots : "frozen roster"
  capsules ||--o{ capsule_contributions : "contains"
  capsules ||--o{ early_open_requests : "requests"
  early_open_requests ||--o{ early_open_votes : "votes"
  capsule_contributions ||--|| contribution_payloads : "payload"
  capsule_contributions ||--o{ media_assets : "media"
  capsule_contributions ||--o{ source_cards : "source link"
  capsule_contributions ||--o{ contribution_reflections : "reflections"
  capsule_contributions ||--o{ then_now_presentations : "presentation"
  ai_context_snapshots ||--o{ ai_citations : "cites"
  then_now_presentations ||--o{ ai_citations : "cites"
  annual_records ||--|| capsules : "platform capsule"
  annual_records ||--o{ annual_record_items : "items"
  annual_record_items }o--|| capsule_contributions : "references"
  reports ||--o{ moderation_actions : "resolved by"
  demo_templates ||--o{ demo_sandboxes : "cloned into"
  demo_sandboxes ||--o{ capsules : "sandbox_id (cascade)"
  demo_sandboxes ||--o{ events : "sandbox_id (cascade)"
```

Every demo-capable table also has the `sandbox_id → demo_sandboxes` cascade edge; only two are drawn for readability.

### Immutability and integrity triggers

| Trigger (BEFORE …) | Table(s) | Rule | Req |
|---|---|---|---|
| `app.guard_sealed_capsule` | `capsule_contributions`, `contribution_payloads`, `media_assets`, `capsule_members`, `invitations`, `contract_acceptances`, `capsule_contract_versions` (insert) | Reject INSERT/UPDATE/DELETE when the capsule's Effective_Status is SEALED or OPENED, or FILLING at or after the deadline. Exceptions, each enforced by column comparison: `publish_publicly` true → false on a group contribution; `moderation_state` changes from `admin_moderate`; invitation status → EXPIRED by the seal/cancel step; `content_check_status`/`ai_status` updates from server steps; sandbox purge. | 3.11, 4.5, 5.20, 6.15, 19.10 |
| `app.guard_contract_version_immutable` | `capsule_contract_versions` | UPDATE and DELETE always rejected (except sandbox purge and parent capsule cascade of a sandbox) | 5.15 |
| `app.guard_append_only` | `early_open_votes`, `contract_acceptances`, `audit_log`, `moderation_actions` | UPDATE and DELETE rejected (except sandbox purge) | 7.20, 27.33 |
| `app.guard_eor_row` | `early_open_requests` | Only `status` (PENDING → terminal, once) and `closed_at` may change; DELETE rejected (except purge) | 7.20, 7.26 |
| `app.guard_event_record` | `event_records` | `kind`, `event_id`, `author_id`, `created_at` immutable; body edit and delete only for `kind = 'prediction'` before `prediction_cutoff_at` (event clock); `moderation_state` changes allowed | 9.5, 9.7, 9.15, 27.40 |
| `app.guard_capsule_lifecycle` | `capsules` | `opening_horizon` and `opens_at` immutable once Effective_Status ≥ SEALED, except `opens_at` set by the EOR approval path (guarded by `set local app.eor_approval = <request id>`); `sealing_deadline` immutable once set; `opens_at > sealed_at` | 3.9, 3.10, 5.16, 7.28 |
| `app.payload_hash` | `contribution_payloads` | Recompute `payload_sha256` on insert/update | 23.13 (byte identity check) |
| `app.assert_same_scope` | all child tables | Child `demo_scope`/`sandbox_id` equals parent's | 20.21 |
| `app.block_frozen_demo_writes` | all demo-capable tables | Reject writes to `showcase`/`template` rows unless `app.demo_seed = 'on'` | 20.4 |
| `app.media_limit` | `media_assets` | ≤ 5 per contribution | 4.7 |
| `app.events_tree_guard`, `app.events_defaults` | `events` | No cycles, depth ≤ 3, default cutoff | 8.4, 8.5, 8.9 |

Triggers are defense in depth; RPCs check the same rules first so the client receives a precise error code.

### Effective_Status derivation

```sql
create type app.capsule_state_t as (status app.capsule_status, sealed_at timestamptz, opens_at timestamptz, clock timestamptz);

create function app.capsule_state(c public.capsules) returns app.capsule_state_t
language plpgsql stable security definer set search_path = '' as $$
declare t timestamptz; s app.capsule_state_t; h app.opening_horizon; n int;
begin
  if c.demo_scope in ('showcase','template') then           -- fixed snapshots, no clock (Req 20.2)
    return (c.status, c.sealed_at, c.opens_at, null);
  end if;
  t := app.clock_for(c.sandbox_id);
  s := (c.status, c.sealed_at, c.opens_at, t);
  if c.status = 'FILLING' and t >= c.sealing_deadline then
    if c.kind = 'group' then
      select count(*) into n from public.capsule_members m where m.capsule_id = c.id;  -- roster cannot change after deadline
      if n < 2 then return ('CANCELLED', null, null, t); end if;
      select v.opening_horizon into h from public.capsule_contract_versions v
        where v.capsule_id = c.id and v.version_no = c.in_force_version;            -- in-force cannot change after deadline
    else h := c.opening_horizon; end if;
    s.sealed_at := c.sealing_deadline;                                               -- Req 3.6, 5.11
    s.opens_at  := app.add_horizon(c.sealing_deadline, h);                           -- Req 25
    s.status    := case when t >= s.opens_at then 'OPENED' else 'SEALED' end;
  elsif c.status = 'SEALED' and t >= c.opens_at then
    s.status := 'OPENED';                                                            -- Req 3.13
  end if;
  return s;
end $$;
```

Monotonicity: once the clock passes the deadline, both inputs to the derivation (member count and in-force version) are frozen, because every write that could change them is rejected at or after the deadline (Req 5.20, 6.15). Server_Time only moves forward. A Demo_Clock only moves forward too (fast-forward requires `target > clock_at`), except on reset, which also restores every record of that sandbox. Property 4 tests this.

```sql
create function app.add_horizon(p_ts timestamptz, p_h app.opening_horizon) returns timestamptz
language sql immutable set search_path = '' as $$
  select case p_h
    when 'P30D' then p_ts + interval '720 hours'                                     -- Req 25.9
    when 'P6M'  then ((p_ts at time zone 'UTC') + interval '6 months') at time zone 'UTC'
    when 'P1Y'  then ((p_ts at time zone 'UTC') + interval '1 year')   at time zone 'UTC'
    when 'P3Y'  then ((p_ts at time zone 'UTC') + interval '3 years')  at time zone 'UTC'
    when 'P5Y'  then ((p_ts at time zone 'UTC') + interval '5 years')  at time zone 'UTC'
  end
$$;
```

Converting to `timestamp` at UTC first makes the month and year arithmetic independent of the session `TimeZone`. PostgreSQL clamps a non-existent day to the last day of the target month (31 Jan + 1 month = 28/29 Feb; 29 Feb + 1 year = 28 Feb) and keeps the time of day (Req 25.10–25.12). Property 2 tests these claims against an independent TypeScript model.

Other derived states:

| Function | Rule |
|---|---|
| `app.invitation_state(i)` | INVITED → EXPIRED when `clock ≥ expires_at` or the capsule's Effective_Status is not FILLING (Req 6.10, 6.14). Showcase and template rows: the stored status, no clock (fixed snapshots, Req 20.2) |
| `app.eor_state(r)` | PENDING → EXPIRED when `clock ≥ expires_at` (Req 7.23). Showcase and template rows: the stored status, no clock (fixed snapshots, Req 20.2) |
| `app.event_phase(e)` | Showcase: `snapshot_phase`. Otherwise BEFORE if `clock < starts_at`, DURING if `starts_at ≤ clock ≤ ends_at`, AFTER if `clock > ends_at` (Req 9.1, 9.22, 9.23) |
| `app.predictions_frozen(e)` | `clock ≥ prediction_cutoff_at` (Req 9.2, 9.5) |
| `app.allowed_record_kind(e, clock)` | `prediction` if `clock < cutoff`; `live_experience` if DURING; `event_reflection` if AFTER; otherwise none (Req 9.14) |
| `app.frozen_roster(capsule_id)` | `capsule_members` of the capsule (equal to the roster at the deadline because changes are rejected after it) |
| `app.contribution_in_public_output(c)` | capsule `visibility = PUBLIC_ON_OPENING`, Effective_Status OPENED, `public_release_checked_at IS NOT NULL`, Public_Consent (group: `publish_publicly`; personal: capsule visibility), `content_check_status = 'passed'`, `moderation_state = 'visible'`, and `demo_scope IN ('none','showcase')` (Req 14.4–14.7, 19.12, 20.32) |

### RLS and privilege model

#### Principles

1. RLS is enabled on every table in `public` (Req 27.1). `anon` and `authenticated` get `SELECT` only on tables listed below with a read rule; every other table has no client privilege (Req 27.2).
2. No client `INSERT`/`UPDATE`/`DELETE` on any table (D1). Writes happen in RPCs owned by `postgres` (bypasses RLS) that check the rules themselves.
3. Every policy starts with a scope predicate: `demo_scope = 'none'` branch for normal rules, `demo_scope = 'showcase'` branch for public showcase reads, and `demo_scope = 'sandbox' AND app.owns_active_sandbox(sandbox_id)` for sandbox reads. No policy grants `template` rows.
4. Member-based reads require `app.is_full_user()`; an anonymous session therefore reads only what `anon` reads, plus its own sandbox (Req 20.31).

#### Read helper functions (STABLE, SECURITY DEFINER)

- `app.is_audience(capsule)`: personal → `owner_id = uid`; group → uid in `capsule_members`.
- `app.can_read_capsule_meta(capsule)`: audience; or Invitee with an effective INVITED invitation (limited columns through `get_capsule_overview` only); or capsule appears in Public_Output.
- `app.can_read_payload(contribution)`: let `st = Effective_Status`. True when (`st ∈ {DRAFT, FILLING}` and audience) or (`st = OPENED` and audience) or (`st = OPENED` and `app.contribution_in_public_output`) or (`st = CANCELLED` and author). There is no Admin clause: an Admin who is also a member or author is treated only as that member or author. Always false when `st = SEALED` (Req 3.20, 27.18). Quarantined or restricted rows are hidden from every actor except the author's own view of their restricted content; Admin review of them goes through `admin_inspect_reported_contribution` (Req 19.9, 19.14).
- `app.can_read_target(type, id)`: dispatches to the rule of the target's parent (Req 11.24, 12.24, 27.24, 27.25).
- `app.can_read_media(asset)`: `app.can_read_payload(parent contribution)` (Req 4.12, 27.27).

#### Policy matrix

Legend: **R** = SELECT allowed under the stated condition; **—** = no access; **RPC** = writes only through the named RPCs; **own** = rows where the actor is the subject. Actors: AV = Anonymous_Visitor (`anon`), ADS = anonymous demo session (`authenticated`, `is_anonymous`), NM = authenticated Non_Member, INV = Invitee, EC = Event_Contributor, PO = Personal_Capsule owner, AM = Accepted_Member (AM0 = with zero Contributions: identical rights to AM, Req 6.12), GC = Group_Creator, ADM = Admin, SVC = service role / worker. Writes for every human actor are RPC-only; the column "Writes (RPC)" lists who may successfully call. SVC bypasses RLS and is used only by Edge Functions.

| Table | AV | ADS | NM | INV | EC | PO | AM / AM0 | GC | ADM | Writes (RPC) |
|---|---|---|---|---|---|---|---|---|---|---|
| `profiles` (public columns via view `public_profiles`) | R | R | R | R | R | R | R | R | R | own (`update_profile`) |
| `profiles` (full row incl. theme, notice ack) | — | — | own | own | own | own | own | own | own | own |
| `admin_users` | — | — | — | — | — | — | — | — | — | none (SQL only, Req 27.34) |
| `events`, `event_sources` | R | R | R | R | R | R | R | R | R | ADM (`admin_upsert_event`) |
| `event_records`, `event_posts` (visible) | R | R | R | R | R | R | R | R | R (all states) | EC own (phase rules) |
| `source_cards` (event parent) | R | R | R | R | R | R | R | R | R | author |
| `source_cards` (contribution parent) | Public_Output | Public_Output | Public_Output | — | – | `can_read_payload` | `can_read_payload` | `can_read_payload` | **RPC only** | author while editable |
| `event_follows` | — | — | own | own | own | own | own | own | own | own (`follow_event`, `unfollow_event`) |
| `capsules` | Public_Output | Public_Output | Public_Output | via `get_capsule_overview` (limited) | – | own | member | creator | Public_Output | PO, GC (lifecycle RPCs) |
| `capsule_contract_versions`, `contract_acceptances` | — | — | — | in-force only via RPC | – | – | R | R | — | GC propose, AM accept |
| `invitations` | — | — | — | own | – | – | R (roster view of statuses) | R | — | GC invite; INV accept/decline |
| `capsule_members`, `capsule_roster_snapshots` | — | — | — | count only via RPC (Req 27.21) | – | – | R | R | — | system |
| `capsule_contributions` (metadata) | Public_Output | Public_Output | Public_Output | — | – | own capsule | member | member | **RPC only** (no policy) | author (`add/edit/delete`), consents author only |
| `contribution_payloads` | Public_Output | Public_Output | Public_Output | — | – | `can_read_payload` | `can_read_payload` | `can_read_payload` | **RPC only: no SELECT privilege and no RLS policy** (Req 27.45); `admin_inspect_reported_contribution` | author while editable |
| `media_assets` | Public_Output | Public_Output | Public_Output | — | – | `can_read_payload` | `can_read_payload` | `can_read_payload` | **RPC only** (descriptors via the inspect RPC, bytes via `media-url` with the report check) | `private.finalize_media_asset` (service role, called by `finalize-media`) |
| `contribution_reflections` | Public_Output (when parent is) | same | same | — | – | R (opened) | R (opened) | R (opened) | `admin_get_report_target` (OPEN report; reflections exist only on opened capsules) | audience of opened capsule |
| `early_open_requests`, `early_open_votes` | — | — | — | — | – | – | R (roster) | R (roster) | — | roster (create, vote) |
| `ai_context_snapshots`, `ai_citations`, `then_now_presentations` | if target readable | same | same | — | if target readable | if target readable | if target readable | if target readable | if target readable | SVC only |
| `ai_jobs`, `worker_errors` | — | — | — | — | — | — | — | — | — | SVC only |
| `notifications` | — | own (sandbox only) | own | own | own | own | own | own | own | system; recipient marks read via RPC |
| `reports` | — | — | own (as reporter) | own | own | own | own | own | R all | full User (`report_content`); ADM resolve |
| `moderation_actions`, `audit_log` | — | — | — | — | — | — | — | — | R | system only (Req 27.32, 27.33) |
| `content_blocklist`, `source_domain_policies` | — | — | — | — | — | — | — | — | R | ADM via RPC |
| `annual_records`, `annual_record_items` | R (eligible items) | R | R | R | R | R | R | R | R | ADM (`admin_add_annual_item`) |
| `demo_templates` | — | — | — | — | — | — | — | — | — | none |
| `demo_sandboxes` | — | own active | own active | own active | own active | own active | own active | own active | own active | operator (`demo_*`) |
| Any `demo_scope='showcase'` row | R (sealed barrier applies) | R | R | R | R | R | R | R | R | none |
| Any `demo_scope='sandbox'` row | — | own sandbox | own sandbox | own sandbox | own sandbox | own sandbox | own sandbox | own sandbox | own sandbox only (Req 20.9) | operator |
| Any `demo_scope='template'` row | — | — | — | — | — | — | — | — | — | none |

Notes:

- "Public_Output" means the row passes `app.contribution_in_public_output` (or, for `capsules`, at least one of its contributions does, plus capsule title and dates). Public_Output never includes Private or Group-private content (Req 14.4, 27.20, 27.22).
- An Event_Follow grants nothing: no policy references `event_follows` except its own (Req 26.7).
- **Admins hold no table-level read path to Contribution content.** On `capsule_contributions`, `contribution_payloads`, `media_assets`, and Contribution-parent `source_cards` the Admin column reads "RPC only": there is no Admin `SELECT` privilege or RLS policy, and the `authenticated` role's grants on `contribution_payloads` are limited by policy to the audience and Public_Output rows, so an Admin who is not also a member sees nothing. The single exception is the dedicated function `admin_inspect_reported_contribution(p_report_id, p_reason)`, which requires the Admin role, an OPEN report on the exact Contribution, a reason of 1 to 500 characters, writes an audit entry in the same transaction, returns only that Contribution, and has no write path (Req 19.10, 19.14, 27.36, 27.37, 27.43–27.45). A pgTAP test asserts that `has_table_privilege` and the `pg_policies` catalogue give no Admin-specific path to those tables.
- Invitee reads (Req 27.21) go only through `get_capsule_overview`, which returns the Invitation, inviter public profile, capsule title, in-force contract text, and Accepted_Member count. No table policy gives an Invitee rows from `capsule_members` or `capsule_contributions`.
- Sealed metadata reads (Req 27.19) work through direct `SELECT` on `capsule_contributions` (metadata table), `capsule_members`, `capsule_contract_versions`, and `early_open_*`, because those tables hold no payload.

#### Storage

| Bucket | Public | Limits (bucket config) | INSERT policy | SELECT policy | Signed URLs |
|---|---|---|---|---|---|
| `capsule-staging` | no | `file_size_limit = 3145728`, `allowed_mime_types = {image/jpeg,image/png,image/webp}` | **Client INSERT only**: object name `staging/<capsule_id>/<auth.uid()>/<uuid>`; `app.staging_upload_allowed(name)`: caller is the path's uid, owner or Accepted_Member, capsule `demo_scope = 'none'`, **Effective_Status FILLING** (so the Sealing_Deadline has not been reached), fewer than 20 staged objects under the prefix | **none** (no client SELECT, UPDATE, or DELETE policy) | none; the service role reads and deletes |
| `capsule-media` | no | same limits | **none for clients**; the `finalize-media` function writes with the service role after validation | none for clients | Only the `media-url` Edge Function, at most 300 s, after `app.can_read_media` (or the Admin report check) |
| `avatars` | yes (public Profile field) | 3 MB, same MIME list | Path `<uid>/<uuid>.<ext>`; full User | public | n/a |
| `demo-media` | no | – | none (seeded by migration) | none | `media-url` with the same checks against the referencing row |

Storage rows in the access matrix (writes are by object, not RPC): **AV, ADS, NM, INV, ADM**: no staging INSERT (ADS only acts inside its own sandbox, and the helper refuses sandbox capsules, Req 20.29); **PO / AM / AM0 / GC**: staging INSERT only while the capsule is effectively FILLING, otherwise denied; **no actor** (including the author, Group_Creator, and Admin) has a client policy that reads, updates, or deletes `capsule-staging` or `capsule-media` objects directly. The staging policy and the contribution-add policy use the same `app.capsule_state` function, so an upload cannot succeed in a state where `add_contribution` would be rejected (consistency check in the verification checklist, item (c)).

Deleting a contribution removes its `media_assets` rows; the Due_Worker orphan step removes the permanent objects through the Storage API (never by SQL `DELETE` on `storage.objects`, which would orphan the files).

##### Additional private tables (schema `private`, service role only)

`private.ai_usage_daily` (daily request counters, see "AI architecture"), `private.ai_runtime_config` (one row mirroring `AI_ENABLED` for the SQL side), `private.sandbox_cleanup_queue (owner_id uuid, deleted_at timestamptz)`, and `private.user_reference_columns (schema_name, table_name, column_name)` (the catalogue behind the "no data outside a sandbox" check). None is granted to `anon` or `authenticated`.

### Lifecycles

#### Capsule

```mermaid
stateDiagram-v2
  [*] --> DRAFT: create_personal_capsule / create_group_capsule
  DRAFT --> FILLING: start_filling (personal) / confirm_group_contract (group, v1)
  DRAFT --> CANCELLED: cancel_capsule
  FILLING --> SEALED: seal_personal_capsule (personal, before deadline)
  FILLING --> SEALED: clock ≥ deadline (personal, or group with ≥ 2 members), sealed_at = deadline
  FILLING --> CANCELLED: cancel_capsule before deadline
  FILLING --> CANCELLED: clock ≥ deadline and group with < 2 members
  SEALED --> OPENED: clock ≥ opens_at (opens_at may move earlier only by APPROVED request)
  OPENED --> [*]
  CANCELLED --> [*]
```

#### Invitation

```mermaid
stateDiagram-v2
  [*] --> INVITED: invite_member (FILLING, before deadline)
  INVITED --> ACCEPTED: accept_invitation (in-force version, before expiry and deadline)
  INVITED --> DECLINED: decline_invitation
  INVITED --> EXPIRED: clock ≥ expires_at, or capsule sealed / cancelled
  ACCEPTED --> [*]
  DECLINED --> [*]
  EXPIRED --> [*]
```

#### Contract_Version

```mermaid
stateDiagram-v2
  [*] --> Draft_terms: create_group_capsule (terms on capsule row)
  Draft_terms --> In_force_v1: confirm_group_contract (creator accepts)
  In_force_v1 --> Proposed_vN: propose_contract_version (creator accepts vN)
  Proposed_vN --> In_force_vN: every Accepted_Member accepts before deadline
  Proposed_vN --> Lapsed: deadline reached first (previous version stays in force)
  In_force_vN --> Proposed_vN: next proposal
  In_force_vN --> Frozen: deadline (seal)
  Lapsed --> Frozen
```

Version rows never change; "proposed", "in force", and "lapsed" are derived from `capsules.in_force_version`, the acceptances, and the deadline.

#### Early_Open_Request

```mermaid
stateDiagram-v2
  [*] --> PENDING: create_early_open_request (SEALED, member, date valid)
  PENDING --> REJECTED: any REJECT vote
  PENDING --> APPROVED: every roster member voted ACCEPT before expiry, opens_at := proposed
  PENDING --> EXPIRED: clock ≥ expires_at without full acceptance
  REJECTED --> [*]
  APPROVED --> [*]
  EXPIRED --> [*]
```

#### Event phases and prediction freeze

```mermaid
stateDiagram-v2
  [*] --> BEFORE_open: clock < prediction_cutoff_at
  BEFORE_open --> BEFORE_frozen: clock ≥ prediction_cutoff_at ("Predictions frozen")
  BEFORE_open --> DURING: cutoff = starts_at and clock ≥ starts_at
  BEFORE_frozen --> DURING: clock ≥ starts_at
  DURING --> AFTER: clock > ends_at
  AFTER --> [*]
```

Allowed Event_Record kinds: BEFORE_open → prediction; BEFORE_frozen → none; DURING → live_experience; AFTER → event_reflection. Event_Posts are allowed in every phase.

#### AI_Job

```mermaid
stateDiagram-v2
  [*] --> queued: enqueue (consent and permission ok)
  [*] --> not_requested: consent false
  [*] --> unavailable: provider not configured
  queued --> running: claim (SKIP LOCKED)
  awaiting_retry --> running: claim, retry_count += 1, ≥ 60 s later
  running --> succeeded: valid output stored
  running --> awaiting_retry: failure and retry_count < 3
  running --> failed: failure and retry_count = 3
  running --> deferred: target capsule effectively SEALED
  deferred --> queued: capsule OPENED
  running --> not_requested: consent withdrawn
```

#### Notification

```mermaid
stateDiagram-v2
  [*] --> Unread: app.notify (unique idempotency key, dedupe while unread)
  Unread --> Read: mark_notification_read (read_at := Server_Time)
  Read --> [*]
```

#### Report

```mermaid
stateDiagram-v2
  [*] --> OPEN: report_content / system content check
  OPEN --> RESOLVED: admin_moderate (restrict or quarantine)
  OPEN --> DISMISSED: admin_dismiss_report
  RESOLVED --> [*]
  DISMISSED --> [*]
```

#### Demo_Sandbox

```mermaid
stateDiagram-v2
  [*] --> Active: demo_start (cap 200, one per identity)
  Active --> Active: fast-forward (clock forward only) / simulated action / reset (restore template)
  Active --> Expired: now() ≥ created_at + 24 h (all access denied)
  Expired --> Deleted: Due_Worker purge (cascade on sandbox_id)
  Deleted --> [*]
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies to this feature because most critical rules are pure decision functions (vote resolution, date arithmetic, contract serialization, effective status, permission decisions, address classification, citation validation) or deterministic database functions that can be exercised with generated fixtures. UI rendering, infrastructure, and configuration criteria are covered by example, smoke, and integration tests instead (see Testing Strategy). Each property below is implemented by exactly one property-based test with at least 100 generated cases. Where a property names an SQL function, the test runs the TypeScript reference model and the SQL function on the same generated inputs and asserts equal results. The SQL half needs a database and is DEFERRED (Req 23.50; no local or CI database, no run against a hosted project) until the owner approves an isolated test strategy; the TypeScript reference-model half runs as a pure property test.

### Property 1: Unanimous early-opening resolution

*For any* frozen roster of 2 to 20 Accepted_Members, any assignment of ACCEPT, REJECT, or no vote to each member (including the requester, who has no implicit vote), any sequence order of those votes, and any expiry time, the Early_Open_Request resolves to APPROVED if and only if every roster member cast ACCEPT before expiry; it resolves to REJECTED if and only if a REJECT vote was recorded before any APPROVED transition; otherwise it is PENDING before expiry and EXPIRED at or after expiry. A second vote by the same member never changes the outcome.

**Validates: Requirements 7.11, 7.13, 7.14, 7.16, 7.17, 7.24, 23.17**

### Property 2: Opening date arithmetic

*For any* `sealed_at` instant between 1970 and 2400 (with generators biased towards the 28th–31st day of a month, 29 February, and month and year boundaries) and any supported horizon, `app.add_horizon(sealed_at, h)` is later than `sealed_at`, equals `sealed_at + 720 hours` for 30 days, and for 6 months, 1 year, 3 years, and 5 years equals the independent TypeScript model: same UTC time of day, target month = source month + N months, day = min(source day, last day of target month) under Gregorian leap-year rules.

**Validates: Requirements 3.7, 3.10, 5.9, 25.9, 25.10, 25.11, 25.12, 23.18, 23.32**

### Property 3: Contract serialization round trip

*For any* valid Contract_Version object, `parseContract(serializeContract(c))` returns an object equal to `c`; serializing the parsed result yields bytes identical to the first serialization; serializing the same object twice yields identical bytes; and the TypeScript serializer output is byte-identical to `app.contract_canonical_text` for the same field values.

**Validates: Requirements 25.1, 25.2, 25.5, 23.19**

### Property 4: Contract parser rejects invalid input precisely

*For any* valid serialized Contract_Version and any single corruption (removing a field, replacing a value with one outside the platform options, replacing a timestamp with a non-UTC or malformed value, or breaking JSON syntax), `parseContract` returns an error, never a partial object, and the error names the corrupted field (or `"<root>"` for malformed JSON) when that field is the first invalid field in canonical key order.

**Validates: Requirements 25.3**

### Property 5: Contract printer completeness

*For any* valid Contract_Version and print context (sealed or not, any time zone), the printed contract text states the filling period, the Sealing_Deadline, the opening horizon, the opening date rule, the exact Opening_Timestamp when sealed, the visibility, every allowed contribution type, the linked Event or its absence, the unanimous early-opening rule, the member rights, immutability after sealing, the publication consent rule, the AI_Processing_Consent rule, and the minimum of 2 Accepted_Members.

**Validates: Requirements 5.6, 5.7, 25.4, 28.10**

### Property 6: Time-derived states are correct and monotonic

*For any* generated capsule (personal or group, any member count, any in-force horizon, any deadline), invitation, and Early_Open_Request, and any increasing sequence of clock values, the derived states equal the reference model: a FILLING capsule at or after its deadline is SEALED with `sealed_at = sealing_deadline` and `opens_at = add_horizon(deadline, in-force horizon)` (or CANCELLED for a group with fewer than 2 members); a SEALED capsule at or after `opens_at` is OPENED; an INVITED invitation expires at `min(created_at + 14 days, sealing_deadline)`; a PENDING request expires at its expiry. Derived values never move backwards as the clock advances, and they are identical whether or not the Due_Worker has persisted them.

**Validates: Requirements 3.6, 3.13, 5.11, 5.19, 6.1, 6.8, 6.10, 7.18, 7.23, 21.5, 21.13**

### Property 7: Concurrent votes serialize to one outcome

*For any* roster and any set of votes submitted concurrently on separate connections (including duplicate votes by one member, a REJECT racing a final ACCEPT, and votes after expiry), the request reaches at most one terminal status, `opens_at` is written at most once and only when the status is APPROVED, each member has at most one stored vote, and the final state equals the result of applying the committed votes in some sequential order.

**Validates: Requirements 7.25, 7.26, 7.27, 7.28, 23.28**

### Property 8: Read permission decision and the sealed barrier

*For any* actor role (owner, Group_Creator, Accepted_Member with or without Contributions, Contribution author, Invitee, Non_Member, Anonymous_Visitor, anonymous demo session, Admin with or without a report on the target), any Effective_Status, any visibility, and any consent values, `app.can_read_payload` equals the reference decision model; in particular it is false for every actor whenever the Effective_Status is SEALED.

**Validates: Requirements 3.20, 13.17, 14.11, 19.14, 27.17, 27.18, 27.19, 27.20, 27.21, 27.22**

### Property 9: Writes are rejected once a capsule is sealed or past its deadline

*For any* capsule whose Effective_Status is SEALED or OPENED, or that is FILLING at or after its deadline, and any ordinary write operation (add, edit, or delete Contribution; invite; accept invitation; accept Contract_Version; propose Contract_Version; register media), the operation fails and every stored row of that capsule is unchanged.

**Validates: Requirements 3.11, 4.3, 4.5, 5.20, 6.15**

### Property 10: Public_Output contains only consented, opened, public content

*For any* generated set of capsules and contributions with random kind, visibility, Effective_Status, consent values, content-check status, moderation state, and demo scope, the set returned by every Public_Output query (Explore, Event_Room linked content, public Profile, Annual_Record) equals the set selected by the reference predicate: visibility Public on opening, Effective_Status OPENED, public release check done, Public_Consent present, content check passed, visible, and demo scope `none` or `showcase` (showcase only with the demo label).

**Validates: Requirements 8.16, 14.4, 14.6, 14.7, 14.16, 20.32, 22.4, 22.5, 22.6, 27.23**

### Property 11: Event phase and record-kind rules

*For any* Event (`prediction_cutoff_at ≤ starts_at < ends_at`) and any clock value, exactly one phase is current per the Before/During/After boundaries, "Predictions frozen" holds exactly when the phase is Before and the clock is at or after the cutoff, and an Event_Record request of kind K is accepted if and only if K equals the kind allowed at that clock; edits and deletes of a Prediction succeed only before the cutoff.

**Validates: Requirements 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.9, 9.11, 9.12, 9.13, 9.14, 10.6**

### Property 12: Consent setters follow the ownership and editability rules

*For any* sequence of `set_publish_publicly` and `set_ai_processing_consent` calls by random actors at random points in a capsule's lifecycle, a call succeeds only when made by the Contribution author; `true` is accepted only while the Contribution is editable; `publish_publicly = false` is also accepted after sealing for a Group_Capsule; and changing one consent value never changes the other.

**Validates: Requirements 14.8, 14.9, 14.17, 28.2, 28.3, 28.4, 28.8**

### Property 13: AI eligibility (consent and provider flag)

*For any* target (Personal_Capsule Contribution, Group_Capsule Contribution, private Reflection, public Event_Record, Event_Room Source_Card, showcase, template, or sandbox row), any `ai_processing_consent` value, any capsule Effective_Status, any provider flag `allowsPrivateContent`, and any `AI_ENABLED` value, the worker sends the target to the recording provider double if and only if `AI_ENABLED` is true and the row is not showcase, template, or sandbox and either the target is public Event_Room material or (`allowsPrivateContent` is true and `ai_processing_consent` is true and the capsule is not SEALED). Every capsule target that is not sent ends with AI status `not_requested`, and no part of a non-consented Contribution appears in any request, including capsule-level synthesis input. With `allowsPrivateContent = false` no capsule content is ever sent, whatever the consent.

**Validates: Requirements 12.3, 12.25, 12.28, 20.30, 27.18, 28.5, 28.6, 28.9, 28.11, 28.12, 23.26, 23.45**

### Property 14: Citations are a subset of the Retrieved_Source_Set

*For any* Retrieved_Source_Set and any provider output containing random valid and invalid citation IDs, after `validateCitations` every stored citation refers to a source in the set and carries that source's title, URL, publisher, publication date, and retrieval timestamp; every summary paragraph or claim has at least one valid citation or is marked unsourced; and a section with no valid citations stores no generated text and is marked as missing evidence.

**Validates: Requirements 12.9, 12.10, 12.11, 12.12, 12.14, 13.9, 23.27**

### Property 15: Evidence label derivation

*For any* multiset of source stances (supports, contradicts, addresses without resolving) on a factual claim, `deriveEvidenceLabel` returns DISPUTED_OR_CONTESTED when both supports and contradicts are present, CONTRADICTED_BY_AVAILABLE_SOURCES when only contradicts (and possibly non-resolving) stances are present, SUPPORTED_BY_AVAILABLE_SOURCES when only supports (and possibly non-resolving) stances are present, INSUFFICIENT_EVIDENCE when only non-resolving stances are present, and UNVERIFIED when the multiset is empty.

**Validates: Requirements 12.5, 12.6, 12.13**

### Property 16: AI job lifecycle

*For any* sequence of enqueue requests (with repeats) and attempt outcomes (success, failure categories) with generated attempt times, there is at most one job per (target, job type, prompt version); a target with a ready snapshot causes no provider call; attempts are at least 60 seconds apart; at most 4 attempts occur (1 initial plus 3 retries); and the job and its snapshot are `failed` if and only if all 4 attempts failed.

**Validates: Requirements 12.20, 12.22, 21.8**

### Property 17: SSRF address classifier

*For any* IPv4 address, IPv6 address, IPv4-mapped (`::ffff:0:0/96`), IPv4-compatible (`::/96`), or NAT64 (`64:ff9b::/96`) form, `classifyIp` returns `prohibited` exactly when the address (or its embedded IPv4 address) lies in a Prohibited_Address range of Requirement 11.12 or the documented extra hardening ranges, and `allowed` otherwise; any unparseable input is `prohibited`.

**Validates: Requirements 11.12, 23.25**

### Property 18: Source URL policy

*For any* string, `validateSourceUrl` rejects it exactly when it is empty, longer than 2,048 characters, not an absolute URL, not http or https, or contains user credentials; and for accepted URLs the fetch policy refuses any explicit port other than 80 for http and 443 for https and any `localhost` hostname.

**Validates: Requirements 11.5, 11.10**

### Property 19: Pinned fetch orchestration

*For any* generated scenario of DNS answers (allowed and prohibited addresses), redirect chains of length 0 to 6 with random targets, response content types, and body sizes, using mocked DNS and socket layers, the fetcher opens a connection only to an address it validated, never connects when any resolved address is prohibited, follows at most 3 redirects each re-validated, sends no Cookie or Authorization header, and returns either stored metadata or the same generic `metadata_unavailable` response containing no addresses, hostnames, ports, or error details.

**Validates: Requirements 11.11, 11.13, 11.15, 11.16, 11.18, 11.19, 11.21, 11.22, 23.25**

### Property 20: Metadata extraction round trip

*For any* generated HTML head containing a title, Open Graph fields, and publication date (with random entity encoding, attribute order, quoting style, and surrounding markup, including `<script>` blocks), `extractMetadata` returns the inserted values, and its output never depends on script content.

**Validates: Requirements 11.20**

### Property 21: Notification recipients and idempotency

*For any* notifiable activity, any actor, any recipient candidate set (roster, followers, creator), any existing unread notifications, and any number of repeated deliveries (retries or repeated Due_Worker runs), the stored notifications equal the reference model: one per (activity, recipient); the actor excluded except as the requester of an Early_Open_Request; no new group-Contributions or Event-activity notification for a recipient who already has an unread one for the same capsule or Event; Event-activity notifications only for Users who follow the Event at the time of the activity, never the author.

**Validates: Requirements 7.7, 16.3, 16.4, 16.17, 21.9, 26.12, 26.13, 26.14, 26.16, 23.22**

### Property 22: Notification payloads carry identifiers only

*For any* notification type and any source records (including long contribution text, media, and AI content), the payload built by `app.notification_payload` contains only the keys allowed for that type, and none of its values contain Contribution payload text, media paths, or AI-generated content.

**Validates: Requirements 16.5, 27.26**

### Property 23: Unread badge formatting

*For any* non-negative integer count, `formatUnreadBadge` returns no badge for 0, the exact decimal number for 1 to 99, and "99+" for 100 or more.

**Validates: Requirements 16.12**

### Property 24: Follow and unfollow are idempotent

*For any* sequence of follow and unfollow calls by one User on one Event, every call succeeds, the number of Event_Follow rows is never greater than 1, and it equals 1 exactly when the last call was follow.

**Validates: Requirements 26.4, 26.5, 23.22**

### Property 25: Demo isolation

*For any* sequence of demo operations (sandbox creation, fast-forward, reset, simulated accept, simulated vote, contribution in a sandbox, expiry, and deletion) across two or more sandboxes, every non-DEMO capsule and Event row (timestamps, status, `opens_at`) is unchanged, every row of every other sandbox is unchanged, the Showcase_Demo is unchanged, and the clock used for any non-DEMO row is Server_Time.

**Validates: Requirements 20.11, 20.20, 20.21, 23.14, 23.37, 23.38, 23.40**

### Property 26: Fast-forward bounds

*For any* sandbox state and target time, `demo_fast_forward` succeeds if and only if the target is later than the current Demo_Clock and not later than the sandbox's fast-forward limit; on failure the Demo_Clock is unchanged.

**Validates: Requirements 20.12, 20.13**

### Property 27: Due_Worker runs are idempotent

*For any* generated dataset of due capsules, invitations, requests, and sandboxes, running the Due_Worker k times (k from 1 to 4) produces the same persisted states, the same `sealed_at` values (equal to the deadlines), and the same notifications as running it once, and the persisted states equal the Effective_Status of each row.

**Validates: Requirements 3.6, 3.14, 21.6, 21.9**

### Property 28: Keyset pagination is complete and duplicate-free

*For any* ordered list of items (with ties on the timestamp) and any page size limit of 20, following cursors from the first page until the final page returns every item exactly once in order, each page has at most 20 items, and the final page reports that no further items exist.

**Validates: Requirements 8.17, 9.21, 15.6, 16.8, 17.8**

### Property 29: Timeline grouping and filtering

*For any* set of timeline items, current instant, time zone, and filter (All, Mine, Groups, Events), the filtered items are exactly those matching the filter definition, and `groupTimeline` partitions them into Past, Now, and Future with no overlap and no omission according to the local calendar-day boundaries.

**Validates: Requirements 17.1, 17.4**

### Property 30: Timeline branches only for meaningful continuations

*For any* timeline node with any number of Reflections and Event continuations from any contributors, `branchEntries` returns null when there are fewer than 2 distinct contributor items and otherwise one entry per item.

**Validates: Requirements 17.7**

### Property 31: Timeline alt text

*For any* timeline image with or without a user-supplied description, the alt text is non-empty and equals the description when present, otherwise a text containing the item type and its date.

**Validates: Requirements 17.11**

### Property 32: Input validators agree with their reference predicates

*For any* generated input (email, password, handle, display name, bio, theme preference, group capsule terms, Event slug and times, commentary, report comment, Reflection text, text Contribution, Annual_Record route year), the shared validator and the server-side check both accept exactly the inputs that satisfy the stated bounds and formats, and for multi-field forms the reported error set equals the set of invalid fields.

**Validates: Requirements 2.2, 2.8, 2.9, 2.10, 2.11, 4.6, 5.5, 8.1, 8.10, 8.11, 11.6, 13.12, 19.3, 22.11**

### Property 33: Event hierarchy guard

*For any* generated sequence of parent assignments over a set of Events, an assignment is accepted if and only if the resulting graph has no cycle (including self-parent) and no chain deeper than 3 levels; rejected assignments leave the stored relationships unchanged.

**Validates: Requirements 8.4, 8.5**

### Property 34: Early-opening date validation

*For any* current time, current Opening_Timestamp, and proposed date, `create_early_open_request` accepts the request if and only if the current time is earlier than the proposed date and the proposed date is earlier than the Opening_Timestamp, and an accepted request's expiry equals the earlier of creation plus 168 hours and the proposed date.

**Validates: Requirements 7.3, 7.4, 7.6**

### Property 35: In-force Contract_Version model

*For any* sequence of proposals, acceptances by random members, new member acceptances, and clock advances up to and beyond the Sealing_Deadline, at most one proposal is pending at a time, the in-force version is the latest version accepted by every Accepted_Member before the deadline, and the version in force at sealing determines the opening horizon.

**Validates: Requirements 5.13, 5.14, 5.17, 5.18**

### Property 36: Content checks

*For any* generated text (with random embedded URLs of various schemes, lengths around each limit, and words from the blocklist with random casing), `app.content_check` fails exactly when the text contains a URL with a scheme other than http or https, exceeds the applicable length limit, or contains a blocklisted term, and reports which check failed.

**Validates: Requirements 19.11, 19.16**

### Property 37: Image rescale bounds

*For any* image dimensions from 1 × 1 to 20,000 × 20,000, `computeTargetSize` returns dimensions whose longest side is at most 2,048 px, never upscales, and preserves the aspect ratio within one pixel of rounding.

**Validates: Requirements 4.8**

### Property 38: Countdown decomposition

*For any* current instant earlier than an Opening_Timestamp, the countdown returns days, hours, and minutes with hours below 24 and minutes below 60, and `days × 1440 + hours × 60 + minutes` equals the whole number of minutes remaining.

**Validates: Requirements 3.12**

### Property 39: Local time formatting

*For any* UTC instant and any IANA time zone (or an unknown time zone), `formatLocal` includes a time zone abbreviation or UTC offset, falls back to UTC with a "UTC" label when the zone is unknown, and the displayed local time plus its offset equals the original UTC instant, so viewers in different zones see the same instant.

**Validates: Requirements 9.3, 25.6, 25.8, 25.14**

### Property 40: Different perspectives are limited to readable sources

*For any* presentation perspective list and any viewer readability set, the perspectives returned to that viewer reference only Contributions or Event_Records the viewer can read, or cited sources in the Retrieved_Source_Set.

**Validates: Requirements 13.19**

### Property 41: Worker and keepalive secret check

*For any* configured secret and any received header value (missing, empty, different length, or one character different), the endpoint authorizes the request if and only if the header equals the configured secret, and an unauthorized request performs no database call.

**Validates: Requirements 21.3**

### Property 42: Configuration gate

*For any* subset of the three required public environment variables that is missing or empty, `validateEnv` reports exactly that subset, and the application renders only the configuration error page (and the proxy skips session refresh) without creating a Supabase client.

**Validates: Requirements 1.11**

### Property 43: Admin report-review function authorization

*For any* actor (Admin, non-Admin full User, anonymous demo session, Anonymous_Visitor), any report (status OPEN, RESOLVED, or DISMISSED; target equal to, different from, or not a Contribution), any capsule Effective_Status, and any reason string, `admin_inspect_reported_contribution` returns content if and only if the actor is an Admin, the report is OPEN, the report's target is the requested Contribution, and the trimmed reason has 1 to 500 characters; a successful call returns exactly that one Contribution and no other Contribution or capsule row, writes exactly one `audit_log` entry recording the Admin, Contribution, report, reason, and Server_Time, and changes no content, membership, `opens_at`, Early_Open_Request, or vote row; every failed call returns no content and writes no content change.

**Validates: Requirements 3.20, 19.10, 19.14, 27.18, 27.36, 27.37, 27.43, 27.44, 27.45, 23.44**

### Property 44: Daily AI limits hold under concurrency

*For any* global limit G and per-user limit U (each from 0 to 50) and any number of concurrent reservation attempts by any set of users, the number of successful `private.ai_reserve` calls never exceeds G in total or U for any user on one UTC day, the stored counters equal the number of successes, a failed reservation leaves both counters unchanged, and the counters reset for a new UTC day.

**Validates: Requirements 12.26, 12.27**

### Property 45: Image finalization decision

*For any* staged object described by its name, uploader, capsule and Effective_Status, membership, declared MIME type, true content type (from its bytes), size, and dimensions, finalization succeeds if and only if the name is `staging/{capsule_id}/{uploader}/{uuid}` for the same capsule and the verified uploader, the uploader is the owner or an Accepted_Member, the Effective_Status is FILLING, the content type sniffed from the bytes is JPEG, PNG, or WebP and equals the declared type, the size is at most 3,145,728 bytes, the longest side is at most 2,048 px, the pixel count is at most 4,194,304, the header dimensions equal the decoded dimensions, the file is not malformed or truncated (JPEG has a valid EOI), the EXIF orientation is absent or 1, and `MEDIA_UPLOADS_ENABLED` is true; on success the output is the structurally sanitized original (no server re-encode) containing no EXIF, XMP, IPTC, ICC, comment, or ancillary metadata and its checksum equals the SHA-256 of the output; on any failure no media record exists and the staged object is deleted.

**Validates: Requirements 4.20, 4.21, 4.22, 4.23, 23.48**

### Property 46: Staging expiry and anonymous account cleanup selection

*For any* set of staged objects with random upload ages, the staging cleanup selects exactly those older than 24 hours; and *for any* set of Auth users (anonymous or not) with sandboxes (active, expired, or deleted) and optional data outside a sandbox, the anonymous-account cleanup selects exactly the users with `is_anonymous = true` whose sandbox is expired or deleted and who hold no row outside a sandbox, and running the cleanup twice deletes nothing further.

**Validates: Requirements 4.24, 20.26, 20.34, 21.6, 23.47, 23.48**

### Property 47: Database target guard: no hosted target is ever accepted as a test target and the typed project id must equal the declared project for hosted read checks and preflight

*For any* database connection string and *for any* typed project reference, `db-target-guard` in `test-target` mode accepts no hosted target (hosted hosts, pooler hosts, look-alike hostnames such as `localhost.example.com`, and URL forms with credentials or encoded hosts are all refused; with no target it refuses and reports DEFERRED), and in `hosted-read` and `preflight` modes accepts only the project whose typed `--project-id` equals the ref declared in `supabase/hosted-project.json`. The `--project-id` is required. The guard compares only that typed value and the optional cross-checks (`supabase/.temp/project-ref` when the file exists, and `NEXT_PUBLIC_SUPABASE_URL` or `--target` when supplied; absent cross-checks are skipped with a printed note); it does not query MCP. Every other typed value is refused before any further step.

The guard is a local preflight and validation tool, not an authorization system: hosted writes are not gated by the guard, and exit code 0 never means a migration is approved. A hosted write needs the owner's explicit approval of that particular migration in the conversation, immediately before execution (`supabase/migrations/README.md`). The guard is pure and needs no database, so this property is a permitted pure test. The `test-target` loopback allowance is retained for a future owner-approved strategy; no database test environment exists now.

**Validates: Requirements 23.50, 24.12, 24.13**

## Error Handling

### Error transport

- **RPC errors**: `app.fail(code, detail)` raises SQLSTATE `P0001` with `message = 'TT_<CODE>'` and `detail` as JSON. supabase-js surfaces `{ code: 'P0001', message, details }`. `toAppError()` reads `message`; unknown messages map to `TT_UNKNOWN`.
- **Constraint and trigger errors** that escape an RPC (defense in depth) map by SQLSTATE: `23505` unique violation → `TT_CONFLICT`, `23514` check violation → `TT_VALIDATION`, `42501` insufficient privilege or RLS → `TT_FORBIDDEN`.
- **Edge Function errors**: JSON `{ error: '<code>' }` with HTTP 400/401/403/409/429/500. `fetch-source-metadata` always returns `200 { status, manualEntry }` for metadata outcomes so failures carry no network detail (Req 11.22).
- **Auth errors**: supabase-js `AuthError.code` (`email_not_confirmed`, `invalid_credentials`, `over_request_rate_limit`, `over_email_send_rate_limit`, `weak_password`, `user_already_exists`) and network failures.
- **Network failures**: `TypeError: Failed to fetch` / timeouts → `TT_SERVICE_UNAVAILABLE`.

### Error code catalogue and client messages

Messages live in `src/lib/errors.ts` (English for the MVP). Every form keeps its entered values on error (Req 2.2, 2.14, 11.5, 11.6, 13.12, 19.3, 19.16); passwords are never re-filled.

| Code | Raised by | Client message (summary) | Req |
|---|---|---|---|
| `TT_CONFIG_MISSING` | env gate | Configuration error naming each missing variable | 1.11 |
| `TT_VALIDATION` | many | Field-level messages with the accepted bounds | 2.2, 2.11, 5.5, 11.6, 13.12, 19.3 |
| `AUTH_SIGNUP_SENT` (not an error) | sign-up for new or existing email | "Check your email to confirm your account" (identical in both cases) | 2.3 |
| `AUTH_EMAIL_NOT_CONFIRMED` | `email_not_confirmed` | Verification required, with Resend action | 2.5 |
| `AUTH_INVALID_CREDENTIALS` | `invalid_credentials` | "Email or password is incorrect" (identical for unknown email) | 2.6 |
| `AUTH_RATE_LIMITED` | 429 / rate-limit codes | "Too many attempts. Try again later." | 2.7 |
| `AUTH_CAPTCHA_FAILED` | Auth `captcha_failed` on sign-up, password sign-in, anonymous sign-in, or resend/reset | "The CAPTCHA check failed. Try again." (widget reset) | 2.22 |
| `TT_MEDIA_DIMENSIONS` / `TT_MEDIA_UNAVAILABLE` | `finalize-media` | Longest side must be at most 2048 px / image processing is unavailable | 4.21, 4.23 |
| `TT_REPORT_NOT_OPEN` / `TT_REPORT_TARGET_MISMATCH` / `TT_USE_INSPECT_RPC` | Admin report review | Report is closed / target mismatch / use the inspection function | 27.43, 27.44 |
| `AI_UNAVAILABLE_PRIVATE` (status text, not an error) | eligibility gate | "AI context not available for private content" | 13.18, 28.5 |
| `TT_SERVICE_UNAVAILABLE` | network | "The service is unavailable. Try again." | 2.14 |
| `TT_HANDLE_TAKEN` / `TT_HANDLE_FORMAT` | `update_profile` detail | Handle unavailable / format rules | 2.9 |
| `TT_SIGN_IN_REQUIRED` | anonymous write attempts | Prompt to sign in | 26.6, 27.14 |
| `TT_CAPSULE_SEALED` | write guards | "This capsule is sealed" | 3.11 |
| `TT_CAPSULE_SEALED_DATES` | horizon change after seal | "Opening dates cannot be changed after sealing" | 3.9 |
| `TT_CANNOT_CANCEL` | `cancel_capsule` | "This capsule can no longer be cancelled" | 3.16 |
| `TT_CONFIRMATION_REQUIRED` / `TT_CONFIRMATION_STALE` | visibility, seal | Re-display confirmation with fresh dates | 3.8, 14.3 |
| `TT_GROUP_MANUAL_SEAL` | seal on group | "A group capsule seals only at its sealing deadline" | 5.12 |
| `TT_DEADLINE_IMMUTABLE` | proposal | "The sealing deadline cannot be changed after Contract_Version 1 is confirmed" | 5.16 |
| `TT_PROPOSAL_PENDING` / `TT_VERSION_NOT_PENDING` | proposals | A proposal is already awaiting acceptance | 5.17 |
| `TT_NOT_CREATOR` / `TT_NOT_MEMBER` / `TT_NOT_AUTHOR` / `TT_NOT_ELIGIBLE` | role checks | Role-specific messages | 6.3, 7.2, 7.10, 4.19 |
| `TT_ALREADY_INVITED` | `invite_member` | "This person is already invited or a member" | 6.2 |
| `TT_VERSION_STALE` | `accept_invitation` | "The terms changed. Review the current contract." | 6.7 |
| `TT_INVITATION_EXPIRED` / `TT_INVITATION_CLOSED` | invitation RPCs | Reason-specific message | 6.8 |
| `TT_TYPE_NOT_ALLOWED` | contributions | "This capsule does not accept this type" | 4.2, 10.9 |
| `TT_MEDIA_TOO_LARGE` / `TT_MEDIA_TYPE` / `TT_MEDIA_LIMIT` | media | 3 MB limit / allowed types list / 5-photo limit | 4.7, 4.9, 4.10 |
| `TT_CONSENT_LOCKED` | consent setters | Consent can no longer be changed | 14.17, 28.4 |
| `TT_DATE_NOT_FUTURE` / `TT_DATE_NOT_EARLIER` | EOR create | Date must be in the future / earlier than current opening | 7.3, 7.4 |
| `TT_REQUEST_PENDING` | EOR create | A request is already pending | 7.5 |
| `TT_REQUEST_CLOSED` / `TT_DUPLICATE_VOTE` / `TT_WRONG_CAPSULE` | votes | Closed / already voted | 7.11, 7.12, 7.27 |
| `TT_PREDICTION_CUTOFF` / `TT_PREDICTION_FROZEN` | Event_Records | Cutoff passed / prediction frozen | 9.6, 9.7 |
| `TT_EVENT_WINDOW` | live experiences | Event window closed or not yet open | 9.11 |
| `TT_REFLECTION_NOT_OPEN` | event reflections | Reflections open after the Event ends | 9.13 |
| `TT_PHASE_DISALLOWS` | save to record | The Event_Room phase does not allow this record | 10.6 |
| `TT_NOTICE_REQUIRED` | first Event_Room submission | Show public-entry notice | 27.15 |
| `TT_CONTENT_CHECK` (detail: `scheme` \| `length` \| `blocklist`) | content checks | Names the failed check | 19.16 |
| `TT_ALREADY_REPORTED` | reports | "You already reported this" | 19.4 |
| `TT_NOT_OPENED` | reflections | Capsule not opened | 13.11 |
| `TT_FORBIDDEN` | admin and access checks | Access denied without content | 13.17, 19.6 |
| `TT_NOT_FOUND` | reads | Item unavailable | 16.10 |
| `TT_DEMO_READ_ONLY` | showcase/template writes | Showcase is read-only | 20.4 |
| `TT_DEMO_NOT_OWNER` | demo RPCs | Available only in your own sandbox | 20.14 |
| `TT_DEMO_TARGET_INVALID` | fast-forward | Target time invalid | 20.13 |
| `TT_DEMO_CAPACITY` | `demo_start` | Demo at capacity; link to Showcase | 20.23 |
| `TT_DEMO_UPLOADS_DISABLED` | uploads in sandbox | Uploads are unavailable in the demo | 20.29 |
| `TT_DEMO_NOT_PERSONA` | simulated actions | Target is not a demo persona | 20.18 |
| `TT_DEMO_EXPIRED` | expired sandbox | Sandbox expired; start a new one | 20.25 |

### Provider and network failures

| Failure | Handling | Req |
|---|---|---|
| Supabase unreachable on a form | Error banner, values kept, Retry | 2.14 |
| Archive_Pulse section fails | Section error with Retry, others still shown, no stale data shown as current | 15.9 |
| Timeline page fails | Error with Retry, keep loaded items | 17.12 |
| Realtime disconnect | Refresh on view open and app focus | 16.14 |
| `mark_notification_read` fails | Keep unread, show error | 16.11 |
| Metadata fetch fails | `metadata_unavailable`, manual entry, generic message | 11.3, 11.22 |
| AI provider not configured | Snapshot `unavailable`, record saved, original intact | 12.16, 13.7 |
| AI provider error | Retry policy; `failed` after 3 retries; error summary stored | 12.20, 13.6 |
| AI output invalid | Treated as a failed attempt (`bad_output`) | 12.20 |
| Due_Worker item failure | Error recorded, continue, failed count in response | 21.7 |
| Due_Worker or keepalive wrong secret | 401, no state change | 21.3 |
| Font load failure | Fallback families | 18.8 |
| Missing env | Root layout renders only the `ConfigError` page naming each missing variable; proxy skips Supabase; no requests | 1.11 |

## Testing Strategy

### Layers and tools

| Layer | Tool | Scope | Runs in CI |
|---|---|---|---|
| Domain unit + property tests | Vitest 5.1.0 project `domain` (`environment: 'node'`) + fast-check 4.10.2 (`numRuns ≥ 100`); property files named `*.property.test.ts` | `src/domain/**`, `src/config/env.ts`, `src/features/auth/routeAccess.ts`, `src/theme/contrast` | Yes |
| UI component tests | Vitest project `ui` (`environment: 'jsdom'`, jsdom 31.0.1) + `@testing-library/react` 16.3.3 + `@testing-library/dom` 10.4.2 | Client and synchronous server components: tagline, labels, status text, AI labels, form error retention, nav order, `aria-current`, theme scope | Yes |
| Database tests | pgTAP (test tool kept as the intended format only; **no execution environment exists**) | Constraints, triggers, RLS matrix, RPC rules, Effective_Status, privileges, function registry | **DEFERRED**; no local Supabase, PostgreSQL or Docker (owner machine, workflow or CI), never against the hosted project; reported DEFERRED, not passed (Req 23.50) |
| Database property and concurrency tests | Vitest project `integration` (Node) + `pg` + fast-check (intended format only; **no execution environment exists**) | Properties that compare TS models with SQL functions; parallel vote, sandbox, and AI-limit tests | **DEFERRED** (same rule) |
| Edge Function tests | `deno test` with mocked DNS, socket, and provider modules | SSRF pipeline, classifier, HTTP/1.1 client, metadata extraction, AI validation, secret checks | Yes |
| Browser-level checks (viewport and route refresh) | **Tool TBD (OD13); no browser-automation tool is part of the plan.** Intended viewports 360×800, 390×844 and 1024×768 against a production server started by the owner with **placeholder environment values** (never a hosted Supabase project, no local database) | No horizontal overflow at 360/390, nav items and order below and at 1024 px, 44 px targets, direct navigation and reload of every route, signed-out redirect of protected routes to `/sign-in?next=<path>`, `/demo/session/[id]` denied to non-owners, Then-vs-Now stacking, key flows | **DEFERRED to the testing phase**; reported as "DEFERRED (not run)", never passed; owner approval required before installing any browser tooling |
| Static checks | ESLint 9.39.5 flat config (`eslint-config-next` 16.4.6, `typescript-eslint` 8.73.0, boundary rules for `src/domain/**` and `src/config/**`), `tsc --noEmit` (strict), check scripts (lockfiles, brand, tokens, token values, theme CSS, Next config), bundle secret scan over `.next/static/**` and the server output | Whole repo | Yes |

Why Vitest: one runner covers pure TypeScript and React DOM components with native ESM and TypeScript; Jest with `jest-expo` was tied to the postponed Expo stack, and `next/jest` would add a Babel/SWC transform layer for no benefit to the domain suite. Async Server Components are not unit-tested in jsdom; their logic lives in unit-testable modules and the rest is covered by the deferred browser-level checks (OD13) or manual checks.

Property test configuration: every property test sets `fc.assert(…, { numRuns: 100 })` or more (database-backed properties use 100 runs with small fixtures inside one transaction rolled back per run), and starts with the tag comment:

```ts
// Feature: thentide-mvp, Property 1: Unanimous early-opening resolution
```

Each correctness property is implemented by a single property-based test. Example tests cover specific scenarios, edge cases, and error codes; they are not duplicated where a property already generates the case.

### Database test environment

- **DEFERRED, no environment, no strategy selected** (Req 23.50 as rewritten 2026-11-18). The owner rejected local Supabase, local PostgreSQL, Docker and Docker Desktop on the owner machine, in the development workflow and in CI, and rejected the earlier Docker CI runner option. No automated database test runs against the development or production project. Database integration tests (policy, RLS, security, concurrency, sealed-content) stay DEFERRED until the owner approves an isolated test strategy, and they are reported as DEFERRED (not run), never passed. A hosted test project is not created or selected here; that needs owner approval. The test files described in this document are the intended specification of what to verify, not a CI job.
- **Local development (the owner machine; no local Supabase, PostgreSQL or Docker is used)** runs the unit, property, TypeScript, Deno, static, `next build`, checks, all only when the owner has authorised running them (formal testing is postponed; heavy checks need explicit owner permission), and the milestone report lists the browser-level checks as "DEFERRED (not run)" and the database suites as "**DEFERRED**" (not as passed).
- **Guard** (`scripts/db-target-guard.ts`, Property 47; a local preflight and validation tool, not an authorization system; pure, no network, no MCP, no CLI, writes no file; modes `migrations`, `hosted-read`, `preflight`, `test-target`, `sha256`): any database test entry point (created only after the owner approves an isolated test strategy; none exists now) runs `test-target` before opening a connection, and **exits non-zero** for every hosted target. The `test-target` loopback allowance is retained, but no database test environment exists. Before any hosted inspection or migration the typed project id is checked against the declared ref (`hosted-read`, `preflight`; `--project-id` is required; `supabase/.temp/project-ref` and the environment URL are optional extra cross-checks), and the `preflight` mode prints the migration identification (project name and ref, file, sha256, line count) with DESTRUCTIVE and REVIEW findings. The destructive scan is regex-based, not a SQL parser, and has known gaps (`ALTER COLUMN ... TYPE`, `REVOKE`, `CREATE OR REPLACE FUNCTION` over an existing function, `DROP FOREIGN TABLE`; `ON CONFLICT DO UPDATE SET` is a false positive). The guard gates no hosted write: a migration is applied only with the Supabase MCP `apply_migration` tool after the owner's explicit approval of that particular migration, given in the conversation immediately before execution (Req 24.12, 24.13; `supabase/migrations/README.md`). The CI workflow contains no database-test job and defines no hosted Supabase secret, so CI cannot reach a hosted target. After every approved migration the read-only MCP `get_advisors` checks (security and performance) are run and reviewed.
- Test identities (for the DEFERRED database tests, specification only): pgTAP tests use `set local role authenticated` and `set local request.jwt.claims = '{"sub": "...", "is_anonymous": false}'` to impersonate users (at least two authorized Users and one unauthorized User per table, Req 23.16), plus `anon`. A helper `tests.as(actor)` sets these.
- Time control in tests: SQL tests create rows with past or future deadlines relative to `now()` instead of mocking `now()`. For Effective_Status before Due_Worker persistence, tests insert rows directly as `postgres` with persisted status FILLING/SEALED and deadlines in the past.

### CI pipeline (`.github/workflows/ci.yml`)

1. `pnpm install --frozen-lockfile`
2. Check scripts: `check-lockfiles.ts`, `check-brand-literals.ts`, `check-tokens.ts`, `check-token-values.ts`, `pnpm check:theme-css`, and `check-next-config.ts` (no `output: "export"`, no SPA catch-all rewrite, no secret-looking `NEXT_PUBLIC_*` name; Req 1.12)
3. `pnpm lint` (ESLint flat config with `eslint-config-next` and `typescript-eslint`)
4. `pnpm typecheck` (`tsc --noEmit`)
5. `pnpm test:domain` and `pnpm test:ui` (Vitest)
6. `deno test supabase/functions/tests`
7. **No database job.** There is no `db-tests` job and no Docker or local-stack step in CI (Req 23.50). The database test layer is DEFERRED and the milestone report lists it as DEFERRED (not run). A future job can be added only after the owner approves an isolated test strategy.
8. `pnpm build` (`next build` with public placeholder `NEXT_PUBLIC_*` values) + bundle secret scan (`scripts/check-secrets-in-bundle.ts` over `.next/static/**` and the server output)
9. Browser-level viewport and route checks (Req 1.14, 18.12–18.16, 23.15, 23.49): **no CI step in the plan**; DEFERRED to the testing phase with the tool chosen under OD13 and owner permission

The milestone report lists each step as passed or failed; any failure marks the milestone not complete and names the failing checks (Req 23.20, 23.21).

### Requirement 23 test mapping

Every row whose layer contains pgTAP or Integration (and the database half of every Property row marked "TS model vs SQL") needs a database. Those tests are DEFERRED under Req 23.50: no environment exists, they are not run, and they are never reported as passed. The rows describe what must eventually be verified. Deno tests with mocks, Vitest domain and ui tests, static checks, and the TypeScript halves of properties are not database tests and remain permitted.

| Req 23 | Test | Layer |
|---|---|---|
| 23.1 | Invitee cannot read Group-private content or vote | pgTAP RLS + RPC |
| 23.2 | Zero-contribution member votes, vote stored | pgTAP |
| 23.3 | Non-roster, post-seal accept, and still-INVITED users rejected | pgTAP |
| 23.4 | Duplicate vote rejected, count stays 1 | pgTAP |
| 23.5 | 3 members, Accept, Accept, Reject → REJECTED, `opens_at` unchanged | pgTAP |
| 23.6 | All Accept → APPROVED, `opens_at` = proposed | pgTAP |
| 23.7 | Incomplete at expiry → EXPIRED, `opens_at` unchanged | pgTAP |
| 23.8 | Due-but-unpersisted SEALED readable by audience; future `opens_at` unreadable by everyone incl. author/owner | pgTAP |
| 23.9 | New personal capsule PRIVATE without input | pgTAP |
| 23.10 | Public output consent filtering; private personal absent | pgTAP (+ Property 10) |
| 23.11 | Prediction add at/after cutoff rejected; edit/delete after cutoff rejected; add before ok | pgTAP |
| 23.12 | Live_Experience at `starts_at`, `ends_at`, between; rejected outside; server timestamp | pgTAP |
| 23.13 | Snapshot separate; payload hash identical; citation fields non-empty | Integration (worker with RecordingProvider) |
| 23.14 | Fast-forward/reset rejected on non-DEMO, showcase, other sandbox; non-DEMO unchanged | pgTAP + Property 25 |
| 23.15 | Timeline no horizontal overflow at 360/390 | Browser-level check, tool TBD (OD13), **DEFERRED** to the testing phase; reported as "DEFERRED (not run)" |
| 23.16 | RLS tests with 2 authorized + 1 unauthorized user for capsules, contributions, invitations, notifications, Storage | pgTAP + integration (Storage via supabase-js) |
| 23.17 | Unanimity property | Property 1 (integration, TS model vs SQL) |
| 23.18 | Opening timestamp property | Property 2 |
| 23.19 | Contract round trip | Property 3 |
| 23.20, 23.21 | Milestone checks (check scripts, lint, typecheck, Vitest, `next build`, Deno; database and browser-flow checks are reported DEFERRED) | CI pipeline report |
| 23.22 | Event_Follow tests | pgTAP + Properties 21, 24 |
| 23.23 | Authorization matrix for every exposed table and Storage × 7 actors | pgTAP table-driven matrix generated from the RLS matrix in this document |
| 23.24 | Private snapshot absent from public views and payloads | pgTAP |
| 23.25 | Metadata-fetch SSRF cases (loopback, private v4, ULA, link-local, mapped, redirect to private, 4th redirect, >2 MB, non-HTML, >10 s, credentials) | Deno test + Properties 17, 19 |
| 23.26 | AI consent with recording adapter (extended by 23.45 to the provider flag) | Deno test + Property 13 |
| 23.27 | Unknown citation dropped or "unsourced" | Deno test + Property 14 |
| 23.28 | Concurrency (simultaneous final accepts, reject vs accept race, duplicate concurrent votes, post-expiry vote) | Integration with parallel `pg` connections + Property 7 |
| 23.29 | < 2 members at deadline → CANCELLED, contributions readable by authors | pgTAP |
| 23.30 | Every manual group seal rejected | pgTAP |
| 23.31 | Contribution after deadline rejected before persistence; persisted `sealed_at` = deadline | pgTAP |
| 23.32 | Date arithmetic property | Property 2 |
| 23.33 | Prediction kind after cutoff rejected; kind immutable | pgTAP |
| 23.34 | EOR creation after deadline before persistence | pgTAP |
| 23.35 | Effective CANCELLED rejects writes before Due_Worker | pgTAP |
| 23.36 | Showcase writes rejected for 5 actor types | pgTAP |
| 23.37 | Two sandboxes isolated | Integration + Property 25 |
| 23.38 | Fast-forward/reset change only own sandbox | Integration + Property 25 |
| 23.39 | Expired sandbox denied before Due_Worker; purge deletes only its rows | pgTAP + integration |
| 23.40 | Demo operations leave non-DEMO rows unchanged | Property 25 |
| 23.41 | Sandbox rows absent from public views | pgTAP |
| 23.42 | Second start returns existing; cap 200 incl. concurrent | Integration (parallel connections) |
| 23.43 | Anonymous session cannot write outside sandbox | pgTAP |
| 23.44 | Admin report-review exception: (1) Admin cannot `SELECT` any sealed or unreported Contribution through any table or view; (2) `has_table_privilege`/`pg_policies` show no Admin-specific read path on the payload, metadata, and media tables; (3) `admin_inspect_reported_contribution` succeeds with Admin role + OPEN report on that exact Contribution + reason of 1 to 500 characters, returns only that Contribution, and writes exactly one audit row (Admin, Contribution, report, reason, `created_at`); (4) rejected for reason of 0 or 501 characters, non-Admin, anonymous session, report on another Contribution, report RESOLVED, report DISMISSED, report with a non-Contribution target; (5) no writes: row hashes of Contribution, `opens_at`, roster, Early_Open_Requests, and votes unchanged; (6) owner, Group_Creator, authors, and members remain denied sealed payloads | pgTAP + Property 43 (integration) |
| 23.45 | Recording provider with `allowsPrivateContent = false`: no Personal/Group content or private Reflection reaches the provider even with consent true, snapshot `not_requested` with "AI context not available for private content"; public Event_Room material is sent; daily global and per-user limits enforced (content creation still succeeds, snapshot `unavailable`); `AI_ENABLED` false queues no job and every non-AI function works | Deno test (`ai-worker` with RecordingProvider and a stub database) + pgTAP for `private.ai_reserve` + Properties 13, 44 |
| 23.46 | Sign-up, password sign-in, anonymous sign-in, and resend without a valid CAPTCHA token create no account or session; the same calls with a valid token succeed; session refresh needs no token | Integration against an Auth service with Turnstile dummy secrets (always-fail secret for the negative cases, always-pass for the positive case), using the anon key only (service-role bypasses CAPTCHA); **DEFERRED**: no such environment exists, and it can only be satisfied by an owner-approved isolated strategy or hosted verification; outstanding gate (S2), see L6 |
| 23.47 | Due_Worker deletes an expired anonymous Auth user with its expired sandbox; keeps non-anonymous users and anonymous users holding data outside a sandbox; second run deletes nothing | Integration (Edge Function `due-worker`; **DEFERRED**, needs a database environment) + Property 46 |
| 23.48 | Staging policy and finalization: upload denied after the Sealing_Deadline or sealing and for non-members and in sandboxes; finalize rejects mismatched declared type, a file over 3 MB, a longest side over 2,048 px, over 4,194,304 pixels, header/decoded dimension mismatch, malformed or truncated files, a JPEG without EOI, and EXIF orientation other than 1, and deletes the staged object each time; metadata removed by structural sanitization without server re-encoding (EXIF fixture is absent from the output); `TT_MEDIA_UNAVAILABLE` while `MEDIA_UPLOADS_ENABLED` is false; staging objects older than 24 hours deleted by the Due_Worker through the Storage API, newer ones kept | pgTAP (policy helper) + Deno test (`finalize-media` pipeline with fixture images) + integration (Storage API; the pgTAP and integration parts are **DEFERRED**, the Deno part is permitted) + Properties 45, 46 |
| 23.49 | Browser refresh and direct navigation load every approved route; `/demo/session/[id]` denied to every actor but the owner | Browser-level check, tool TBD (OD13), **DEFERRED** to the testing phase, reported as "DEFERRED (not run)": all 11 approved routes with example ids, slug, and year; direct request and reload served by the Next.js server, no rewrite rules; protected routes redirect to `/sign-in?next=<path>` when signed out; the owner-only `/demo/session/[id]` check needs a real session and stays DEFERRED until the owner approves an isolated strategy (no local Supabase stack). Static support: `scripts/check-next-config.ts` and unit tests of `routeAccess.ts` |
| 23.50 | No automated database tests against the development or production project; no local Supabase, PostgreSQL, Docker or Docker Desktop anywhere; database integration tests DEFERRED, reported DEFERRED (not run), never passed, until the owner approves an isolated strategy | `scripts/db-target-guard.ts` (local preflight, `test-target` mode) + Property 47 (pure, no database); no `db-tests` job |

### Other example and smoke tests (selection)

- Tagline exact equality on landing and Home; brand literal script (Req 1.7, 1.8, 15.2).
- Token module equals the hex tables; contrast pairs; radius/shadow bounds (Req 18.2, 18.3, 18.5, 18.10).
- Bottom nav order and active indication; sidebar at 1024 px; 44 px target audit on all interactive roles (Req 18.12, 18.13, 18.16): class-level checks in the Vitest `ui` project now, browser-level measurement DEFERRED (OD13).
- Reduced motion: animations skip to end state with `prefers-reduced-motion: reduce` (Req 18.21).
- Then-vs-Now theme selection for each preference (Req 18.23, 18.24) and single-column stacking at 360–599 px (Req 13.14).
- Route access table covers every route file and the approved route list equals Requirement 1.13 exactly, including `/annual-record/[year]` and `/demo/session/[id]` (Req 1.13, 2.20).
- Gemini model check: with a stubbed `models.list` response, the configured id is used when present, the fallback is used and an audit entry written when absent, and the provider reports `unavailable` when neither exists (Req 12.25).
- Turnstile widget (client component, Vitest `ui` with a stubbed `turnstile` global): renders on sign-up, sign-in, anonymous start and resend, returns a token, resets after failure; shows "CAPTCHA is not configured" and keeps the form disabled without a site key (Req 2.21, 2.22).
- Proxy and route access: `routeAccess.ts` classifies every route file path (unit test); `proxy.ts` redirect target is `/sign-in?next=<path>` and `next` values that are absolute, protocol-relative (`//`), or backslash-prefixed fall back to `/home` (unit test of the pure helper).
- Function registry test: every `SECURITY DEFINER` function has `search_path=""`, no `PUBLIC` execute, and grants equal to the registry in the verification checklist (Req 27.5, 27.9).
- RLS enabled on every `public` table and no `INSERT/UPDATE/DELETE` grants to `anon`/`authenticated` (catalog query in pgTAP; Req 27.1, 27.2, 27.5).
- Keepalive performs no writes (pgTAP checks `pg_stat_xact_*` counters unchanged; Req 21.1).
- Seed assertions for showcase, template, Events, and Annual_Record contents (Req 8.6, 20.1, 20.6, 22.3).

## Requirement Traceability Matrix

Section references: **A** = Architecture; **C1** Design system; **C2** Client modules; **C3** Backend conventions; **C4** RPC catalogue; **C5** Edge Functions; **C6** SSRF; **C7** AI; **C8** Notifications; **C9** Demo isolation; **C10** Scheduled workflows; **DM** Data Models (schema, triggers, Effective_Status, RLS, Storage, lifecycles); **CP** Correctness Properties; **EH** Error Handling; **TS** Testing Strategy.

| Req | Key criteria | Satisfied by |
|---|---|---|
| 1 Foundation | 1.1–1.4 stack (Next.js App Router, React, strict TS, Tailwind), pnpm, exact pins | A (Next.js framework and version pins, repository structure), D4, `.npmrc save-exact`, `check-lockfiles.ts`, TS (static checks) |
| | 1.5–1.6 shared modules, module boundaries | A (layering rules, module boundaries), ESLint `no-restricted-imports`/`no-restricted-globals` for `src/domain/**` and `src/config/**` |
| | 1.7–1.8 brand module, exact tagline | A (brand configuration module, `generateMetadata` in rendering, SEO and hosting), `check-brand-literals.ts` |
| | 1.9 web build | A (rendering, SEO and hosting: `next build` + `next start`) |
| | 1.10–1.11 env example, config gate | A (startup configuration gate: `validateEnv`, `ConfigError` page, proxy skip), CP 42 |
| | 1.12 exact framework versions, server runtime without `output: "export"` | A (Next.js framework and version pins), `check-next-config.ts`, D4 |
| | 1.13 approved routes | A (App Router route map and route access table), TS (route list test) |
| | 1.14 refresh and direct navigation | A (rendering, SEO and hosting: routes served by the Next.js server, route smoke test), TS (23.49) |
| 2 Auth & profiles | 2.1–2.7, 2.18 sign-up/in, verification, uniform errors, rate limits | C4 (profiles and auth: Supabase Auth settings), EH (auth codes) |
| | 2.8–2.11 handles and profile edits | DM `profiles`, C4 `on_auth_user_created`, `update_profile`, CP 32 |
| | 2.12–2.14, 2.20 route protection, sign-out, outages | A (route map, `routeAccess.ts`), EH |
| | 2.15–2.16 `auth.uid()` only, no client authz inputs | C3 (identity helpers, RPC template), DM (RLS principles) |
| | 2.17 no personhood | Scope note (no component) |
| | 2.19 demo identity without email | D6, C9 (anonymous sign-in) |
| | 2.21–2.23 Turnstile CAPTCHA on sign-up, password sign-in, anonymous sign-in, and resend or reset (OD9 DECIDED); refresh exempt | C4 (CAPTCHA and anonymous account cleanup), C2 (`TurnstileWidget.tsx` client component), EH (`AUTH_CAPTCHA_FAILED`), TS (23.46), L6, OD9, OD10 |
| 3 Personal lifecycle | 3.1–3.5, 3.19 create, filling, manual seal, horizons | C4 capsule lifecycle RPCs |
| | 3.6–3.7, 3.10 auto seal, opening arithmetic, `opens_at > sealed_at` | DM Effective_Status (`app.capsule_state`, `app.add_horizon`), C10 Due_Worker, CP 2, CP 6 |
| | 3.8 confirmation with exact dates | C4 `preview_seal` + `p_expected_opens_at` |
| | 3.9, 3.11 immutability after seal | DM triggers (`guard_sealed_capsule`, `guard_capsule_lifecycle`), CP 9 |
| | 3.12, 3.13 countdown, read when effective OPENED | C1 timeline components, C2 countdown, DM RLS (`can_read_payload`), CP 8, CP 38 |
| | 3.20 sealed barrier for every actor, no Admin general access, single report-review exception | DM RLS (`can_read_payload` without an Admin clause), RLS matrix note, C4 `admin_inspect_reported_contribution`, CP 8, CP 43 |
| | 3.14 opening notifications | C10 step e, C8 |
| | 3.15–3.16 cancel | C4 `cancel_capsule` |
| | 3.17–3.18 UTC, index | DM (`timestamptz`, `capsules_opens_status`) |
| 4 Contributions & media | 4.1–4.6, 4.18–4.19 add/edit/delete, authorship, text limits | C4 contributions RPCs, DM `capsule_contributions` / `contribution_payloads` |
| | 4.7–4.10, 4.14, 4.16 photos, compression, size, MIME, metadata | C2 `ImagePicker.tsx` (file input, `createImageBitmap`, canvas re-encode), C5 `finalize-media` (5a), C4 `private.finalize_media_asset`, DM Storage + `media_assets`, CP 37, CP 45 |
| | 4.11–4.13 private buckets and signed URLs | DM Storage, C5 `media-url` |
| | 4.20 private staging, member and FILLING-only upload | C5 5a (staging INSERT policy `app.staging_upload_allowed`), DM Storage, CP 45 |
| | 4.8, 4.21–4.26 mandatory client re-encode, server-side finalization, content-sniffed MIME, 3 MB, 2048 px and 4,194,304 pixel cap, decode-to-validate, structural sanitization (no server re-encode), `MEDIA_UPLOADS_ENABLED` gate, move, delete on failure | C5 5a (finalization flow, decoding feasibility and fallback), C4 `private.finalize_media_asset`, CP 45, L16, OD11 |
| | 4.24 stale staging deletion | C10 Due_Worker step 5, C5 5a (Storage API deletion), CP 46 |
| | 4.15, 4.17 video links, source references | DM `contribution_payloads.video_url`, `source_cards` |
| 5 Group contract | 5.1–5.5 options, server deadline | C4 `create_group_capsule`, `confirm_group_contract`, CP 32 |
| | 5.6–5.7, 5.10 contract text | C2 contract printer, CP 5 |
| | 5.8–5.9, 5.11 creator membership, seal at deadline | C4, DM Effective_Status, CP 6 |
| | 5.12 no manual group seal | C4 `seal_personal_capsule` rejects groups |
| | 5.13–5.18 proposals, immutability, single pending | C4 proposals, DM `capsule_contract_versions` + `contract_acceptances` + triggers, CP 35 |
| | 5.19–5.21 cancellation at deadline / by creator | DM Effective_Status, C10 step b, C4 `cancel_capsule`, C8 |
| 6 Invitations | 6.1–6.3, 6.6–6.10 invite, accept, decline, expiry | C4 invitation RPCs, DM `invitations` + `app.invitation_state`, CP 6 |
| | 6.4, 6.5 invitee limited view and full contract | DM RLS notes, C4 `get_capsule_overview` |
| | 6.11–6.12 one membership, equal rights | DM `capsule_members` PK, RLS matrix (AM = AM0) |
| | 6.13–6.15 roster freeze | C10 step a, DM `capsule_roster_snapshots`, triggers |
| | 6.16 notifications | C8 |
| 7 Early opening | 7.1–7.6 request creation and validation | C4 `create_early_open_request`, CP 34 |
| | 7.7, 7.15 notifications | C8, CP 21 |
| | 7.8, 7.21 UI text, status, non-voters | C4 `get_capsule_overview`, C8 Realtime |
| | 7.9–7.17, 7.23–7.24 voting and resolution | C4 vote resolution algorithm, CP 1 |
| | 7.18–7.19 scheduled opening without humans | DM Effective_Status, C10 |
| | 7.20 audit records | DM append-only triggers |
| | 7.22 worker expiry | C10 step d |
| | 7.25–7.29 locking, concurrency, only APPROVED moves date | C4 concurrency note, DM `guard_capsule_lifecycle`, CP 7 |
| 8 Events | 8.1–8.5, 8.9–8.13 schema, categories, hierarchy, times | DM `events` + enum + triggers, CP 32, CP 33 |
| | 8.6 seed data | DM seeds (`supabase/seed/events.sql`), C9 showcase/template |
| | 8.7, 8.8, 8.14 source association | C4 `save_event_source_card`, `add_contribution` |
| | 8.15–8.19 Explore | A route map, C4 `list_explore_events`, `list_recent_public_capsules`, CP 28 |
| 9 Event phases | 9.1–9.16 phases, cutoff, kinds | DM `app.event_phase`, `app.allowed_record_kind`, `guard_event_record`, C4 Event RPCs, CP 11 |
| | 9.17–9.19 labels and prediction vs outcome | C2/UI labels, DM `events.outcome_summary` |
| | 9.20–9.21 index and pagination | DM indexes, CP 28 |
| | 9.22–9.23 demo clocks and snapshots | C9, DM `snapshot_phase` |
| 10 Posts vs records | 10.1–10.7 separation and Save to Event Record | DM `event_posts` / `event_records`, C4 `save_post_to_event_record` |
| | 10.8–10.9 Add to capsule | C4 `add_item_to_capsule` |
| | 10.10, 10.12 UI separation, no likes or leaderboards | UI (Event_Room screen), no reaction tables exist |
| | 10.11 (P1) contextual responses | Not in MVP schema (P1) |
| 11 Source cards & SSRF | 11.1–11.9 fetch, storage, manual entry, thumbnails | C6, DM `source_cards`, `source_domain_policies`, C4 `set_source_manual_metadata` |
| | 11.10–11.22 SSRF controls | C6 (URL policy, classifier, pinning, HTTP client, limits), CP 17–20 |
| | 11.23 audit | C6 outcomes and logging |
| | 11.24 parent access | DM RLS (`can_read_target`) |
| 12 AI context | 12.1–12.2, 12.8, 12.19 separate storage, fields | DM AI tables |
| | 12.3 which targets are queued | C7 eligibility gate, CP 13 |
| | 12.16–12.17, 12.20–12.22 statuses, retries, idempotency | C7 jobs and statuses, CP 16 |
| | 12.25 Gemini free tier, model from env, $0 | C7 initial provider (model check and fallback), C5 env list, OD1 closed, OD8 |
| | 12.26–12.27 global and per-user daily limits | C7 daily request limits (`private.ai_usage_daily`, `private.ai_reserve`), CP 44 |
| | 12.28 AI disabled by configuration | C7 `AI_ENABLED` switch, TS (23.45) |
| | 12.29 no live fact-checking or search grounding claim | C7 initial provider (no grounding tool), UI copy, Retrieved_Source_Set limits |
| | 12.4–12.7, 12.13 classification and evidence labels | C7 schema + `deriveEvidenceLabel`, CP 15 |
| | 12.9–12.12, 12.14 citations | C7 Retrieved_Source_Set + `validateCitations`, DM `ai_citations` trigger, CP 14 |
| | 12.15, 12.18 labels | C7 statuses, UI AI container |
| | 12.23 adapter | C7 `AiProvider` |
| | 12.24 access | DM RLS |
| 13 Then-vs-Now | 13.1–13.3, 13.8–13.10 sections and content | C7 Then-vs-Now assembly, `get_presentation` |
| | 13.4–13.7 async generation (only where AI processing is permitted) and fallbacks | C7 Then-vs-Now assembly, eligibility gate, C10 step e |
| | 13.18 private-capsule AI text | C7 statuses and assembly, EH (`AI_UNAVAILABLE_PRIVATE`), CP 13 |
| | 13.20 opened Showcase presentation with seeded demo content | C7 demo AI content (owner pre-generated, labelled demo), C9 |
| | 13.11–13.13 Reflections | C4 `add_reflection`, DM `contribution_reflections` |
| | 13.14, 13.16 layout and bridge | C1 |
| | 13.15 seeded example | C9 showcase/template seeds |
| | 13.17–13.19 access, non-consented, perspectives | DM RLS, C7 gate, CP 40 |
| 14 Privacy & consent | 14.1–14.3 visibility modes | DM `capsules` CHECKs, C4 `set_personal_visibility` |
| | 14.4–14.7, 14.16 Public_Output | DM `app.contribution_in_public_output`, CP 10 |
| | 14.8–14.10, 14.17 consent setters | C4 `set_publish_publicly`, CP 12 |
| | 14.11–14.12 enforcement | DM RLS |
| | 14.13 audit | C3 `app.audit`, DM `audit_log` |
| | 14.14–14.15 claims and secrets | C5 secrets, A (Supabase in Next.js: no privileged secret in the Next.js app), bundle scan over `.next/` (TS) |
| 15 Home | 15.1–15.9, 15.11 sections, ordering, pagination, errors | C4 `get_archive_pulse_section`, EH, CP 28 |
| | 15.10 no vanity metrics | UI scope (no counters in schema) |
| 16 Notifications | 16.1–16.5, 16.16–16.20 creation rules | C8, DM `notifications`, CP 21, CP 22 |
| | 16.6–16.11 access and read flow | DM RLS, C4 `mark_notification_read`, EH |
| | 16.12–16.14 badge and Realtime | C8 Realtime, CP 23 |
| | 16.15 no push | Scope |
| 17 Timeline | 17.1–17.8, 17.11–17.15 view, filters, branches, paging, states | C1 timeline components, C2 `src/domain/timeline`, C4 `get_timeline`, CP 28–31 |
| | 17.9–17.10 indexes and exclusions | DM indexes, RLS |
| 18 Design system | 18.1–18.3, 18.10–18.11 tokens and styling rules | C1 tokens (`tokens.ts` → generated `tokens.css` → `@theme inline`), `check-tokens.ts`, `check-token-values.ts`, `check:theme-css` |
| | 18.4, 18.23–18.24 themes | C1 theme preference (next-themes, `data-theme`), `ThenNowThemeScope` (scoped `data-theme`) |
| | 18.5, 18.25 contrast and focus | C1 contrast verification, global `:focus-visible` ring |
| | 18.6–18.9 fonts and icons | C1 typography (`next/font/local`, existing TTFs, OFL files, `display: "swap"`, fallback stacks), icon family (`lucide-react`, stroke 1.75) |
| | 18.12–18.19 navigation, breakpoints, viewport, targets, keyboard | C1 breakpoints and `AppShell` (BottomNav below 1024 px, Sidebar at 1024 px and up), semantic primitives, 44 px targets, `viewport` export with `viewportFit: "cover"` and `interactiveWidget: "resizes-content"`, `env(safe-area-inset-*)`, `scroll-margin` |
| | 18.20–18.22 status labels, motion | C1 motion (CSS transitions, `prefers-reduced-motion`) |
| 19 Moderation | 19.1–19.8, 19.13 reports and admin actions | C4 reports/moderation RPCs, DM `reports`, `moderation_actions` |
| | 19.9, 19.15 quarantine scope | DM `moderation_state`, RLS, triggers |
| | 19.10 sealed-content inspection only through the report-review function | C4 `admin_inspect_reported_contribution`, RLS matrix note, CP 43 |
| | 19.11–19.12, 19.16 content checks | C4 `add_contribution`, `add_event_record`, C10 step e, CP 36 |
| | 19.14 Admin access limited to reported targets; sealed (and FILLING content-check) Contributions only through the dedicated function with OPEN report, reason, and audit | C4 `admin_inspect_reported_contribution` and `admin_get_report_target`, DM `can_read_payload`, CP 8, CP 43 |
| 20 Demo | 20.1–20.5 Showcase_Demo | C9 Showcase, DM triggers |
| | 20.6–20.19 sandbox creation, roles, clocks, actions | C9, C4 demo RPCs, CP 25, CP 26 |
| | 20.20–20.21 no effect on non-DEMO | C9 isolation argument, CP 25 |
| | 20.22–20.26 limits, expiry, deletion | C4 `demo_start`, DM `demo_sandboxes`, C9 (four safeguards), C10 Due_Worker step 3 |
| | 20.34 delete expired anonymous Auth accounts | C4 (CAPTCHA and anonymous account cleanup), C10 Due_Worker step 4 and cleanup sequence, CP 46 |
| | 20.27–20.32 exclusions, notifications, uploads, AI, anonymous limits | C9 operating rules, DM RLS, C8 |
| | 20.33 README | Deliverable (README task) |
| 21 Scheduled | 21.1–21.4, 21.11 workflows and secrets | C10, C5 secret comparison, CP 41 |
| | 21.5, 21.13 request-time evaluation | DM Effective_Status, D2 |
| | 21.6–21.10, 21.12 worker body (transitions, AI retries, sandbox deletion, anonymous account deletion, staging cleanup) | C10 Due_Worker body (steps 1 to 6), CP 27, CP 46 |
| | Scope note: GitHub Actions only, no pg_cron | C10 scheduler scope, D9 |
| 22 Annual Record | 22.1–22.11 | DM `annual_records`, `annual_record_items`, C4 `get_annual_record`, `admin_add_annual_item`, A route `annual-record/[year]`, CP 10, CP 32 |
| 23 Test coverage | 23.1–23.43 | TS (Requirement 23 test mapping), CP |
| | 23.44 Admin report-review tests | TS mapping, C4 inspect RPC, CP 43 |
| | 23.45 AI provider flag, limits, `AI_ENABLED` tests | TS mapping, C7, CP 13, CP 44 |
| | 23.46 CAPTCHA tests | TS mapping, C4 CAPTCHA subsection (dummy keys) |
| | 23.47 anonymous account cleanup test | TS mapping, C10, CP 46 |
| | 23.48 staging and finalization tests | TS mapping, C5 5a, CP 45, CP 46 |
| | 23.49 route smoke test | TS mapping, A (rendering, SEO and hosting: route smoke test against `next start`) |
| | 23.50 no DB tests on dev/prod, no local Supabase/PostgreSQL/Docker, DB tests DEFERRED | TS (Database test environment, CI pipeline), CP 47 |
| 24 Deliverables | 24.1, 24.5–24.7 README (Next.js setup, `pnpm dev`/`build`/`start`), Kiro usage, URL, env example (`NEXT_PUBLIC_*`) | A repository structure, A (Next.js framework and version pins), README deliverable |
| | 24.2–24.3 licence | Overview (owner decisions): no LICENSE until confirmed |
| | 24.4, 24.8 `.kiro` tracked, secrets not committed | A repository structure (`.gitignore`) |
| | 24.9–24.10 hosting terms gate | A (rendering, SEO and hosting: Node-capable host, Vercel terms gate), OD5 |
| | 24.11–24.13 migrations and target project control | `supabase/migrations/README.md` (MCP-only 7-step workflow; the owner's explicit per-migration approval immediately before `apply_migration`), `scripts/db-target-guard.ts` (local preflight, Property 47), DM intro, TS database environment, Limitations L10 |
| 25 Parsing & dates | 25.1–25.5 contract serializer/parser/printer | C2 contract canonical format, D11, CP 3–5 |
| | 25.6–25.8, 25.14 local display | C2 `formatLocal`, CP 39 |
| | 25.9–25.13 arithmetic | DM `app.add_horizon`, D12, CP 2 |
| 26 Event following | 26.1–26.8 follows | C4 `follow_event`, `unfollow_event`, DM `event_follows`, RLS, CP 24 |
| | 26.9–26.11 display and Archive_Pulse | UI, C4 `get_archive_pulse_section` |
| | 26.12–26.16 notifications | C8, CP 21 |
| 27 Authorization | 27.1–27.9 RLS, privileges, server-set fields, transactions | D1, C3, DM RLS principles |
| | 27.10–27.16, 27.40–27.42 Event_Room access and disclosure | DM RLS matrix, C4 `acknowledge_event_room_notice`, `TT_NOTICE_REQUIRED` |
| | 27.17, 27.19–27.26 capsule, invitee, source, AI access | DM read helpers and matrix, CP 8, CP 10 |
| | 27.18 sealed barrier, no Admin general access, one exception | DM `can_read_payload`, RLS matrix ("RPC only" Admin column), C4 inspect RPC, CP 8, CP 43 |
| | 27.27 media | DM Storage, C5 `media-url`, C5 5a |
| | 27.28–27.33 notifications, follows, reports, audit | DM RLS matrix |
| | 27.34–27.35, 27.38–27.39 Admin role assignment and limits, Group_Creator rights | DM `admin_users`, RPC actor checks |
| | 27.36–27.37 Admin reads queue and report targets except sealed Contribution content | C4 `admin_get_report_target`, `admin_inspect_reported_contribution`, RLS matrix, CP 43 |
| | 27.43–27.45 report-review function contract and no Admin table access | C4 inspect RPC contract, RLS matrix note, TS (23.44), CP 43 |
| 28 AI consent | 28.1–28.4, 28.7–28.8 storage and setters | DM `capsule_contributions`, C4 `set_ai_processing_consent`, CP 12 |
| | 28.5–28.6, 28.9 gating | C7 eligibility gate, CP 13 |
| | 28.7 consent control text | C4 `set_ai_processing_consent` note, UI (control hidden while flag false), C7 eligibility gate |
| | 28.10 contract statement | C2 printer, CP 5 |
| | 28.11–28.12 free-tier provider flag, what may be sent | C7 initial provider and eligibility gate, CP 13 |
| | 28.13 statement in creation flow and privacy settings | UI copy in the capsule creation wizard and `settings/privacy.tsx` (C7 initial provider) |

## Limitations and Fallbacks

Each fallback keeps the requirement intact; none weakens a security or integrity rule.

| # | Limitation | Fallback / mitigation |
|---|---|---|
| L1 | Hosted Edge Runtime support for `Deno.resolveDns` and for `Deno.startTls` with an explicit hostname is not confirmed by documentation. | Startup capability probe; DNS-over-HTTPS fallback for resolution; if TCP or TLS pinning is unavailable, fail closed into manual metadata entry (Req 11.14). **Early spike task**: deploy a probe to the development project, record flags, run one pinned HTTPS fetch, and document the result before building the source-card UI. If pinning fails, Source_Cards still work with manual entry and the AI Retrieved_Source_Set uses user-entered titles plus curated Event sources. **Owner decision (S1):** manual metadata entry is the accepted temporary production fallback; `EXTERNAL_FETCH_ENABLED=false` by default (Req 11.25, 11.26) and external fetching is never enabled before the owner-approved hosted validation is recorded. Local Deno results do not prove hosted compatibility. |
| L2 | Edge Functions have 2 s CPU and 150 s wall-clock limits on the Free plan. | Metadata parsing stops at `</head>` or 512 KB; AI worker processes ≤ 10 jobs per invocation within a 100 s budget; Due_Worker uses batch limits and returns partial counts; remaining items are processed on the next run (state is effective anyway). |
| L3 | Realtime `postgres_changes` checks RLS per subscriber and is limited on the Free plan (connections, messages). | Subscribe only to two narrow channels (own notifications, one capsule's votes); fallback refresh on view open and app focus (Req 16.14). No broadcast fan-out. |
| L4 | Supabase Free projects can pause after low activity. | Daily keepalive workflow (Req 21.1), documented as a prototype mitigation (Req 21.11). If paused, the owner restores it from the dashboard. |
| L5 | Storage on the Free plan is small. | 5 photos per contribution, 3 MB each, client resize to 2,048 px, external video links, orphan cleanup in the Due_Worker. Demo uses shared read-only media. |
| L6 | Anonymous sign-ins can be abused by scripts. **Supabase's CAPTCHA protection is a project-wide Auth setting that also covers password sign-in, resend, recover, magiclink and otp** (S2 source reading; refresh and service-role are exempt). The owner decided (OD9, option A) to use the native check everywhere. The runtime behaviour is still unmeasured. | Turnstile token on sign-up, password sign-in, anonymous sign-in, and resend or reset (Req 2.21 to 2.23), Auth rate limits, one sandbox per identity, 200-sandbox cap, 24 h expiry and deletion, anonymous sessions cannot write outside their sandbox. **Outstanding**: the S2 matrix cannot run without a database environment (no local stack or Docker is permitted; `docs/spikes/s2-ci-job.yml` is SUPERSEDED). It stays DEFERRED until the owner approves an isolated test strategy or a hosted verification, run with the anon key; until then S2 is "decision accepted by owner; validation deferred". Anonymous sign-in stays off on the hosted project until the owner creates the Turnstile keys (OD10) and enables CAPTCHA (task 7.9). |
| L7 | AI provider cost, availability, and data use. | One adapter; the free tier is never sent capsule content (eligibility gate); idempotent caching; token caps; daily limits; no AI in sandboxes; `unavailable` path when disabled, unconfigured, or over limit; the demo works fully on owner-seeded demo content. Free-tier quotas and terms can change, so limits are environment variables. |
| L8 | GitHub Actions schedules are delayed under load and disabled after 60 days of repository inactivity. | Authorization never depends on the worker (D2); `workflow_dispatch` for manual runs; README instructions to re-enable. pg_cron is out of scope; the cost is later persistence and notification delivery, not wrong access. |
| L9 | **Resolved by server rendering** (Next.js decision, 2026-11-17). The former Expo single-page export gave crawlers and link previews only the generic `index.html` metadata for dynamic public pages. | Public pages (`/`, `/explore`, `/explore/capsules/[id]`, `/events/[slug]`, `/annual-record/[year]`, `/demo`, `/profiles/[handle]`) are server-rendered with `generateMetadata` (title, description, Open Graph), so each URL previews with its own metadata. No post-export script is needed (see "Rendering, SEO and hosting"). |
| L10 | No database test environment exists: local Supabase, PostgreSQL and Docker are not permitted anywhere (owner decision 2026-11-18). | Database suites are DEFERRED and reported as DEFERRED, never passed. The guard refuses every hosted target as a test target (Req 23.50, 24.12, 24.13). See the "Database test environment" note and its consequences in Open Decisions. |
| L11 | The hosted Auth_Service limits bcrypt input to 72 bytes. | Both client validation and the server-side Auth_Service enforce the rule: minimum 8 characters (code points) and maximum 72 UTF-8 bytes (bcrypt). Client validation computes UTF-8 bytes before submission, so multibyte passwords exceeding 72 bytes are rejected immediately with the exact bounds message. |
| L12 | Thumbnail display rights cannot be determined automatically. | `source_domain_policies` allow list, default not permitted; cards render without thumbnails and without broken-image indicators (Req 11.8, 11.9). Hotlinked thumbnails reveal the viewer's IP to the publisher; documented in the privacy notes. |
| L13 | Capture-time AI snapshots that are not finished when a capsule seals cannot be completed during SEALED without reading sealed payloads. | Jobs are deferred to opening and labelled "Context generated after opening", using only sources retrieved before sealing (C7). This keeps the owner decision that no one reads sealed contents. |
| L14 | Effective_Status is computed per row inside RLS, which costs CPU on large lists. | Indexes on deadlines and `(opens_at, status)`; list RPCs pre-filter by audience before calling the state function; MVP data volumes are small. |
| L15 | Personal_Capsule visibility cannot be withdrawn after sealing (Req 14.3 allows changes only while DRAFT or FILLING). | Moderation restriction remains available for safety; owner-initiated withdrawal after sealing could be proposed as a requirements change if needed. |
| L16 | Server-side image work in the Edge Runtime is bounded by 2 s CPU and 256 MB memory, and hosted WebAssembly codec availability and speed are unmeasured (S3 ran only in local Deno). | Owner approved Alternative A (OD11) as the design direction: mandatory client re-encode, pixel cap 4,194,304 checked from the header, decode only to validate, structural sanitization, no server re-encode. **Uploads stay disabled** (`MEDIA_UPLOADS_ENABLED=false`, `TT_MEDIA_UNAVAILABLE`) until the implementation, the security tests (Req 23.48) and an owner-approved hosted Edge Runtime validation pass. Local Deno benchmarks do not prove hosted compatibility. |
| L17 | Anonymous Auth users are deleted through the Auth admin API in batches of 50 per Due_Worker run. | Expected demo volume (cap 200 sandboxes per 24 h) is far below the rate; the step is idempotent and the backlog drains on later runs. Expired anonymous users that remain cannot read or write anything outside their expired sandbox in the meantime. |
| L18 | The Gemini model id `gemini-3.8-flash` is documented as stable but is unverified against a live `models.list` call until an API key exists (OD8), and free-tier availability can change. | Id comes from `AI_MODEL`; runtime `models.list` check, documented fallback to a verified Flash id, and `unavailable` when neither exists. AI is optional, so a model change never blocks the app. |
| L19 | Staging objects can be uploaded (and consume Free-plan storage) until the 24-hour cleanup, and a client can fill the 20-object-per-capsule-and-user staging allowance without finalizing. | Per-prefix cap in the INSERT policy, 3 MB bucket limit, Due_Worker cleanup every 10 minutes for objects older than 24 hours; the Due_Worker lists staging through a read-only SQL query and deletes only through the Storage API. |
| L20 | Staging listing uses a read-only SQL `SELECT` on `storage.objects`, which is internal to Supabase Storage. | The query is isolated in `private.list_stale_staging_objects` and specified for an integration test (DEFERRED, no database test environment exists), so until a strategy is approved a Storage schema change is caught only by owner review and the Supabase advisors. Deletions never use SQL. |
| L21 | The Next.js server runtime needs a Node-capable host; the former "any static host with one rewrite" portability no longer holds, and free-tier limits of the candidate hosts (Vercel, Cloudflare Workers via OpenNext, a Node container) differ. | App code uses no vendor-specific APIs; hosting stays an open owner decision (OD5) behind the Vercel terms gate (Req 24.9, 24.10). Authenticated pages are dynamic and uncached, so a host's CDN never serves one user's page to another. |

## Open Decisions (owner input needed)

**Closed by the owner** (kept here as a record, no longer open): OD1 AI provider (Google Gemini API free tier, $0 budget); OD2 CAPTCHA (Cloudflare Turnstile through Supabase Auth); OD3 test database (originally CI-only on a fresh local Supabase; **superseded 2026-11-18**: no local Supabase, PostgreSQL or Docker is permitted and DB tests are DEFERRED, see the "Database test environment" note); OD4 Expo SDK pin (formerly SDK 58 exactly; **superseded** on 2026-11-17 by the owner decision to build the hackathon MVP with Next.js 16.4.6 App Router and to postpone Expo, see D4); OD7 pg_cron (excluded, GitHub Actions only); `pg_net` (decided 2026-11-18: not needed and not installed; the `ai-worker` is invoked by the `due-worker` only; adding it or any extension later needs a demonstrated requirement and the owner's explicit approval). The consolidated "Decision register" below lists every outstanding item with its status.

| # | Decision | Options | Recommendation |
|---|---|---|---|
| OD5 | Hosting provider (still open) | Vercel after terms check; Cloudflare Workers through the OpenNext adapter; any Node host or container running `next start` | Vercel if the terms check is recorded as permitting the competition use (Req 24.9, 24.10); otherwise Cloudflare Workers via OpenNext or a Node container. App code uses no vendor-specific APIs, so the choice does not change the code; only the deployment configuration differs. Static-only hosts (such as Cloudflare Pages without a server runtime) are no longer an option. |
| OD6 | Licence (still open) | MIT (proposed) or another OSI licence | Confirm before submission; the competition rules require a detectable open-source licence. Until then no LICENSE file and the README states no licence. |
| OD8 (PENDING; no longer blocks the MVP: owner accepted `AI_ENABLED=false` and owner-seeded demo content labelled as demo data; key creation and live verification outstanding, needed only by task 25.12) | Verified Gemini model id | Keep `gemini-3.8-flash` as `AI_MODEL`; or choose `gemini-3.6-flash` or the newest Flash-Lite | When the owner creates the free-tier key, run the `models.list` check once, confirm that `gemini-3.8-flash` is listed and callable without billing, and record the confirmed id and the fallback in the README. The design works with either result. |
| OD9 (**DECIDED: option (a)**, native Supabase CAPTCHA with Cloudflare Turnstile; sign-up, password sign-in, anonymous sign-in and resend or reset carry a captchaToken; Req 2.21 to 2.23 amended; outstanding: S2 CI matrix) | Password sign-in and Supabase CAPTCHA protection | (a) keep project-wide CAPTCHA protection and relax Req 2.23 so password sign-in also carries a token; (b) turn protection off and verify Turnstile in an Edge Function for sign-up and anonymous sign-in; (c) the spike shows password sign-in can be exempted and nothing changes | Decide after the L6 spike. Option (c) if possible, otherwise (a) because it uses the platform's own check and is simplest. This is a conflict between Req 2.21/2.23 and Supabase behaviour that the design cannot resolve alone. |
| OD10 (PENDING; owner still to create the widget and keys) | Cloudflare Turnstile account, widget, and keys | Owner creates a Turnstile widget for the production domain; use dummy keys for local and CI | Create the widget before public deployment, put the site key in the hosting environment as `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and the secret only in Supabase Auth settings. |
| OD11 (**DECIDED as design direction**: Alternative A, mandatory client re-encode plus server decode, validate and structural sanitization, no server re-encode; Req 4.8, 4.21, 4.25, 4.26 amended; `MEDIA_UPLOADS_ENABLED=false` until implementation, security tests and hosted Edge Runtime validation pass, which remain outstanding) | Approve the structural image-sanitizer fallback if server-side image decoding does not fit the Edge Runtime | Approve (weakens "re-encodes the image" to client re-encode plus server structural stripping, residual risk in 5a); or do not approve (photo contributions are disabled until another decode host exists) | Decide after the L16 spike; do not approve unless the spike fails. |
| OD12 (RESOLVED WITH DEFAULTS 2026-11-18: 200 global and 20 per User per day, environment-configurable; re-check against the Google AI Studio quota when OD8 is resolved; live check needed only by task 25.12) | Default daily AI request limits | Global and per-user values for `AI_DAILY_LIMIT_GLOBAL` and `AI_DAILY_LIMIT_PER_USER` | Start at 200 global and 20 per User, below the free-tier quota shown in the owner's Google AI Studio project, and adjust after observing usage. |
| OD13 (PENDING; decided at the testing phase; flagged conflict, requirements unchanged) | Browser-level test tooling for Requirement 23.15 (Timeline viewport at 360/390 px) and Requirement 23.49 (refresh and direct navigation of every approved route). Neither criterion names a tool. The owner removed Playwright from the hackathon plan (2026-11-17) and postponed formal testing; no browser-automation dependency, config, task or CI step is in the plan | (a) Playwright later, only with explicit owner permission; (b) lightweight jsdom and CSS-rule static checks plus a manual device check at 360 and 390 px and manual route refresh; (c) another tool chosen with owner permission | Decide at the testing phase. Until then Requirements 23.15 and 23.49 stay in `requirements.md` unchanged, the covering tasks (3.10, 9.15, 29.6, 33.4, 33.5) are DEFERRED, and every milestone checkpoint reports them as "DEFERRED (not run)", never "passed". |

### Decision register (2026-11-18)

Consolidated status of every outstanding decision. OD numbers and descriptions are those of the table above; no new OD number is introduced. The same register is kept in `docs/spikes/README.md`.

| Item | Status | Decision or recommendation | Blocks |
|---|---|---|---|
| S1 SSRF pinning | DEFERRED | Manual metadata entry is the production fallback. `EXTERNAL_FETCH_ENABLED=false` until a hosted Edge Runtime validation passes (owner-approved hosted probe through the Supabase MCP) | Enabling external fetch (tasks 23.x) |
| S2 CAPTCHA | Decided, matrix DEFERRED | Turnstile through native Supabase CAPTCHA for sign-up, password sign-in, anonymous sign-in and resend or reset. The matrix cannot run without a test environment. Enabling CAPTCHA in the hosted Auth settings is a separate owner-approved hosted change (task 7.9). No key is invented | Acceptance of tasks 7.5 and 7.9 |
| S3 images | Direction decided (OD11), validation DEFERRED | Alternative A. `MEDIA_UPLOADS_ENABLED=false`. Hosted validation is DEFERRED; whether MCP `deploy_edge_function` handles the `.wasm` assets is UNVERIFIED, so it may stay blocked | Enabling uploads (tasks 11.x) |
| S4 Gemini | Accepted as disabled | `AI_ENABLED=false`. `gemini-3.8-flash` is documented as stable and unverified against a live `models.list` until a key exists | Task 25.12 only |
| OD5 Hosting | OPEN (owner) | Recommendation: decide at M18. Next.js needs a Node host; Vercel after a terms check is the simplest, Cloudflare via OpenNext the alternative. No hosting resource is created | Tasks 37.x |
| OD6 Licence | OPEN (owner) | MIT proposed. No LICENSE file until the owner confirms | Task 37.5 |
| OD8 Gemini key | OPEN (owner) | Not needed while AI is disabled | Live AI verification (task 25.12) only |
| OD9 CAPTCHA option | DECIDED (a) | See S2 | See S2 |
| OD10 Turnstile keys | OPEN (owner) | Needed before M3 task 7.9 acceptance | CAPTCHA enablement only |
| OD11 Image decode | DECIDED as direction | See S3 | See S3 |
| OD12 AI limits | RESOLVED WITH DEFAULTS | 200 global and 20 per User per day, environment-configurable; re-check against the AI Studio quota when OD8 is resolved | None |
| OD13 Browser tests | DEFERRED | No browser tooling now. Later prefer option (b), static checks plus a manual device check; revisit at the testing phase | Tasks 3.10, 9.15, 29.6, 33.4, 33.5 |
| Database test strategy (task 5.3) | DEFERRED | Keep DEFERRED now; rely on careful owner review of each migration plus MCP `get_advisors` after every approved migration. Revisit the owner-created disposable hosted test project (option b) before hardening (M17) if the owner wants machine-verified RLS | Machine-verified RLS and database tests |
| `pg_net` | Not needed, not installed | The `due-worker` invokes the `ai-worker`; AI jobs can lag by one worker interval. Adding any extension later needs a demonstrated requirement and the owner's explicit approval | None |
| `lucide-react@1.74.0` release-age exception | Kept unchanged | Review before the next owner-approved dependency update (published 2026-11-17; the exception may no longer be needed) | None |
| Playwright residue (about 18 MB) | Temporary | Removed by the next owner-approved clean `pnpm install` | None |
| M1 heavy validation | DEFERRED | `pnpm build`, the full Vitest suite, `pnpm lint` and `pnpm typecheck` are not run. Unresolved observation: a single-file ESLint run hung for more than 2 minutes during task 5.1 and was stopped; investigate only with owner permission | None |
| First migration (task 5.4) | Applied 2026-11-18 (hosted version `20261118111838`), schema verified, advisors inspected (2 pre-existing WARN on `public.rls_auto_enable`, outstanding) | Needs no new extension (`pgcrypto` and `uuid-ossp` are already installed). Later baseline migrations (task 5.14) each need the owner's explicit approval immediately before execution | Everything that needs the database |
| Sandbox purge path for `demo_reset`/`demo_start` (2026-11-18) | DECIDED 2026-11-22 (owner's remediation direction) | Users never authorize deletion. `demo_reset` = retire the old sandbox (`retired_at`) + atomically create a new sandbox for the same owner (same `created_at`/`expires_at`) + clone the template; `demo_start` retires the caller's own expired sandbox instead of deleting it. Only the `service_role` worker (`private.process_due_sandboxes`) purges expired or retired sandboxes: the `sandbox_purge` token (migration 0006) requires the `service_role` JWT claim and (expired or retired). Migration 0002 adds `demo_sandboxes.retired_at` and makes the owner index partial (`where retired_at is null`); `app.require_demo_operator`, `app.owns_active_sandbox` and the sandbox RLS policy require `retired_at is null` and `expires_at > now()`. Consequence: a reset changes the sandbox id (client step) | Tasks 17.x (Due_Worker) and 29.x (demo RPCs) |
| Requirement 23.50 and database integration tests | DEFERRED | No local Supabase, PostgreSQL or Docker anywhere. Reported DEFERRED (not run), never passed | Database tests |

**Database test environment (unnumbered, not an OD number; status DEFERRED, no test strategy selected):** The owner decided on 2026-11-18 that ThenTide requires no local Supabase, local PostgreSQL, Docker or Docker Desktop, on the owner machine, in the development workflow, in CI or in documentation, and **rejected** option (a), a Docker-enabled CI runner with a local stack, together with the local stack itself. Requirement 23.50 was rewritten to say so. The only existing database is the hosted dev project `yozyuwvodwltxbzujofh`; SQL migrations stay in the repository, are reviewed before execution, and every hosted modification needs explicit owner approval. Remaining options: (b) an isolated hosted test project that the owner creates and approves (this document does not create or select one); (c) keep database tests DEFERRED. Status: DEFERRED. Database tests must not be replaced by tests that modify the existing dev database. Pure unit tests and static checks that need no database remain permitted.

**Consequences of the no-local-DB / no-Docker decision:**

- (a) Every Requirement 23 test that needs a database is DEFERRED and reported as DEFERRED (not run), never passed: 23.1 to 23.8; the database parts of 23.9 to 23.12; 23.13 (snapshot storage and payload hash); 23.14; 23.16; the SQL halves of 23.17 (Property 1), 23.18 and 23.32 (Property 2) and 23.19 (Property 3, canonical bytes against `app.contract_canonical_text`); 23.22; 23.23; 23.24; 23.28; 23.29 to 23.31; 23.33 to 23.35; 23.36 to 23.43 (including the database parts of Properties 25 and 46); 23.44; the pgTAP part of 23.45 (`private.ai_reserve`); 23.46 (CAPTCHA matrix); 23.47; the pgTAP and integration parts of 23.48; and the owner-only `/demo/session/[id]` part of 23.49 (needs a session). Requirement 23.15 and the route parts of 23.49 stay DEFERRED under OD13.
- (b) The S2 CAPTCHA matrix, and the local or CI Edge Runtime checks once planned for S1 and S3 (SUPERSEDED: they needed the CLI and Docker, which are never used), cannot run. The only remaining validation for S1 and S3 is an owner-approved hosted probe deployment through the Supabase MCP `deploy_edge_function` tool (project id `yozyuwvodwltxbzujofh`; whether MCP deploy handles the S3 `.wasm` assets is UNVERIFIED, so S3 hosted validation may stay blocked), and S2 can only be satisfied by an owner-approved isolated strategy or an owner-approved hosted verification. All stay DEFERRED.
- (c) The guard's `test-target` loopback allowance in `scripts/db-target-guard.ts` is retained, but no database test environment exists.
- (d) No sealed-content or RLS correctness is machine-verified until a strategy is approved. Migrations therefore need careful manual owner review, and after any owner-approved migration the read-only Supabase advisors (`get_advisors`) must be run and their findings reviewed.
- (e) Property tests that model logic purely in TypeScript (vote unanimity model, date arithmetic reference model, contract round trip, address classifier, citation validation, and similar) remain permitted. They are not database tests.

**Dependency review item** (not an Open Decision, no OD number): `pnpm-workspace.yaml` contains a `minimumReleaseAgeExclude` entry for `lucide-react@1.74.0`, added because the pnpm release-age gate blocked a package published that day. The entry stays unchanged and needs owner review before any future dependency update. Separately, about 18 MB of Playwright 1.65.1 packages (`@playwright/test`, `playwright`, `playwright-core`) remain in local `node_modules` as temporary, git-ignored residue of an interrupted install (optional peer link from `next`). They are not a project dependency (absent from `package.json`, the lockfile, config and CI) and the next owner-approved clean `pnpm install` removes them. No other browser-automation tool is introduced.

## Design Verification Checklist

This section confirms the cross-cutting rules and cites where each is satisfied. Gaps found while writing it were fixed in place; they are listed at the end.

| # | Check | Status | Where satisfied |
|---|---|---|---|
| (a) | All 28 requirements and every new criterion (1.12–1.14, 2.21–2.23, 4.20–4.24, 12.25–12.29, 13.20, 20.34, 23.44–23.50, 27.43–27.45, 28.11–28.13) and every edited criterion (3.20, 12.3, 13.4, 13.18, 19.10, 19.14, 21.6, 27.18, 27.36, 27.37, 28.5–28.10) is mapped | Confirmed | Traceability matrix rows for Requirements 1 to 28; a grep over this file for each requirement number and each new criterion is part of the self-check (see the change summary) |
| (b) | Every `SECURITY DEFINER` function has an explicit authorization check, `SET search_path = ''`, `PUBLIC` execute revoked, and explicit grants | Confirmed | Function registry below; "Backend function conventions" (C3); pgTAP registry test |
| (c) | Storage upload policy matches the capsule lifecycle | Confirmed | (c) below |
| (d) | No service-role key, AI key, Turnstile secret, or worker secret in client code or anywhere in the Next.js app (server included) | Confirmed | Environment variable table (d) below; "Supabase in Next.js"; bundle secret scan over `.next/` |
| (e) | The Admin report-review exception creates no general sealed-content access | Confirmed | (e) below |
| (f) | Anonymous sandbox and Auth user cleanup | Confirmed | C4 "CAPTCHA and anonymous account cleanup"; C10 Due_Worker steps 3 and 4 and the cleanup sequence; CP 46 |
| (g) | Direct navigation and reload served by the Next.js server for every approved route (no rewrite rules) | Confirmed | "Rendering, SEO and hosting" (`next build` + `next start`, no `output: "export"`, `check-next-config.ts`, route smoke test) |
| (h) | Database test environment isolated from the development project | Confirmed | "Database test environment", CI pipeline step 6, `scripts/db-target-guard.ts`, CP 47 |

### (b) Function registry

Roles: **anon**, **authenticated** (includes anonymous demo sessions, which carry `is_anonymous = true`), **service_role** (Edge Functions and workers only, never the browser). "Worker" means an Edge Function that authenticated its caller with a secret header and then uses the service role. Unless the rule says otherwise, every `public.*` function begins with `app.require_full_user()` (a signed-in User with a `kind = 'user'` profile, which excludes anonymous sessions) and then the role check shown. All functions listed as `SECURITY DEFINER` set `search_path = ''`, have `REVOKE ALL … FROM PUBLIC, anon, authenticated` first, and then only the grants shown. An unlisted `SECURITY DEFINER` function does not exist (pgTAP asserts this by comparing `pg_proc` with this registry).

| Function(s) | Schema | anon | authenticated | service_role | Authorization rule |
|---|---|---|---|---|---|
| `update_profile`, `acknowledge_event_room_notice` | public | – | grant | – | Full User; own profile only (`auth.uid()`) |
| `create_personal_capsule`, `create_group_capsule` | public | – | grant | – | Full User |
| `start_filling`, `set_personal_horizon`, `set_personal_visibility`, `preview_seal`, `seal_personal_capsule` | public | – | grant | – | Full User and `capsules.owner_id = auth.uid()` on a Personal_Capsule |
| `confirm_group_contract`, `propose_contract_version`, `invite_member` | public | – | grant | – | Full User and Group_Creator of that capsule |
| `accept_contract_version`, `create_early_open_request`, `vote_early_open_request` | public | – | grant | – | Full User and Accepted_Member (frozen roster for early opening) |
| `cancel_capsule` | public | – | grant | – | Full User and owner (personal) or Group_Creator (group) |
| `accept_invitation`, `decline_invitation` | public | – | grant | – | Full User and the Invitee of that Invitation |
| `add_contribution`, `add_reflection` | public | – | grant | – | Full User and owner or Accepted_Member of the capsule |
| `edit_contribution`, `delete_contribution`, `set_publish_publicly`, `set_ai_processing_consent` | public | – | grant | – | Full User and author of that Contribution |
| `add_event_record`, `add_event_post` | public | – | grant | – | Full User with the Event_Room notice acknowledged |
| `edit_prediction`, `delete_prediction`, `edit_event_post`, `delete_event_post`, `save_post_to_event_record`, `add_item_to_capsule`, `set_source_manual_metadata` | public | – | grant | – | Full User and author of the target |
| `save_event_source_card`, `follow_event`, `unfollow_event`, `report_content` | public | – | grant | – | Full User (`report_content` also requires `app.can_read_target`) |
| `mark_notification_read`, `count_unread_notifications` | public | – | grant | – | Full User and recipient of that Notification |
| `get_archive_pulse_section`, `get_timeline` | public | – | grant | – | Full User; results limited to the caller's authorized records |
| `get_capsule_overview` | public | – | grant | – | Full User who is audience or holds an INVITED Invitation (limited columns); Public_Output otherwise |
| `list_explore_events`, `list_recent_public_capsules`, `get_public_capsule`, `get_presentation`, `get_annual_record` | public | grant | grant | – | No identity needed; every row passes the Public_Output or `can_read_*` predicates; `get_presentation` filters sections by readability |
| `admin_upsert_event`, `admin_list_reports`, `admin_get_report_target`, `admin_moderate`, `admin_dismiss_report`, `admin_add_annual_item` | public | – | grant | – | `app.is_admin()` (full User present in `admin_users`) |
| `admin_inspect_reported_contribution`, `admin_authorize_media_view` | public | – | grant | – | `app.is_admin()` and OPEN report on the exact target and reason 1 to 500, audited in the same transaction |
| `demo_start` | public | – | grant | – | Any signed-in identity including anonymous sessions (CAPTCHA enforced by Auth); creates only the caller's own sandbox |
| `demo_fast_forward`, `demo_reset`, `demo_simulate_accept`, `demo_simulate_vote` | public | – | grant | – | `app.require_demo_operator(sandbox_id)`: `demo_sandboxes.owner_id = auth.uid()`, `expires_at > now()` and `retired_at is null`; `app.owns_active_sandbox(sandbox_id)` (RLS helper) applies the same three conditions |
| `get_demo_session` | public | – | grant | – | `app.require_demo_operator(sandbox_id)` as the other demo RPCs; read-only (`STABLE`); returns only the owner's sandbox clock, capsules (effective status) and events (phase) |
| `app.is_full_user`, `app.is_admin`, `app.capsule_state`, `app.invitation_state`, `app.eor_state`, `app.event_phase`, `app.predictions_frozen`, `app.allowed_record_kind`, `app.frozen_roster`, `app.clock_for`, `app.is_audience`, `app.can_read_capsule_meta`, `app.can_read_payload`, `app.can_read_target`, `app.can_read_media`, `app.contribution_in_public_output`, `app.owns_active_sandbox`, `app.staging_upload_allowed`, `app.payload_keys_allowed`, `app.content_check`, `app.contract_canonical_text` | app | grant (RLS and storage policy helpers) | grant | – | Read-only (`STABLE`); they compute from `auth.uid()` and table state and return booleans or derived values; `app` is not an exposed API schema, so PostgREST cannot call them |
| `app.require_full_user`, `app.require_demo_operator`, `app.fail`, `app.audit`, `app.notify`, `app.notification_payload`, `app.enqueue_ai_job`, `app.materialize_capsule`, `app.materialize_sandbox`, `app.sandbox_ff_limit`, `app.keepalive` | app | – | – | grant (`app.keepalive` only) | Internal writers and guards called by the `SECURITY DEFINER` RPCs above (which run as the function owner); no client grant |
| Trigger functions `app.on_auth_user_created`, `app.guard_*`, `app.assert_same_scope`, `app.block_frozen_demo_writes`, `app.media_limit`, `app.events_defaults`, `app.events_tree_guard`, `app.payload_hash`, `app.citation_in_retrieved_set` | app | – | – | – | Invoked only by triggers; no `EXECUTE` grant to any API role |
| `private.process_due_transitions`, `private.process_due_sandboxes`, `private.claim_ai_jobs`, `private.ai_reserve`, `private.list_expired_anonymous_users`, `private.anonymous_user_has_foreign_data`, `private.list_stale_staging_objects`, `private.list_orphan_media_objects`, `private.finalize_precheck`, `private.finalize_media_asset` | private | – | – | grant | Worker only. Edge Functions authenticate the caller first (worker secret for `due-worker`/`ai-worker`; verified user JWT for `finalize-media`, whose uploader id is passed explicitly and re-verified in SQL). `private` is not an exposed schema |
| `worker_process_due_transitions`, `worker_process_due_sandboxes`, `worker_list_expired_anonymous_users`, `worker_record_anonymous_user_deleted`, `worker_list_stale_staging_objects`, `worker_list_orphan_media_objects`, `worker_claim_ai_jobs`, `worker_ai_reserve`, `worker_keepalive`, `worker_finalize_precheck`, `worker_finalize_media_asset`, `worker_audit_source_fetch` | public | – | – | grant | Migration 0030. Thin `SECURITY DEFINER` wrappers (`search_path = ''`) that the Edge Functions call because `supabase.rpc()` resolves names in `public` only and `service_role` has no `USAGE` on `private` or `app`. Each has the same parameters and return type as its target (`private.*` above, `app.keepalive`) and calls only that target; the first statement refuses any request whose JWT `role` claim is not `service_role` (`TT_FORBIDDEN`, reason `worker_only`). `worker_audit_source_fetch` is not a passthrough to `app.audit`: fixed action prefix `source_metadata.`, target type `source_cards`, actor kind `system`, allow-listed outcome (`network_error`) and metadata keys, at most 1024 characters |

### (c) Storage upload policy and the capsule lifecycle

| State of the capsule | `add_contribution` | Staging INSERT (`app.staging_upload_allowed`) | `finalize-media` / `finalize_media_asset` |
|---|---|---|---|
| DRAFT | rejected (not FILLING) | denied (not FILLING) | rejected |
| FILLING before the Sealing_Deadline, caller is owner or Accepted_Member | allowed | allowed (up to 20 staged objects per capsule and user) | allowed |
| FILLING at or after the Sealing_Deadline (not yet persisted) | rejected (Effective_Status is SEALED or CANCELLED) | denied (same function) | rejected (re-checked in SQL after processing) |
| SEALED, OPENED, CANCELLED | rejected | denied | rejected |
| Non-member, Invitee, Admin, anonymous, sandbox capsule | rejected | denied | rejected |

All three paths call `app.capsule_state`, so a change in the lifecycle rule cannot make them disagree; the pgTAP storage test (Req 23.48) checks each row of this table. Clients have no UPDATE, DELETE, or SELECT policy on `capsule-staging` or `capsule-media`.

### (d) Environment variables and where each lives

| Variable | Used by | Location | Reaches a client? |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Next.js app (browser, server, proxy) | `.env.local` (local, git-ignored), hosting build and runtime environment; placeholder in `.env.example` | Yes, by design (public) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Next.js app (browser, server, proxy) | same | Yes, by design; it grants only what RLS allows |
| `NEXT_PUBLIC_SITE_URL` | Next.js app (`generateMetadata`, Open Graph `og:url`, auth redirect URLs) | same | Yes |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (added later) | `TurnstileWidget.tsx` | same | Yes, by design (public site key) |
| Turnstile **secret key** | Supabase Auth | Supabase dashboard Auth settings only (and an owner-approved isolated test environment's Auth config with Cloudflare's dummy secret, DEFERRED, none exists) | **No**; not in the repository, bundle, or functions |
| `SUPABASE_SERVICE_ROLE_KEY` | Edge Functions (`fetch-source-metadata`, `ai-worker`, `due-worker`, `finalize-media`, `media-url`, `keepalive`) | Supabase function runtime (platform-provided) | **No** |
| `WORKER_SECRET` | `due-worker`, `ai-worker` | Supabase function secrets, GitHub Actions secret | **No** |
| `KEEPALIVE_SECRET` | `keepalive` | Supabase function secrets, GitHub Actions secret | **No** |
| `AI_ENABLED`, `AI_PROVIDER`, `AI_MODEL`, `AI_MODEL_FALLBACK`, `AI_ALLOWS_PRIVATE_CONTENT`, `AI_DAILY_LIMIT_GLOBAL`, `AI_DAILY_LIMIT_PER_USER`, `AI_PROMPT_VERSION` | `ai-worker` | Supabase function secrets | **No** (configuration only; kept server-side so the provider choice and limits are not exposed) |
| `AI_PROVIDER_API_KEY` (Gemini key) | `ai-worker`; owner's local `scripts/seed-demo-ai.ts` | Supabase function secret; owner's local environment, never committed | **No** |
| `METADATA_DOH_URL` | `fetch-source-metadata` | Supabase function secrets | No |
| `SUPABASE_ACCESS_TOKEN`, DB password | Not used by this project: the Supabase CLI and direct database connections are never used (Supabase MCP only, with its own authentication outside the repository) | Nowhere in the repository | No; no CI job may define them |

The Next.js server (Server Components, Server Actions, Route Handlers, `proxy.ts`) receives only the `NEXT_PUBLIC_*` values above and the user's own session cookies. None of the **No** rows is ever set in the hosting environment of the Next.js app.

Enforcement: `scripts/check-secrets-in-bundle.ts` scans `.next/static/**` (client bundle) and the server output under `.next/server/**` and fails CI on the service-role key pattern, any `WORKER_SECRET`, `KEEPALIVE_SECRET`, `AI_PROVIDER_API_KEY`, or Turnstile secret value, or a JWT whose role claim is `service_role`; `scripts/check-next-config.ts` fails if any `NEXT_PUBLIC_*` variable name contains `SECRET`, `SERVICE`, `PRIVATE`, or `KEY` other than the two public keys above; `.gitignore` lists `.env`, `.env.local`, and `.next/`.

### (e) The Admin exception creates no general access to sealed content

1. No Admin-specific RLS policy or privilege exists on `capsule_contributions`, `contribution_payloads`, `media_assets`, or Contribution-parent `source_cards` (RLS matrix note; pgTAP checks `pg_policies` and privileges).
2. `app.can_read_payload` has no Admin clause and returns false for everyone while the capsule is effectively SEALED.
3. `admin_get_report_target` never returns Contribution content; it redirects to the inspect function.
4. `admin_inspect_reported_contribution` selects by the report's own target id, so another Contribution or the whole capsule cannot be requested; it requires an OPEN report and a reason, writes the audit entry before returning content, and has no write path.
5. `admin_authorize_media_view` extends the same rule to images and is audited separately.
6. `admin_moderate` changes only `moderation_state` and the report status; it cannot read the payload for display and cannot touch `opens_at`, votes, requests, or the roster (Req 19.15).
7. Property 43 and Req 23.44 tests cover each rejection path and the single audit row.

### Gaps found and fixed while verifying

- The earlier RLS matrix and `can_read_payload` text gave Admins report-target reads of non-SEALED content and "report target" rows on Contribution tables. Replaced with "RPC only" and the dedicated function.
- The earlier `register_media_asset` RPC let the client create media rows after a direct upload. Replaced by the staging policy, `finalize-media`, and the service-only `private.finalize_media_asset`.
- Anonymous demo identities had no `profiles` row, but sandbox rows reference `profiles`. Added the `demo_operator` profile kind created by `demo_start` and removed by the Auth user cascade.
- The `media-url` check previously named an `app.*` function that a user-scoped client cannot call; it now uses an RLS-filtered `SELECT` and the audited `admin_authorize_media_view` RPC.
- Requirement 2.23 was amended by owner decision OD9 (option A): password sign-in carries a Turnstile token because Supabase's CAPTCHA switch is project-wide. The CI matrix is outstanding (L6).
- The AI section previously gated only on consent; it now gates on the provider's `allows_private_content` first, before any usage reservation or provider call.
- The route list previously used `/annual/[year]` and `/demo/sandbox`; both now follow Requirement 1.13.
- The previous document described pg_cron as an optional supplement and a Docker-less test project; both are removed.
- Owner decision of 2026-11-17: the frontend moved from Expo / React Native Web (`web.output = "single"`, SPA fallback files, `write-web-meta.ts`, `check-expo-config.ts`, Jest with `jest-expo`) to Next.js 16.4.6 App Router on the Node server runtime (`proxy.ts` with `@supabase/ssr`, Server Components, `generateMetadata`, Tailwind CSS 4 with generated token CSS, next-themes, `next/font/local`, Vitest, `check-next-config.ts`, bundle scan over `.next/`). Route paths, backend design, S1 to S4 decisions, and correctness properties are unchanged except the wording of Property 42 (`validateEnv`, proxy skip).

## References

- Next.js Proxy (formerly Middleware): <https://nextjs.org/docs/app/getting-started/proxy>, <https://nextjs.org/docs/messages/middleware-to-proxy>
- Supabase server-side client for SSR frameworks (`@supabase/ssr`): <https://github.com/supabase/supabase/blob/master/apps/docs/content/guides/auth/server-side/creating-a-client.mdx>, <https://github.com/supabase/server/blob/main/docs/ssr-frameworks.md>
- Decision history (Expo evaluated, postponed 2026-11-17): Expo SDK 58 release notes <https://expo.dev/changelog/sdk-58>; Expo static rendering <https://docs.expo.dev/router/web/static-rendering/>
- Supabase Edge Functions limits: <https://supabase.com/docs/guides/functions/limits>
- Supabase Edge Functions SMTP example (raw TCP use): <https://github.com/supabase/supabase/blob/master/examples/edge-functions/supabase/functions/send-email-smtp/README.md>
- Supabase connect to Postgres from Edge Functions: <https://supabase.com/docs/guides/functions/connect-to-postgres>
- Supabase anonymous sign-ins: <https://supabase.com/docs/guides/auth/auth-anonymous>
- Supabase security of anonymous sign-ins: <https://supabase.com/kb/troubleshooting/security-of-anonymous-sign-ins-iOrGCL>
- Supabase Auth CAPTCHA protection: <https://supabase.com/docs/guides/auth/auth-captcha>
- Cloudflare Turnstile testing keys: <https://developers.cloudflare.com/turnstile/troubleshooting/testing/>
- Gemini API models and free-tier summaries: <https://ai.google.dev/gemini-api/docs/models>, <https://apidog.com/blog/gemini-api-free-tier/>, <https://www.aifreeapi.com/en/posts/google-gemini-api-free-tier>
- Supabase Storage delete objects: <https://supabase.com/docs/guides/storage/management/delete-objects>
- Product references in `THENTIDE_PRODUCT_SPEC.md` §24 (Kiroween rules, GitHub Actions schedules, Supabase pausing, Vercel terms).

Content from external sources was rephrased for compliance with licensing restrictions.
