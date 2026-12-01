# ThenTide

**What we thought. What happened. What remains.**

ThenTide is a time-based social archive. People often record memories, expectations, and beliefs only in hindsight, after outcomes are already known. ThenTide preserves what people experienced, thought, expected, and felt in the moment, keeps those records cryptographically and logically sealed until a fixed opening time, and reveals them alongside later evidence, other perspectives, and present-day reflections.

Built for Kiroween 2026.

---

## Core concepts

- **Personal Capsules:** Individual time capsules (`PRIVATE` or `PUBLIC_ON_OPENING`) with a configurable filling window (`P7D` or `P30D`) and opening horizon (`P30D`, `P6M`, `P1Y`, `P3Y`, or `P5Y`). Once sealed, contributions are locked until the opening timestamp.
- **Group Capsules:** Collaborative capsules governed by an immutable **Contract Version** that fixes visibility, allowed contribution types, filling window, sealing deadline, and opening horizon. Invited members accept terms before joining the roster, roster membership snapshots freeze at sealing, and early opening requires unanimous member voting.
- **Event Rooms:** Shared public rooms anchored to real-world events and structured into derived phases (`BEFORE`, `DURING`, `AFTER`). Participants contribute expectations, live experiences, and post-event reflections, optionally backed by **Source Cards**.
- **Timeline:** Chronological feed and capsule views that enforce the sealed barrier before opening and present Then-vs-Now comparisons once opened.
- **Showcase:** A read-only public exhibition at `/demo/showcase` illustrating sealed vs. opened capsule snapshots, public event records, and Then-vs-Now views without requiring an account.
- **Interactive Demo Sandbox:** An isolated, temporary 24-hour sandbox started from `/demo` using an anonymous session. Each sandbox clones template data with its own **Demo Clock** so visitors can fast-forward time, test lifecycle transitions, simulate persona invitations/votes, or reset to the template baseline.

---

## Privacy and sealed-content model

- **Database-enforced rules:** Lifecycle transitions, visibility boundaries, and immutability rules are enforced inside PostgreSQL rather than trusted to client checks.
- **Layered access control:** Client-accessible tables in `public` enforce Row Level Security (RLS), with column-level `SELECT` grants on most tables to uphold least privilege. Internal operational tables in restricted schemas (such as `private`) are excluded from the Data API and protected through schema and table privileges.
- **RPC write boundary:** Client mutations execute exclusively through `SECURITY DEFINER` RPCs pinned with `SET search_path = ''`.
- **Sealed barrier:** Capsule state is derived from the database clock (`now()`, or sandbox `clock_at` inside a demo sandbox). Sealed payloads stay unreadable to everyone—including owners, group members, admins, and background workers—until the opening time arrives.

---

## Architecture and tech stack

| Layer | Technology |
|---|---|
| Web app | Next.js **16.4.6** (App Router, standard Node.js runtime via `next build` / `next start`; no static export) |
| UI & styling | React **19.3.1**, TypeScript **6.0.3** (strict), Tailwind CSS **4.3.5** (`@tailwindcss/postcss`), `next-themes` **0.4.6**, `lucide-react` **1.74.0** |
| Backend | Supabase (PostgreSQL 17, Auth, Storage, Realtime, Deno Edge Functions) via `@supabase/supabase-js` **2.119.0** and `@supabase/ssr` **0.12.7** |
| Testing & lint | Vitest **5.1.0** (`domain` and `ui` projects), `fast-check` **4.10.2**, Testing Library, ESLint **9.39.5** (`eslint-config-next`, `typescript-eslint`), pgTAP |

All dependencies use pinned versions (`save-exact=true` in `.npmrc`) with `pnpm-lock.yaml` as the single lockfile.

### Repository layout

