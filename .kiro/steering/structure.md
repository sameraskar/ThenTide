# ThenTide: repository structure steering

Documentation only. Planned layout from `design.md` ("Repository structure"), updated for the Next.js web MVP (ADR `docs/decisions/0001-nextjs-web-mvp.md`). Most of it does not exist yet.

```text
README.md  THENTIDE_PRODUCT_SPEC.md  KIRO_START_PROMPT.md
package.json  pnpm-lock.yaml  .npmrc  tsconfig.json
next.config.ts  postcss.config.mjs  eslint.config.mjs  vitest.config.ts
proxy.ts                     # root Proxy: Supabase session refresh (getClaims), protected-path redirects
.env.example                 # NEXT_PUBLIC_* placeholders only
.kiro/  steering/  specs/thentide-mvp/  settings/
app/                         # App Router: route groups, layouts, pages, metadata
src/
  config/  domain/  features/  components/  theme/  lib/  hooks/
  domain/      pure TS, framework-independent: dates, contract, capsule, vote, timeline, validation, permissions
  features/    one folder per product area, each with errors.ts
  components/  ui/ (primitives)  shell/ (bottom nav, sidebar, page frame)
  theme/       tokens.ts (single source of truth), generated tokens.css
  lib/         supabase/client.ts (browser), supabase/server.ts (next/headers cookies), supabase/proxy.ts
assets/  fonts/ (with OFL licences)  images/  design/
supabase/
  hosted-project.json  migrations/ (README.md; no approvals file)  seed/  tests/database/ (pgTAP files for DEFERRED DB tests; not executed)
  functions/  _shared/  fetch-source-metadata/  ai-worker/  due-worker/  keepalive/  media-url/  finalize-media/
tests/  integration/ (DEFERRED; no DB test environment, no local Supabase/Docker)
scripts/  db-target-guard.ts  check-tokens.ts  check-lockfiles.ts ...
docs/  spikes/ (spike outcomes, environment.md)  decisions/ (ADRs)
.github/workflows/  ci.yml (no db-tests job, no Docker)  supabase-keepalive.yml  process-due-actions.yml
.next/                       # build output, gitignored
```

## Layering
1. Pages and layouts in `app/` only compose. 2. `src/features/*` hold hooks, components, API wrappers. 3. `src/domain/*` is pure TS, imports no React, Next.js, DOM/browser API or Supabase client, and is the main property-test target and the code a future native client reuses. 4. `src/lib` wraps supabase-js with typed RPC wrappers. 5. The backend owns every decision.

## Rules
- `.kiro` is never gitignored. `.gitignore` lists `.env`, `.env.local` and `.next/`.
- No hard-coded colors, fonts or radii outside `src/theme`.
- No React Native, Expo, React Native Web or Expo Router dependency; no monorepo now.
