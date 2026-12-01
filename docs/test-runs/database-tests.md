# Database test status

**Status: DEFERRED, not run.**

The pgTAP suites in `supabase/tests/database/` have not been executed as part of the current verification. The local development environment lacks Docker, and this project does not currently have an isolated database test environment available.

The suites are retained in the repository as authored database-level checks. They are not evidence of a passing database test run. No claim is made that the database test suite passed.

## Why execution is deferred

- The documented local database test workflow depends on Docker, which is unavailable in the local environment.
- The hosted Supabase project is the live application database, not a disposable test target. The database suites must not be run against production or the live hosted project.
- No separate disposable Supabase test project has been provisioned and approved for this purpose.

## What has been verified separately

Application-level Vitest suites, static checks, type checking, build checks, migration review, and read-only hosted-project inspections are separate verification activities. They do not substitute for executing the pgTAP database suites.

## Revisit criteria

Resume database test execution only when an isolated, disposable database test environment and a safe execution procedure are available. Until then, report pgTAP execution as **DEFERRED (not run)**, never as passed.