- `app/` — Next.js App Router pages, route groups (`(public)`, `(auth)`, `(app)`), and layouts.
- `src/features/` — Feature modules (UI components, hooks, and Supabase API wrappers).
- `src/domain/` — Pure TypeScript domain logic (dates, contracts, lifecycle states, validation, permissions, SSRF classification, and property tests) isolated from React, Next.js, and Supabase SDK imports.
- `src/lib/` — Browser/server Supabase client helpers and error mapping.
- `proxy.ts` — Request proxy refreshing auth claims and redirecting unauthenticated requests on protected routes to `/sign-in?next=<path>`.
- `supabase/migrations/` — Version-controlled SQL migrations (`0001` to `0050`).
- `supabase/functions/` — Deno Edge Functions (`due-worker`, `keepalive`, `ai-worker`, `fetch-source-metadata`, `finalize-media`, `media-url`).
- `supabase/seed/` — Canonical events, showcase, and demo template SQL seed scripts.
- `supabase/tests/database/` — 31 pgTAP database test suites.
- `scripts/` — Static hygiene, design token, bundle secret scanning, and migration preflight scripts.
- `assets/` — Design screen concepts and self-hosted static font files.

For the frontend runtime decision record, see [`docs/decisions/0001-nextjs-web-mvp.md`](./docs/decisions/0001-nextjs-web-mvp.md).

---

## Setup and development

### Prerequisites

- **Node.js:** `^22.18.0 || ^24.3.0 || ^26.0.0` (scripts run directly via Node type stripping)
- **Package manager:** `pnpm` **12.16.1** (do not use `npm` or `yarn`)
- **Supabase project:** Hosted Supabase project (no local Docker, PostgreSQL, or local Supabase stack required)

### Installation and environment configuration

```bash
pnpm install
cp .env.example .env.local
```

Populate `.env.local` using public configuration values only (see [`.env.example`](./.env.example)):

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Hosted Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable (anon) key |
| `NEXT_PUBLIC_SITE_URL` | Application origin (`http://localhost:3000` locally, or deployed URL) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile **site** key. Auth forms and demo sandbox start fail closed (`"CAPTCHA is not configured"`) when omitted. |

Never place server-only credentials (Supabase service-role keys, Turnstile secret keys, AI API keys, or worker secrets) into `.env.local` or any `NEXT_PUBLIC_*` variable; they belong strictly in Supabase or GitHub repository secrets. Real `.env.*` files are excluded by `.gitignore`.

### Commands

| Command | Purpose |
|---|---|
| `pnpm dev` | Start the Next.js development server |
| `pnpm build` | Create the Next.js production build |
| `pnpm start` | Serve the production build |
| `pnpm test` | Run all Vitest suites (`domain` and `ui`) |
| `pnpm test:domain` / `pnpm test:ui` | Run pure TypeScript tests / jsdom UI component tests |
| `pnpm test:property` | Run `fast-check` property-based tests |
| `pnpm test:scripts` | Run repository script self-tests and lint-rule checks |
| `pnpm check` | Verify lockfile, Next.js config, no-native-deps, brand literals, design tokens, and theme CSS |
| `pnpm lint` / `pnpm typecheck` | Run ESLint / Next.js route typegen and strict `tsc --noEmit` |
| `pnpm check:secrets-in-bundle` | Scan the `.next/` build output for accidental secret exposure |
| `pnpm db:migrations:check` | Validate migration numbering, naming, and header metadata locally |
| `pnpm db:preflight --project-id <ref> --migration <file>` | Run local migration preflight checks |

### Database migrations and seeds

Migrations `0001` through `0050` in [`supabase/migrations/`](./supabase/migrations/) define all schemas, enums, RLS policies, triggers, and RPCs. Seed scripts in [`supabase/seed/`](./supabase/seed/) provision:

- `events.sql` — 5 canonical upcoming public events
- `showcase.sql` — 3 showcase personas, sealed/opened showcase capsules, contributions, and a Then-vs-Now presentation
- `template.sql` — the `thentide-v1` sandbox template used by `demo_start()`

---

## Using the demo modes

Both demo experiences are accessible from `/demo`:

1. **Showcase Mode (`/demo/showcase`):** Read-only public walkthrough comparing sealed before-opening capsules, opened group/annual capsules, Event Room records, and Then-vs-Now presentations with zero sign-up required.
2. **Interactive Sandbox Mode (`/demo` → Mode 2):** Complete the Turnstile challenge to launch a private anonymous sandbox session at `/demo/session/<id>`. Use the header **Sandbox Controls** to advance the **Demo Clock**, simulate demo persona invitation acceptances and early-opening votes, or reset the sandbox back to its template baseline. Sandboxes expire automatically after 24 hours (capped at 1 active sandbox per session and 200 active sandboxes platform-wide).

