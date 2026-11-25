# Environment (task 1.1)

> **SUPERSEDED 2026-11-18: Docker/local-stack run types are not permitted; kept as history.** Any statement below that delegates a run to CI, a Docker runner, `supabase start` or `supabase functions serve` no longer applies. Local and CI Edge Runtime runs are not available. The only remaining validation is an owner-approved hosted probe (S1, S3) or an owner-approved isolated test strategy or hosted verification (S2). All stay DEFERRED and are never reported as passed (Requirement 23.50).

Collected with version commands only. No live Supabase project was contacted.

| Tool | Result |
|---|---|
| OS | Microsoft Windows 11 Pro, NT 10.0.26300.0 (PowerShell) |
| Node | v26.13.0 |
| npm | 11.20.0 |
| pnpm | 12.16.1 |
| git | 2.56.0.windows.3 (branch `master`, no commits yet) |
| Supabase CLI | 3.2.0 |
| Docker | not installed (not on PATH) |
| Deno | not installed (not on PATH) |

## Consequences for the spikes
- No Docker: `supabase start`, `supabase functions serve`, pgTAP and Jest integration tests cannot run locally. S1 (local run), S2 and DB tests were then reported "delegated to CI"; SUPERSEDED 2026-11-18: Docker/CI runs are not permitted, they are DEFERRED.
- No Deno: Edge Function Deno tests cannot run locally. S1 and S3 probes need Deno in CI or an installed Deno.
- Node 26.13.0 meets the Expo requirement (22.13+, 24.3+, or 26+).

## Repository state
- `.gitignore`: `.env` (line 69) and `.env.*` with `!.env.example` cover `.env.local`; `.kiro` is not ignored (`git check-ignore` confirms `.env` and `.env.local` ignored, `.kiro` not).
- `.env.local` is not tracked (the repository has no commits; `git ls-files` is empty).
- `supabase/` contained `config.toml`, `.gitignore`, `.temp/` (CLI link metadata) when this file was written (historical). `config.toml` has since been removed; `.temp/` is optional CLI link metadata kept only as an optional cross-check. The Supabase CLI (installed, 3.2.0) is never used in this project; the Supabase MCP is the only route (owner decision 2026-11-18).
