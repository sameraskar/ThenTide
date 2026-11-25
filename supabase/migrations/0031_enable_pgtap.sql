-- Purpose: Enable the pgTAP extension so the authored database test suites in supabase/tests/database can be executed (Requirement 23.50 test strategy; owner decision 2026-11-23).
-- Requirements: 23.16, 23.50
-- Rollback: drop extension if exists pgtap;

-- Review notes:
--  * Supabase's recommended form: the extension lives in schema extensions (like pgcrypto and uuid-ossp), not public, so its many test functions are not exposed through PostgREST.
--  * No grant is added. Test suites run as the migration role (postgres); 0001 revoked the implicit PUBLIC EXECUTE on functions created by postgres, so API roles get no access to pgTAP functions.
--  * Additive only; no table, data or privilege of the application is changed.

create extension if not exists pgtap with schema extensions;