**Known MVP limitation (early-opening votes in the sandbox):** the sandbox operator cannot cast their own early-opening vote in the sandbox. The sandbox pages have no vote control for the operator, and the voting RPC accepts registered (non-anonymous) users only. The demo template therefore records the requester's (operator's) acceptance, and the operator completes the unanimous decision by simulating the remaining persona vote. Sandboxes started before that template row existed keep a request that cannot reach unanimity; use **Reset Sandbox** to start from the current template. Registered users vote normally on their own group capsules.

---

## Kiro spec-driven workflow and competition evidence

ThenTide was planned and structured using Kiro's spec-driven workflow—establishing formal EARS requirements, architectural design, RLS matrices, steering conventions, and a task-by-task implementation plan prior to and alongside implementation.

The full `.kiro/` directory is preserved in version control as Kiroween 2026 competition evidence:

- **Specification ([`.kiro/specs/thentide-mvp/`](./.kiro/specs/thentide-mvp/)):**
  - [`requirements.md`](./.kiro/specs/thentide-mvp/requirements.md) — 28 requirements using EARS acceptance criteria
  - [`design.md`](./.kiro/specs/thentide-mvp/design.md) — architecture, data model, RLS matrix, function registry, correctness properties, and decision register
  - [`tasks.md`](./.kiro/specs/thentide-mvp/tasks.md) — implementation milestones (`M0`–`M18`) and task status notes
- **Steering ([`.kiro/steering/`](./.kiro/steering/)):**
  - [`product.md`](./.kiro/steering/product.md), [`tech.md`](./.kiro/steering/tech.md), [`structure.md`](./.kiro/steering/structure.md), and [`design-system.md`](./.kiro/steering/design-system.md)
- **Settings:** `.kiro/settings/mcp.json`

---

## Current implementation and deployment status

- **Database:** Migrations `0001`–`0050` are applied to the hosted Supabase project (`yozyuwvodwltxbzujofh`), with canonical events, showcase records, and the `thentide-v1` demo template seeded.
- **Verification results:**
  - **Domain unit & property tests:** 69 suites, 830 passed (`pnpm test:domain`)
  - **UI component tests:** 19 suites, 99 passed (`pnpm test:ui`)
  - **Database pgTAP tests:** DEFERRED, not run. The local environment lacks Docker, and no isolated database test environment is currently available. The SQL test suites remain in `supabase/tests/database/`; no database-test pass result is claimed. See [`docs/test-runs/database-tests.md`](./docs/test-runs/database-tests.md).
  - **Static & build checks:** `pnpm typecheck`, `pnpm lint`, `pnpm check`, `pnpm check:secrets-in-bundle`, `pnpm db:migrations:check`, and `pnpm build` passed
- **Deployment & runtime status:**
  - **Vercel hosting:** Live in production at https://thentide.vercel.app.
  - **Scheduled workflows:** GitHub Actions workflows in [`.github/workflows/process-due-actions.yml`](./.github/workflows/process-due-actions.yml) and [`.github/workflows/supabase-keepalive.yml`](./.github/workflows/supabase-keepalive.yml) support due-action processing and project keepalive. Capsule opening does not depend on them: it is enforced by the database clock inside PostgreSQL, so sealed capsules open automatically when their opening time arrives.
  - **Feature flags:** AI processing, media uploads, and external URL fetching remain disabled (`AI_ENABLED=false`, `MEDIA_UPLOADS_ENABLED=false`, `EXTERNAL_FETCH_ENABLED=false`).

---

## Documentation and assets

- [`docs/decisions/`](./docs/decisions/) — Architecture decision records
- [`docs/spikes/`](./docs/spikes/) — Technical risk spike reports (SSRF pinning, Turnstile CAPTCHA, image decoding, Gemini model check)
- [`docs/manual-flows.md`](./docs/manual-flows.md) — Manual QA checklist for core user journeys
- [`assets/design/`](./assets/design/) — Mobile concept art and screen crops

---

## License

- **Application source code:** Licensed under the [MIT License](./LICENSE).
- **Bundled fonts:** Self-hosted static TTF files in [`assets/fonts/`](./assets/fonts/) (Newsreader, Source Sans 3, and IBM Plex Mono) are licensed under the SIL Open Font License 1.1 (`OFL.txt` included in each font directory; see [`assets/fonts/README.md`](./assets/fonts/README.md)).
