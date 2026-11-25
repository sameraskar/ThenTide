-- Purpose: Immutability and integrity triggers as specified in design.md ("Immutability and integrity triggers", "Data scopes"): app.guard_sealed_capsule, app.guard_contract_version_immutable, app.guard_append_only, app.guard_eor_row, app.guard_capsule_lifecycle, app.payload_hash, app.assert_same_scope, app.block_frozen_demo_writes and app.media_limit, plus (remediation A3, A4) app.guard_roster_insert and app.guard_reflection_state, and (remediation A1) app.assert_roster_complete behind three deferred constraint triggers, with the CREATE TRIGGER statements that attach them to the tables created by 0002 and 0003. Also creates the unforgeable, transaction-scoped exception capability that the triggers honour (remediation A2): private.exception_tokens, private.enable_exception, private.disable_exception, private.exception_active.
-- Requirements: 3.9, 3.10, 3.11, 4.5, 4.7, 5.15, 5.16, 5.20, 6.13, 6.15, 7.20, 7.28, 13.11, 13.13, 20.4, 20.21, 27.33 (also 7.26, 23.13 through the rules the triggers implement).
-- Rollback: additive only. Drop the 46 triggers (43 BEFORE triggers and the three tt50 deferred constraint triggers), the twelve app trigger functions (the eleven guard functions and app.assert_roster_complete), then the three private functions and the private table (commented script at the end of this file). No existing table, column, grant or policy is changed, so the rollback loses no data (the token table holds only transient rows).
--
-- Review notes (read before approving):
--  * Depends on 0001 (applied: app.fail, enums, schemas app and private), 0002 and 0003 (tables) and 0004 (app.capsule_state, app.capsule_state_t). It also depends
--    at run time on 0005 (app.owns_active_sandbox, called by private.enable_exception; a plpgsql body is not resolved at CREATE, so the file would load without 0005 but the
--    enabling function would fail), so the order 0005 then 0006 is mandatory. 0005 itself is unchanged and does not depend on this file.
--    No extension is added or used (sha256() is built in since PostgreSQL 11; xid8 and pg_snapshot_xmin() since PostgreSQL 13). pg_net, pg_cron and pgtap are not used.
--    No client write grant is created: every function below is revoked from public, anon and authenticated (the three private functions and the private table also
--    from service_role), and a trigger needs no EXECUTE grant to fire (it is checked only at CREATE TRIGGER).
--  * Execution role: must run as postgres (the first statement stops the migration otherwise), like 0001 and 0004.
--  * All twelve app trigger functions (the eleven guards plus app.assert_roster_complete, remediation A1) are SECURITY DEFINER with "set search_path = ''" and fully qualified references. The design does not say definer or invoker for trigger
--    functions; definer is chosen because they read public.capsules, public.capsule_contributions and public.early_open_requests (RLS on, no policy) and call
--    app.capsule_state and app.fail, which a writing role such as service_role cannot reach (no USAGE on schema app). Without it a trigger would answer with a
--    permission error instead of the TT_* code. The functions are listed in the design registry ("Trigger functions ... no EXECUTE grant to any API role").
--  * Errors go through app.fail with the design's codes: TT_CAPSULE_SEALED (3.11), TT_CAPSULE_SEALED_DATES (3.9), TT_DEADLINE_IMMUTABLE (5.16), TT_DEMO_READ_ONLY (20.4),
--    TT_MEDIA_LIMIT (4.7), TT_REQUEST_CLOSED (7.27), TT_STATE (illegal status transition), TT_VALIDATION (opens_at > sealed_at, 3.10). The design has no dedicated code for
--    immutable contract versions, append-only rows, protected early-open request fields or scope mismatch; these use TT_FORBIDDEN with a detail { "reason": ... }.
--    No new code is invented, so the client error catalogue needs no change.
--  * Trigger names are unique across the schema and fire in name order for the same event: tt10_*_frozen_demo, tt20_*_same_scope, tt30_* (sealed, immutable,
--    append_only, eor_row, lifecycle, roster insert, reflection state), tt40_* (payload hash, media limit), tt50_* (AFTER, DEFERRABLE INITIALLY DEFERRED constraint triggers:
--    roster completeness at commit). The 43 triggers tt10 to tt40 are BEFORE row triggers; the three tt50 triggers are the only constraint triggers.
--
-- EXCEPTION CAPABILITY (remediation A2; PROMINENT). Replaces the earlier custom settings app.demo_seed, app.sandbox_purge, app.sandbox_clone and app.eor_approval.
--  * Threat model. (1) A client that reaches SQL only through PostgREST (RPCs and table reads) cannot issue SET or SET LOCAL and cannot call set_config directly:
--    only functions exposed as RPCs run, and no RPC sets a setting. (2) A caller that CAN run arbitrary SQL as a low-privilege role (a future bug, an RPC with dynamic
--    SQL, a compromised function) can run set_config('app.anything', ..., true) or SET LOCAL on any custom setting, because every role may set every custom setting.
--    A trigger that trusted such a setting would let that caller skip the sealed barrier, append-only, frozen-demo and early-open date guards. Settings are therefore
--    not used at all any more: setting them is inert.
--  * Mechanism. A token is a ROW in private.exception_tokens (xid8, kind, scope), keyed by the transaction id pg_current_xact_id(). Only private.enable_exception can
--    insert it; the table has RLS enabled with no policy and no privilege for public, anon, authenticated or service_role, so the caller cannot insert, read or
--    modify it, and a set_config value is not consulted. Triggers ask private.exception_active(kind, scope), which is true only if a row with the CURRENT transaction id,
--    exactly that kind and exactly that scope exists. Why this cannot be forged by a caller who can only set custom settings: the proof of an internal operation is a row
--    in a table that caller cannot write, not a value the caller could guess, replay or copy; nothing the caller can set or compute creates the row. Transaction id
--    xid8 is never reused (it carries the epoch), so a row left by another transaction can never match a later one; a rolled-back transaction (or savepoint) takes its
--    rows with it; nothing survives on a pooled connection because no session state is involved.
--  * Who may enable (validation happens BEFORE the row is written; on failure private.enable_exception raises TT_FORBIDDEN, reason exception_not_permitted, and stores
--    nothing). Kind demo_seed (scope null): session_user is postgres or supabase_admin (a migration session; PostgREST sessions are authenticator). Kind sandbox_clone
--    (scope = sandbox id): app.owns_active_sandbox(sandbox) (the calling operator owns the unexpired sandbox). Kind sandbox_purge (scope = sandbox id): see "SANDBOX PURGE GATE" below (the
--    sandbox must exist, the request JWT role must be service_role and the sandbox must have expired or been retired; no other caller). Kind eor_approval (scope = early_open_requests
--    id): the request exists and is PENDING or APPROVED, its capsule is a group capsule, and either the capsule is a sandbox capsule owned by the calling operator
--    (demo_simulate_vote) or the capsule is not demo and auth.uid() is a capsule_members row of it (the voting member). The trigger still checks that the request belongs
--    to the capsule being updated, is PENDING or APPROVED and proposes exactly the new opens_at.
--  * Scope. The token carries one kind and one scope id (a sandbox id or a request id): a clone token for sandbox A does not allow rows of sandbox B, a purge token does
--    not allow a clone, an eor_approval token for request R does not allow another request. Lifetime: the rest of the transaction, or until
--    private.disable_exception(kind, scope) (the RPC should call it right after the privileged statements). Rows of finished transactions are removed on each
--    enable call (xid below pg_snapshot_xmin), so the table stays tiny.
--  * Which later RPC calls what (no EXECUTE for any API role; the callers are SECURITY DEFINER functions owned by postgres, whose own EXECUTE is granted to the API):
--      demo_start and demo_reset: private.enable_exception('sandbox_clone', sandbox_id) before the clone insert, private.disable_exception(...) after. They can NOT
--        enable sandbox_purge when invoked by a demo operator (A2-final): deleting a caller's sandbox rows must run through the service-role worker path (see below).
--        Since 2026-11-22 (KH-2..KH-4) they RETIRE the old sandbox (UPDATE retired_at) and clone into a new one; the worker deletes retired and expired rows;
--      private.process_due_sandboxes (Due_Worker, service_role only; NOT YET WRITTEN): private.enable_exception('sandbox_purge', sandbox_id) per expired sandbox, inside
--        the per-sandbox subtransaction, before the delete (the only accepted caller);
--      the vote RPC and demo_simulate_vote: private.enable_exception('eor_approval', request_id) before the capsule UPDATE that sets opens_at;
--      seed migrations (showcase, template data): private.enable_exception('demo_seed') as postgres, once, at the top of the transaction.
--  * Residual risks. (a) A superuser, or the owner postgres running arbitrary SQL, can call private.enable_exception or write the table directly: owner privilege is
--    outside the model and also bypasses every trigger by dropping it. (b) A SECURITY DEFINER RPC that calls private.enable_exception and then runs caller-controlled
--    SQL would hand the token to the caller: the RPCs must enable, run fixed statements, and disable. (c) auth.uid() inside the enabling function comes from the request
--    JWT claims setting that PostgREST sets per request; a caller with arbitrary SQL could forge it, but that caller already needs EXECUTE on a function that calls the
--    enabling function, which no API role has. (d) The token lasts for the rest of the transaction unless disabled. (e) The demo_seed rule names two session users; a
--    different migration session user would be refused and the seed would stop with TT_FORBIDDEN (to confirm with the owner). (f) The eor_approval validation trusts that
--    the voting RPC has already counted the votes; the trigger only ties the date change to a valid request of the same capsule. (g) The purge gate reads the role claim
--    through auth.jwt(); like auth.uid() in (c), the claim is a session setting, so a caller with arbitrary SQL could set it, but such a caller has no EXECUTE on this function.
--    (h) There is no purge owner branch (A2-final): a demo operator cannot obtain the purge token for any sandbox. (i) The purge worker branch has no caller yet.
--
-- SANDBOX PURGE GATE (remediation A2-final; owner decision (final): "Sandbox purge: trusted internal worker only").
--  * Previous rules (REMOVED): first, any caller (with or without identity) for an expired sandbox; then (A2b) the sandbox owner for an active or expired sandbox, kept for
--    demo_reset and demo_start. The owner branch is now deleted as well.
--  * Rule now (all in private.enable_exception, evaluated before any row is written; failure raises TT_FORBIDDEN, reason exception_not_permitted, kind sandbox_purge, and
--    stores nothing). The ONLY accepted caller is the trusted worker: the scope is non-null AND names an existing public.demo_sandboxes row AND
--    coalesce(auth.jwt() ->> 'role', '') = 'service_role' AND (that row has expires_at <= now() (real clock) OR retired_at is not null; Remediation 2026-11-22 KH-2/KH-4). auth.jwt() reads the request.jwt.claims setting that
--    PostgREST fills per request from the signed JWT, the same source the 0001 and 0004 code uses for is_anonymous. The service key is signed with the project secret, so
--    an anon or authenticated client cannot present role service_role through the API. Expiry or retirement alone admits nobody; the claim alone does not admit an active
--    (unexpired, unretired) sandbox. Retirement is an UPDATE made by demo_reset/demo_start; it never authorizes deletion by the user: only this worker gate does.
--    Remediation 2026-11-22 (KH-1, KH-2): the xid8 token representation (pg_current_xact_id()) is defined ONLY in this file; 0028 no longer redefines
--    private.enable_exception or app.guard_append_only, and no 'sandbox_reset' kind exists.
--    Not allowed: any authenticated or anonymous caller, including the operator of the sandbox itself (active or expired), a caller with no identity, a service_role caller for
--    a sandbox that has not expired, a null or unknown scope. There is NO session_user branch for purge (a maintenance session as postgres can already drop any trigger),
--    so the denial stays testable.
--  * Consequence for the demo RPCs (design dependency, open point for the owner; nothing is invented or granted here). design.md describes demo_reset as running
--    "set local app.sandbox_purge = <id>" and deleting the rows of the caller's own active sandbox, and demo_start as deleting the caller's own expired sandbox first, both
--    under the user's session. With this gate neither can enable the purge token under a user-session token. Purges of sandbox rows must run in a service-role-invoked worker
--    RPC (the Due_Worker/cleanup path), and demo_reset and demo_start must delete and recreate a caller's sandbox through such a service-role path, or through the sandbox
--    cascade inside an internal definer function that is itself invoked by the worker. This is recorded as a dependency on the later demo and worker tasks (17.x, 29.x).
--    demo_reset must therefore not purge in the user's session; how a user-triggered reset reaches the worker path is open.
--  * Worker identity and what is still missing. The database can check the JWT claim today; the worker RPC itself (private.process_due_sandboxes and the public wrapper that
--    only service_role may execute, design Due_Worker step 3) is a LATER task and does not exist in 0001 to 0007. Until it exists nothing can obtain the purge token: fail
--    closed, no unrestricted fallback. No grant is given to anon, authenticated or service_role by this change; the future wrapper gets its own EXECUTE grant for service_role
--    in its own migration.
--  * Call paths reviewed (grep of supabase/migrations 0001 to 0007): private.enable_exception, private.disable_exception and private.exception_active are referenced only in
--    this file (definitions, the 0006 trigger functions, comments and the rollback script); 0001 to 0005 and 0007 contain no call and no setting of any exception, 0007 defines no
--    function that calls them, and no function in 0001 to 0007 passes a caller-supplied scope to them. Grants: all three functions and the token table are revoked from public,
--    anon, authenticated and service_role; the functions are SECURITY DEFINER, so a later definer RPC (owner postgres) can call them without the caller holding EXECUTE.
--    A future definer RPC that takes a sandbox id from the client must pass it straight to enable_exception (which validates it against the claim and the sandbox row) and must
--    first call app.require_demo_operator(p_sandbox_id) as the design requires.
--  * Token lifecycle on exceptional paths. (a) The row is inserted in the current transaction, so an error that aborts the transaction, or a ROLLBACK, removes it; an error
--    inside a subtransaction (savepoint, plpgsql EXCEPTION block) rolls back the insert made in that subtransaction. (b) The key is the TOP-LEVEL xid8 (pg_current_xact_id does
--    not return subtransaction ids), so a token enabled in a subtransaction that is then RELEASED stays valid for the rest of the top-level transaction, and a disable_exception
--    executed inside a subtransaction that later rolls back is undone, leaving the token active. Rule for callers: enable and disable inside the same subtransaction block
--    that runs the privileged statements (the Due_Worker's per-sandbox block does), and call disable_exception again in the exception handler if the outer block continues.
--    (c) Rows of finished transactions can never match a later transaction (xid8 carries the epoch and is never reused) and are deleted on the next enable call (xid below
--    pg_snapshot_xmin); a committed transaction that never disabled its token leaves one inert row. (d) A definer RPC must not run caller-controlled SQL (dynamic SQL, a
--    caller-supplied function name or predicate) while a token is active; it must run fixed statements and then disable.
--  * Owner-gated residual question: demo_seed still checks session_user in (postgres, supabase_admin). A7 (read-only MCP execute_sql) observed session_user = postgres,
--    current_user = postgres, is_superuser = off, createrole = true; the 0001 precondition showed current_user = postgres inside apply_migration, but session_user inside
--    apply_migration cannot be observed without a write. The check is NOT loosened. If a seed migration applied through apply_migration were refused, the seed would stop with
--    TT_FORBIDDEN (exception_not_permitted) before changing anything; the owner would then decide how seeds are applied.
--
--  * Audit log cascade (open point flagged in 0003, deviation 4): audit_log.sandbox_id is "on delete cascade" (0003), which conflicts with append-only. The design resolves
--    it ("Expiry and deletion", "Isolation argument" 3): the purge runs under the sandbox_purge token. app.guard_append_only (and guard_contract_version_immutable,
--    guard_eor_row, guard_sealed_capsule, guard_reflection_state) accept a DELETE only when private.exception_active('sandbox_purge', <old row's sandbox_id>) is true.
--    pg_trigger_depth() is NOT used. Consequences:
--      - UPDATE of an append-only row is always rejected, with no exception.
--      - DELETE of an append-only row is accepted only inside a transaction that holds the purge token for the row's own sandbox_id. Rows of another sandbox, and every
--        row with sandbox_id null (non-demo, showcase, template), stay protected, so a cascade can never remove non-demo audit rows.
--      - No function in 0001 to 0006 enables any exception. The later Due_Worker sandbox step (service-role path) is the only function that may enable the purge token (see "SANDBOX PURGE GATE").
--
-- ROSTER SNAPSHOTS (remediation A3, completed by A1). capsule_roster_snapshots is "frozen roster written at seal persistence" (0002; Req 6.13; design "Due_Worker" step 1a:
-- seal, then "freeze roster (capsule_roster_snapshot rows, audit with roster count and sealed_at)" in the same item; Member_Roster "frozen when the Group_Capsule seals",
-- Req 6.15 and 5.20 reject roster changes at and after the deadline).
--  * Owner decisions (A1, final): personal capsules have NO snapshot rows and need none; a group capsule has exactly one snapshot for EVERY member of the frozen roster; every
--    snapshot's frozen_at equals the capsule's sealed_at; the database must refuse to COMMIT a group capsule in its sealed state with an incomplete snapshot set; duplicates
--    stay impossible (primary key (capsule_id, user_id), 0002); the snapshot set is the accepted membership at the sealing boundary.
--  * Accepted membership, defined from 0002: the capsule_members rows of the capsule (one per Accepted_Member, the Group_Creator included; an invitation in status INVITED,
--    DECLINED or EXPIRED has no row). guard_sealed_capsule freezes that set at the deadline, and app.frozen_roster(capsule) returns the same set.
--  * Persistence of the seal and transaction boundary. app.capsule_state derives SEALED from the clock without a write; the Due_Worker (design step 1a, a LATER task) persists
--    the seal, per capsule, in ONE transaction (one subtransaction per item): (1) update public.capsules set status = 'SEALED', sealed_at, opens_at, initial_opens_at (or
--    CANCELLED when the group has fewer than 2 members: then no snapshot is written); (2) for a group capsule insert one capsule_roster_snapshots row per capsule_members row
--    with frozen_at = the SAME sealed_at value; (3) audit with roster count and sealed_at. Steps 1 and 2 may run in either order. COMMIT of that transaction runs the three
--    tt50 constraint triggers, which verify the final state; if any check fails, the whole item rolls back, the capsule stays derived SEALED and the next worker run retries.
--    A later worker RPC (not part of this migration) MUST write the snapshots with frozen_at = sealed_at in the same transaction as the status update; writing them in a
--    separate transaction is impossible by design (the capsule could not commit as SEALED without them).
--  * Mechanism. (1) tt30_capsule_roster_snapshots_insert (app.guard_roster_insert, immediate, BEFORE INSERT): group capsule, effective SEALED or OPENED, stored FILLING or
--    SEALED, user is a capsule_members row, and frozen_at = sealed_at when sealed_at is already stored (otherwise deferred to commit). The sandbox_clone token skips this
--    function entirely. (2) tt30_capsule_roster_snapshots_append_only (app.guard_append_only): no UPDATE, DELETE only under the sandbox_purge token. (3) tt50_capsules_roster_complete,
--    tt50_capsule_roster_snapshots_complete, tt50_capsule_members_roster_complete (app.assert_roster_complete, section 9d; AFTER ROW constraint triggers, DEFERRABLE INITIALLY
--    DEFERRED): at COMMIT, for each capsule touched, personal or annual capsules have no snapshot rows; group capsules stored DRAFT, FILLING or CANCELLED have none either;
--    group capsules stored SEALED or OPENED need sealed_at, at least 2 members, snapshot set = member set, and frozen_at = sealed_at on every row.
--  * What is skipped, and why. Nothing is skipped by scope or token: clone and seed paths must produce a complete, consistent set, because they copy rows verbatim (sealed_at
--    and frozen_at included) and the check holds for them. A capsule deleted in the same transaction (purge, cascade) is skipped because it no longer exists. No exception token
--    turns the check off, so a forged or misused token cannot commit an incomplete roster. Capsules already persisted before 0006 are not re-validated (none can exist).
--  * Caveat: constraint triggers run at COMMIT, so tests that end in ROLLBACK (pgTAP) see them only after SET CONSTRAINTS ... IMMEDIATE.
--
-- REFLECTIONS (remediation A4). contribution_reflections are the "Now" side of Then_vs_Now (Req 13.11 to 13.13; Requirement 13 criterion 11: "a User submits a Reflection of 1 to
-- 5,000 characters on an opened Capsule", stored "as a new record with its own creation timestamp"; criterion 13: the original is unchanged). Design: add_reflection(p_contribution_id,
-- p_body), actor "owner or Accepted_Member", validation "Capsule effective OPENED; body 1-5,000", errors TT_VALIDATION and TT_NOT_OPENED; RLS matrix: written by "audience of opened
-- capsule", readable when the capsule is opened; admin_get_report_target covers reflections "of opened capsules". The design has no edit or delete RPC for a reflection, and a
-- moderation_state column on the table. Enforced by app.guard_reflection_state (tt30_contribution_reflections_state): INSERT only when the capsule is effectively OPENED
-- (TT_NOT_OPENED for FILLING, SEALED, DRAFT, CANCELLED) and the author is the owner (personal) or a capsule_members row (group); UPDATE may change moderation_state only;
-- DELETE rejected except under the sandbox_purge token. The body length (1 to 5,000) is already a CHECK in 0003.
--
-- Design gaps and deviations (all to confirm at review):
--  1. Sandbox clone token (NEW, not in the design). demo_start and demo_reset copy template rows (timestamps verbatim) into a sandbox, including contributions and
--     members of capsules that are already SEALED or past their deadline at the sandbox clock. guard_sealed_capsule would reject those inserts. The trigger therefore
--     accepts an INSERT whose sandbox_id carries the sandbox_clone token (see EXCEPTION CAPABILITY), and so do guard_roster_insert and guard_reflection_state. If the owner
--     prefers another mechanism, only these first branches change.
--  2. Showcase and template capsules: guard_sealed_capsule does not evaluate them (their status is a fixed snapshot, often SEALED or OPENED). Their writes are
--     gated by app.block_frozen_demo_writes (tt10, fires first), which allows them only under the demo_seed token (seed migrations). Without this, seeding a sealed
--     showcase capsule with contributions would be impossible.
--  3. contribution_reflections are NOT covered by guard_sealed_capsule (the design table does not list them, and reflections are written while the capsule is OPENED,
--     which the sealed predicate would reject). They have their own trigger, app.guard_reflection_state (A4, above), plus the frozen-demo and same-scope triggers.
--  4. guard_sealed_capsule predicate (design, exact): reject when app.capsule_state(capsule).status is SEALED or OPENED, or when the stored status is FILLING and
--     the clock (now() or the sandbox clock) is at or after sealing_deadline (this also covers a group derived as CANCELLED at the deadline). Stored DRAFT and stored
--     CANCELLED are not rejected here; the RPCs reject them (the design lists no trigger rule for them). Exceptions, by column comparison on UPDATE (all other
--     columns must be unchanged): capsule_contributions: moderation_state, content_check_status, ai_status; publish_publicly true to false on a group capsule;
--     invitations: status INVITED to EXPIRED. DELETE and INSERT are rejected without exception except under the purge and clone tokens above.
--  5. guard_capsule_lifecycle: status transitions allowed only DRAFT to FILLING or CANCELLED, FILLING to SEALED, OPENED or CANCELLED, SEALED to OPENED (FILLING to OPENED
--     because the derived status can skip SEALED when the Due_Worker was late; OPENED and CANCELLED are terminal). opening_horizon and opens_at are locked once the
--     effective status (app.capsule_state of the old row) is SEALED or OPENED, with these exceptions: (a) opens_at moving from null to a value (the Due_Worker
--     persisting a seal that was only derived so far; nothing is stored in opens_at before that) with the horizon unchanged; (b) the early-open approval path: group
--     capsule, effective SEALED, old opens_at not null, new opens_at strictly earlier, horizon unchanged, and the transaction holds the eor_approval token for the id of an
--     early_open_requests row of the same capsule in status PENDING or APPROVED whose proposed_open_at equals the new opens_at (both orders of the vote RPC work).
--     sealing_deadline cannot change once set. opens_at > sealed_at is re-checked on INSERT and UPDATE (the CHECK constraint in 0002 stays as well).
--     DELETE of a capsule is not guarded (the design lists no rule; no client path exists).
--  6. app.payload_hash: the design only says "recompute payload_sha256". The digest is sha256 over the UTF-8 text of the JSON array
--     [body_text, video_url, image_description] (null kept as JSON null, fixed field order). Any value the writer supplies is overwritten.
--  7. app.assert_same_scope compares each child with its design parent: capsules (contract versions, acceptances, invitations, members, roster snapshots,
--     contributions, early_open_requests), capsule_contributions (payloads, media, reflections) and early_open_requests (votes). References to profiles (persona
--     users) are not checked: the design lists capsule, event, contribution and request as parents only. event parents arrive with task 19.1.
--  8. app.block_frozen_demo_writes is attached to the 14 tables that have demo_scope: profiles, capsules, capsule_contract_versions, contract_acceptances,
--     invitations, capsule_members, capsule_roster_snapshots, capsule_contributions, contribution_payloads, media_assets, contribution_reflections,
--     early_open_requests, early_open_votes, audit_log. demo_templates and demo_sandboxes have no demo_scope column and are not covered.
--  9. app.media_limit rejects a sixth media_assets row per contribution (Req 4.7) and serialises concurrent inserts with a transaction advisory lock keyed on the
--     contribution id. The size, type and dimension limits (3,145,728 bytes, MIME list, 2048 px) are CHECK constraints in 0003 and are not repeated here.
-- 10. Tables that do not exist yet (documented, NOT created, no trigger attached; the migration that creates each table must attach the trigger):
--     public.moderation_actions (guard_append_only, Req 27.33; the function already tolerates a table without sandbox_id), public.events and public.event_records
--     (app.guard_event_record, app.events_tree_guard, app.events_defaults: task 19.1 and later; assert_same_scope and block_frozen_demo_writes for events and
--     event child tables), and the notifications, reports, source_cards and AI tables if they get demo columns. The FKs of 0002 and 0003 to events are also 19.1.
-- 11. Not guarded (no design rule): DELETE of capsules, UPDATE of sealed_at and initial_opens_at, TRUNCATE (revoked from every API role in 0002 and 0003).

-- Precondition: fail fast, before any change, unless the migration runs as postgres.
DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'migration 0006_integrity_triggers must run as postgres, but current_user is %',
      current_user
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

-- 0. Exception capability (remediation A2) ------------------------------------------------------------------------------------------------------
-- See the header section "EXCEPTION CAPABILITY" for the threat model and the reasoning. Objects: private.exception_tokens (table), private.enable_exception,
-- private.disable_exception, private.exception_active (functions). All owned by postgres, no privilege for public, anon, authenticated or service_role.

create table private.exception_tokens (
  xid xid8 not null,                                  -- pg_current_xact_id() of the transaction that enabled the exception; ids are never reused
  kind text not null check (kind in ('demo_seed', 'sandbox_clone', 'sandbox_purge', 'eor_approval')),
  scope uuid not null,                                -- sandbox id (clone, purge), early_open_requests.id (eor_approval), nil uuid (demo_seed)
  created_at timestamptz not null default clock_timestamp(),
  primary key (xid, kind, scope)
);
alter table private.exception_tokens enable row level security;     -- no policy: deny-by-default even if a grant were added by mistake
revoke all on table private.exception_tokens from public, anon, authenticated, service_role;
comment on table private.exception_tokens is 'Transaction-scoped exception tokens written only by private.enable_exception. A row matters only while its xid is the current transaction. No API role has any privilege.';

-- private.enable_exception(kind, scope): validates the caller and the scope, then records the token for the CURRENT transaction. Raises TT_FORBIDDEN (nothing stored)
-- when the validation fails. Rows of finished transactions (xid below the oldest active xid) are removed on each call, so the table stays at a handful of rows.
create function private.enable_exception(p_kind text, p_scope uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ok boolean := false;
  v_nil constant uuid := '00000000-0000-0000-0000-000000000000';
  v_req_status app.eor_status;
  v_req_capsule uuid;
  v_cap_kind app.capsule_kind;
  v_cap_scope app.demo_scope;
  v_cap_sandbox uuid;
  v_sb_expires timestamptz;
  v_sb_retired timestamptz;
begin
  if p_kind is null or p_kind not in ('demo_seed', 'sandbox_clone', 'sandbox_purge', 'eor_approval') then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'unknown_exception_kind'));
  end if;

  if p_kind = 'demo_seed' then
    -- Seed migrations only: the session user must be the migration role. PostgREST sessions are authenticator, so no API request can pass.
    v_ok := p_scope is null and session_user in ('postgres', 'supabase_admin');
  elsif p_kind = 'sandbox_clone' then
    v_ok := p_scope is not null and app.owns_active_sandbox(p_scope);
  elsif p_kind = 'sandbox_purge' then
    -- Remediation A2-final (see header "SANDBOX PURGE GATE"; owner decision: sandbox purge, trusted internal worker only). Fail closed: the scope must name an
    -- existing sandbox, the request JWT role claim must be service_role (the Due_Worker reaches the database with the service key; an authenticated or anonymous client
    -- cannot sign such a claim) AND the sandbox must have expired on the real clock (expires_at <= now()) OR have been retired (retired_at is not null, set by demo_reset
    -- and demo_start; Remediation 2026-11-22, KH-2/KH-4). There is no owner branch: a demo operator, even for their own active, expired or retired sandbox, is refused.
    -- There is deliberately no session_user branch: the demo_seed rule keeps its own session_user check, and a maintenance session as postgres bypasses triggers anyway.
    if p_scope is not null then
      select s.expires_at, s.retired_at into v_sb_expires, v_sb_retired
      from public.demo_sandboxes s
      where s.id = p_scope;
      if found then
        v_ok := coalesce(auth.jwt() ->> 'role', '') = 'service_role'
                and (v_sb_expires <= now() or v_sb_retired is not null);
      end if;
    end if;
  elsif p_kind = 'eor_approval' then
    if p_scope is not null then
      select r.status, r.capsule_id into v_req_status, v_req_capsule
      from public.early_open_requests r
      where r.id = p_scope;
      if found and v_req_status in ('PENDING'::app.eor_status, 'APPROVED'::app.eor_status) then
        select c.kind, c.demo_scope, c.sandbox_id into v_cap_kind, v_cap_scope, v_cap_sandbox
        from public.capsules c
        where c.id = v_req_capsule;
        if found and v_cap_kind = 'group'::app.capsule_kind then
          if v_cap_scope = 'sandbox'::app.demo_scope then
            v_ok := app.owns_active_sandbox(v_cap_sandbox);          -- demo_simulate_vote: the operator acts for the personas
          elsif v_cap_scope = 'none'::app.demo_scope then
            v_ok := auth.uid() is not null and exists (
              select 1 from public.capsule_members m where m.capsule_id = v_req_capsule and m.user_id = auth.uid()
            );                                                       -- the voting member is on the roster (the roster is frozen at the seal)
          end if;
        end if;
      end if;
    end if;
  end if;

  if not coalesce(v_ok, false) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'exception_not_permitted', 'kind', p_kind));
  end if;

  delete from private.exception_tokens where xid < pg_snapshot_xmin(pg_current_snapshot());

  insert into private.exception_tokens (xid, kind, scope)
  values (pg_current_xact_id(), p_kind, coalesce(p_scope, v_nil))
  on conflict do nothing;
end
$$;
revoke all on function private.enable_exception(text, uuid) from public, anon, authenticated, service_role;
comment on function private.enable_exception(text, uuid) is 'Records a transaction-scoped exception token after validating caller and scope (kinds: demo_seed, sandbox_clone, sandbox_purge, eor_approval). Internal; called only by SECURITY DEFINER RPCs owned by postgres. No API role has EXECUTE.';

-- private.disable_exception(kind, scope): removes the token of the current transaction early, so a long RPC can narrow the window to the statements that need it.
create function private.disable_exception(p_kind text, p_scope uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.exception_tokens t
  where t.xid = pg_current_xact_id()
    and t.kind = p_kind
    and t.scope = coalesce(p_scope, '00000000-0000-0000-0000-000000000000'::uuid)
$$;
revoke all on function private.disable_exception(text, uuid) from public, anon, authenticated, service_role;
comment on function private.disable_exception(text, uuid) is 'Removes the current transaction''s exception token early. Internal; no API role has EXECUTE.';

-- private.exception_active(kind, scope): true only when private.enable_exception recorded exactly this kind and scope in the CURRENT transaction. Used by the triggers.
-- pg_current_xact_id_if_assigned() is null in a transaction that has no xid yet, which then matches nothing.
create function private.exception_active(p_kind text, p_scope uuid default null)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select p_kind is not null
    and exists (
      select 1
      from private.exception_tokens t
      where t.xid = pg_current_xact_id_if_assigned()
        and t.kind = p_kind
        and t.scope = coalesce(p_scope, '00000000-0000-0000-0000-000000000000'::uuid)
    )
$$;
revoke all on function private.exception_active(text, uuid) from public, anon, authenticated, service_role;
comment on function private.exception_active(text, uuid) is 'True when the current transaction holds the exception token for exactly this kind and scope. Trigger helper. No API role has EXECUTE.';

-- 1. Frozen demo data (Req 20.4) ----------------------------------------------------------------------------------------------------------------

-- app.block_frozen_demo_writes(): rejects INSERT, UPDATE and DELETE of showcase or template rows (old or new row) with TT_DEMO_READ_ONLY, unless the transaction
-- holds the demo_seed token (private.enable_exception('demo_seed'); seed migrations only, run as postgres).
create function app.block_frozen_demo_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_scope app.demo_scope;
  v_new_scope app.demo_scope;
begin
  if not private.exception_active('demo_seed') then
    if TG_OP in ('UPDATE', 'DELETE') then
      v_old_scope := OLD.demo_scope;
    end if;
    if TG_OP in ('INSERT', 'UPDATE') then
      v_new_scope := NEW.demo_scope;
    end if;
    if v_old_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope)
       or v_new_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope) then
      perform app.fail('TT_DEMO_READ_ONLY', jsonb_build_object('table', TG_TABLE_NAME::text, 'op', TG_OP));
    end if;
  end if;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end
$$;
revoke all on function app.block_frozen_demo_writes() from public, anon, authenticated;
comment on function app.block_frozen_demo_writes() is 'Trigger: rejects writes to showcase/template rows unless the transaction holds the demo_seed token (TT_DEMO_READ_ONLY). Internal; no API role has EXECUTE.';

-- 2. Scope isolation (Req 20.21) ----------------------------------------------------------------------------------------------------------------

-- app.assert_same_scope(): a child row must carry the same demo_scope and sandbox_id as its parent row (deviation 7). A missing parent is left to the foreign key.
create function app.assert_same_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb := to_jsonb(NEW);
  v_table text := TG_TABLE_NAME::text;
  v_scope app.demo_scope;
  v_sandbox uuid;
  v_found boolean := false;
begin
  if v_table in ('capsule_contributions', 'capsule_contract_versions', 'contract_acceptances', 'invitations',
                 'capsule_members', 'capsule_roster_snapshots', 'early_open_requests') then
    select c.demo_scope, c.sandbox_id into v_scope, v_sandbox
    from public.capsules c
    where c.id = (v_new ->> 'capsule_id')::uuid;
    v_found := found;
  elsif v_table in ('contribution_payloads', 'media_assets', 'contribution_reflections') then
    select p.demo_scope, p.sandbox_id into v_scope, v_sandbox
    from public.capsule_contributions p
    where p.id = (v_new ->> 'contribution_id')::uuid;
    v_found := found;
  elsif v_table = 'early_open_votes' then
    select r.demo_scope, r.sandbox_id into v_scope, v_sandbox
    from public.early_open_requests r
    where r.id = (v_new ->> 'request_id')::uuid;
    v_found := found;
  end if;

  if v_found and (
       (v_new ->> 'demo_scope') is distinct from v_scope::text
       or (v_new ->> 'sandbox_id') is distinct from v_sandbox::text
     ) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'scope_mismatch', 'table', v_table));
  end if;

  return NEW;
end
$$;
revoke all on function app.assert_same_scope() from public, anon, authenticated;
comment on function app.assert_same_scope() is 'Trigger: child demo_scope and sandbox_id must equal the parent row (TT_FORBIDDEN, reason scope_mismatch). Internal; no API role has EXECUTE.';

-- 3. Sealed capsule barrier (Req 3.11, 4.5, 5.20, 6.15) -----------------------------------------------------------------------------------------

-- app.guard_sealed_capsule(): see review note 4. Resolves the capsule of the old and the new row (through the contribution for payloads and media), evaluates
-- app.capsule_state with the real or sandbox clock, and raises TT_CAPSULE_SEALED unless an exception applies. Purge (DELETE) and clone (INSERT) tokens: note 1 and the
-- exception capability section.
create function app.guard_sealed_capsule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table text := TG_TABLE_NAME::text;
  v_old jsonb;
  v_new jsonb;
  v_row jsonb;
  v_capsule_id uuid;
  v_checked uuid[] := '{}';
  v_cap public.capsules;
  v_state app.capsule_state_t;
  v_strip text[];
begin
  if TG_OP in ('UPDATE', 'DELETE') then
    v_old := to_jsonb(OLD);
  end if;
  if TG_OP in ('INSERT', 'UPDATE') then
    v_new := to_jsonb(NEW);
  end if;

  -- Sandbox purge (delete of that sandbox's own rows) and sandbox clone (insert of that sandbox's own rows), each only under its token for that sandbox id.
  if TG_OP = 'DELETE'
     and (v_old ->> 'sandbox_id') is not null
     and private.exception_active('sandbox_purge', (v_old ->> 'sandbox_id')::uuid) then
    return OLD;
  end if;
  if TG_OP = 'INSERT'
     and (v_new ->> 'sandbox_id') is not null
     and private.exception_active('sandbox_clone', (v_new ->> 'sandbox_id')::uuid) then
    return NEW;
  end if;

  foreach v_row in array array[v_old, v_new] loop
    continue when v_row is null;

    if v_table in ('contribution_payloads', 'media_assets') then
      select c.capsule_id into v_capsule_id
      from public.capsule_contributions c
      where c.id = (v_row ->> 'contribution_id')::uuid;
    else
      v_capsule_id := (v_row ->> 'capsule_id')::uuid;
    end if;
    continue when v_capsule_id is null or v_capsule_id = any (v_checked);
    v_checked := v_checked || v_capsule_id;

    select * into v_cap from public.capsules c where c.id = v_capsule_id;
    continue when not found;                                                  -- capsule already deleted (cascade) or FK will fail
    continue when v_cap.demo_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope);   -- gated by block_frozen_demo_writes (note 2)

    v_state := app.capsule_state(v_cap);
    continue when not (
      v_state.status in ('SEALED'::app.capsule_status, 'OPENED'::app.capsule_status)
      or (v_cap.status = 'FILLING'::app.capsule_status
          and coalesce(v_state.clock >= v_cap.sealing_deadline, false))
    );

    -- The capsule is closed for writes. Column-level exceptions apply to UPDATE only.
    if TG_OP = 'UPDATE' then
      v_strip := null;
      if v_table = 'capsule_contributions' then
        v_strip := array['moderation_state', 'content_check_status', 'ai_status'];
        if (v_old ->> 'publish_publicly')::boolean
           and not (v_new ->> 'publish_publicly')::boolean
           and v_cap.kind = 'group'::app.capsule_kind then
          v_strip := v_strip || 'publish_publicly'::text;                     -- withdrawal on a group capsule (Req 14.10)
        end if;
      elsif v_table = 'invitations' then
        if (v_old ->> 'status') = 'INVITED' and (v_new ->> 'status') = 'EXPIRED' then
          v_strip := array['status'];                                         -- expiry by the seal or cancel step (Req 6.14)
        end if;
      end if;
      if v_strip is not null and (v_old - v_strip) = (v_new - v_strip) then
        continue;
      end if;
    end if;

    perform app.fail('TT_CAPSULE_SEALED', jsonb_build_object('table', v_table, 'capsule_id', v_cap.id, 'op', TG_OP));
  end loop;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end
$$;
revoke all on function app.guard_sealed_capsule() from public, anon, authenticated;
comment on function app.guard_sealed_capsule() is 'Trigger: no ordinary write to contributions, payloads, media, members, invitations, acceptances or new contract versions of a sealed, opened or past-deadline capsule (TT_CAPSULE_SEALED). Internal; no API role has EXECUTE.';

-- 4. Contract version immutability (Req 5.15) ---------------------------------------------------------------------------------------------------

-- app.guard_contract_version_immutable(): UPDATE and DELETE are always rejected (canonical_text and canonical_sha256 included), except a DELETE of the row's own sandbox
-- during a purge (direct or by capsule cascade: the version row carries the sandbox_id).
create function app.guard_contract_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if TG_OP = 'DELETE'
     and OLD.sandbox_id is not null
     and private.exception_active('sandbox_purge', OLD.sandbox_id) then
    return OLD;
  end if;

  perform app.fail('TT_FORBIDDEN', jsonb_build_object(
    'reason', 'contract_version_immutable',
    'capsule_id', OLD.capsule_id,
    'version_no', OLD.version_no,
    'op', TG_OP));
  return null;
end
$$;
revoke all on function app.guard_contract_version_immutable() from public, anon, authenticated;
comment on function app.guard_contract_version_immutable() is 'Trigger: Contract_Version rows cannot be updated or deleted (TT_FORBIDDEN, reason contract_version_immutable) except by a sandbox purge. Internal; no API role has EXECUTE.';

-- 5. Append-only tables (Req 7.20, 27.33) -------------------------------------------------------------------------------------------------------

-- app.guard_append_only(): UPDATE always rejected; DELETE rejected unless the transaction holds the sandbox_purge token for the old row's sandbox_id (see the audit_log cascade resolution above).
-- Reads sandbox_id through jsonb so the function also fits a table without that column (moderation_actions, later).
create function app.guard_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sandbox uuid := (to_jsonb(OLD) ->> 'sandbox_id')::uuid;
begin
  if TG_OP = 'DELETE'
     and v_sandbox is not null
     and private.exception_active('sandbox_purge', v_sandbox) then
    return OLD;
  end if;

  perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'append_only', 'table', TG_TABLE_NAME::text, 'op', TG_OP));
  return null;
end
$$;
revoke all on function app.guard_append_only() from public, anon, authenticated;
comment on function app.guard_append_only() is 'Trigger: UPDATE and DELETE rejected on append-only tables (TT_FORBIDDEN, reason append_only) except DELETE under the sandbox_purge token of the row sandbox. Internal; no API role has EXECUTE.';

-- 6. Early-open request rows (Req 7.20, 7.26, 7.27) ---------------------------------------------------------------------------------------------

-- app.guard_eor_row(): DELETE rejected (except purge). UPDATE may change only status (PENDING to one terminal status, once) and closed_at (null to a value, once, only with
-- a terminal status). Any other column change, including proposed_open_at and expires_at, is rejected.
create function app.guard_eor_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if TG_OP = 'DELETE' then
    if OLD.sandbox_id is not null and private.exception_active('sandbox_purge', OLD.sandbox_id) then
      return OLD;
    end if;
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'eor_retained', 'request_id', OLD.id, 'op', TG_OP));
    return null;
  end if;

  if (to_jsonb(OLD) - 'status' - 'closed_at') is distinct from (to_jsonb(NEW) - 'status' - 'closed_at') then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'eor_fields_immutable', 'request_id', OLD.id));
  end if;

  if NEW.status is distinct from OLD.status and OLD.status <> 'PENDING'::app.eor_status then
    perform app.fail('TT_REQUEST_CLOSED', jsonb_build_object('request_id', OLD.id, 'status', OLD.status));
  end if;

  if NEW.closed_at is distinct from OLD.closed_at then
    if OLD.closed_at is not null then
      perform app.fail('TT_REQUEST_CLOSED', jsonb_build_object('request_id', OLD.id, 'status', OLD.status));
    end if;
    if NEW.status = 'PENDING'::app.eor_status then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'eor_close_requires_terminal_status', 'request_id', OLD.id));
    end if;
  end if;

  return NEW;
end
$$;
revoke all on function app.guard_eor_row() from public, anon, authenticated;
comment on function app.guard_eor_row() is 'Trigger: early_open_requests keep every column except status (PENDING to terminal once) and closed_at; no delete except a sandbox purge. Internal; no API role has EXECUTE.';

-- 7. Capsule lifecycle (Req 3.9, 3.10, 5.16, 7.28) ----------------------------------------------------------------------------------------------

-- app.guard_capsule_lifecycle(): see review note 5.
create function app.guard_capsule_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state app.capsule_state_t;
  v_allowed boolean;
  v_eor_ok boolean := false;
begin
  if NEW.opens_at is not null and NEW.sealed_at is not null and NEW.opens_at <= NEW.sealed_at then
    perform app.fail('TT_VALIDATION', jsonb_build_object('fields', jsonb_build_object('opens_at', 'must be later than sealed_at')));
  end if;

  if TG_OP = 'INSERT' then
    return NEW;
  end if;

  -- Forward-only status transitions.
  if NEW.status is distinct from OLD.status then
    v_allowed := case OLD.status
      when 'DRAFT'::app.capsule_status then NEW.status in ('FILLING'::app.capsule_status, 'CANCELLED'::app.capsule_status)
      when 'FILLING'::app.capsule_status then NEW.status in ('SEALED'::app.capsule_status, 'OPENED'::app.capsule_status, 'CANCELLED'::app.capsule_status)
      when 'SEALED'::app.capsule_status then NEW.status = 'OPENED'::app.capsule_status
      else false
    end;
    if not coalesce(v_allowed, false) then
      perform app.fail('TT_STATE', jsonb_build_object('capsule_id', OLD.id, 'from', OLD.status, 'to', NEW.status));
    end if;
  end if;

  -- The sealing deadline cannot change once set (Req 5.16).
  if OLD.sealing_deadline is not null and NEW.sealing_deadline is distinct from OLD.sealing_deadline then
    perform app.fail('TT_DEADLINE_IMMUTABLE', jsonb_build_object('capsule_id', OLD.id));
  end if;

  -- Opening horizon and Opening_Timestamp are locked once the effective status is SEALED or OPENED (Req 3.9, 7.28).
  if NEW.opens_at is distinct from OLD.opens_at or NEW.opening_horizon is distinct from OLD.opening_horizon then
    v_state := app.capsule_state(OLD);
    if v_state.status in ('SEALED'::app.capsule_status, 'OPENED'::app.capsule_status) then
      if NEW.opening_horizon is not distinct from OLD.opening_horizon
         and OLD.opens_at is null
         and NEW.opens_at is not null then
        null;                                                                 -- persisting a seal that was only derived so far
      else
        if NEW.opening_horizon is not distinct from OLD.opening_horizon
           and OLD.kind = 'group'::app.capsule_kind
           and v_state.status = 'SEALED'::app.capsule_status
           and OLD.opens_at is not null
           and NEW.opens_at is not null
           and NEW.opens_at < OLD.opens_at then
          -- The approving request must belong to this capsule, propose exactly this date, and hold the eor_approval token for its own id in this transaction.
          select exists (
            select 1
            from public.early_open_requests r
            where r.capsule_id = OLD.id
              and r.status in ('PENDING'::app.eor_status, 'APPROVED'::app.eor_status)
              and r.proposed_open_at = NEW.opens_at
              and private.exception_active('eor_approval', r.id)
          ) into v_eor_ok;
        end if;
        if not v_eor_ok then
          perform app.fail('TT_CAPSULE_SEALED_DATES', jsonb_build_object('capsule_id', OLD.id));
        end if;
      end if;
    end if;
  end if;

  return NEW;
end
$$;
revoke all on function app.guard_capsule_lifecycle() from public, anon, authenticated;
comment on function app.guard_capsule_lifecycle() is 'Trigger: forward-only status, sealing_deadline fixed once set, opening_horizon/opens_at locked once effective SEALED (except early-open approval under the eor_approval token), opens_at > sealed_at. Internal; no API role has EXECUTE.';

-- 8. Payload hash (Req 23.13) -------------------------------------------------------------------------------------------------------------------

-- app.payload_hash(): payload_sha256 = sha256 of the UTF-8 text of the JSON array [body_text, video_url, image_description] (deviation 6). Overwrites any supplied value.
create function app.payload_hash()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  NEW.payload_sha256 := sha256(convert_to(
    jsonb_build_array(NEW.body_text, NEW.video_url, NEW.image_description)::text,
    'UTF8'));
  return NEW;
end
$$;
revoke all on function app.payload_hash() from public, anon, authenticated;
comment on function app.payload_hash() is 'Trigger: recomputes contribution_payloads.payload_sha256 as sha256 of the JSON array [body_text, video_url, image_description]. Internal; no API role has EXECUTE.';

-- 9. Media limit (Req 4.7) ----------------------------------------------------------------------------------------------------------------------

-- app.media_limit(): at most 5 media_assets rows per contribution; concurrent inserts for one contribution are serialised by an advisory transaction lock.
create function app.media_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  if TG_OP = 'UPDATE' and NEW.contribution_id = OLD.contribution_id then
    return NEW;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(NEW.contribution_id::text, 0));

  select count(*) into v_count
  from public.media_assets m
  where m.contribution_id = NEW.contribution_id
    and (TG_OP = 'INSERT' or m.id <> NEW.id);

  if v_count >= 5 then
    perform app.fail('TT_MEDIA_LIMIT', jsonb_build_object('max', 5, 'contribution_id', NEW.contribution_id));
  end if;

  return NEW;
end
$$;
revoke all on function app.media_limit() from public, anon, authenticated;
comment on function app.media_limit() is 'Trigger: at most 5 media_assets per contribution (TT_MEDIA_LIMIT). Internal; no API role has EXECUTE.';

-- 9b. Roster snapshot insert (Req 6.13, 6.15; remediation A3) ----------------------------------------------------------------------------------

-- app.guard_roster_insert(): a capsule_roster_snapshots row may be inserted only while the roster is being frozen, which is the seal persistence of a Group_Capsule
-- (design "Due_Worker" step 1a: capsule SEALED, then "freeze roster (capsule_roster_snapshot rows ...)" in the same item). Rules for an ordinary insert:
--   * the capsule is a group capsule (Member_Roster is defined for Group_Capsules only, Req 6.13);
--   * its effective status is SEALED or OPENED (the deadline has passed), and its STORED status is still FILLING or SEALED. A stored OPENED, CANCELLED or DRAFT capsule
--     takes no new snapshot row: the roster was frozen at the seal (Req 6.15);
--   * the user is a row of capsule_members of that capsule (the snapshot is the roster, equal to app.frozen_roster, which is locked at the deadline, Req 5.20).
-- The sandbox clone token (sandbox_clone for the row's sandbox id) skips these checks (clone copies the template snapshot rows verbatim). Showcase and template capsules
-- are not evaluated here (gated by tt10 and the demo_seed token). UPDATE and DELETE are handled by app.guard_append_only (separate trigger on this table).
create function app.guard_roster_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cap public.capsules;
  v_state app.capsule_state_t;
begin
  if NEW.sandbox_id is not null and private.exception_active('sandbox_clone', NEW.sandbox_id) then
    return NEW;
  end if;

  select * into v_cap from public.capsules c where c.id = NEW.capsule_id;
  if not found then
    return NEW;                                                               -- the foreign key reports a missing capsule
  end if;
  if v_cap.demo_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope) then
    return NEW;                                                               -- gated by block_frozen_demo_writes
  end if;

  if v_cap.kind <> 'group'::app.capsule_kind then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_group_only', 'capsule_id', v_cap.id));
  end if;

  v_state := app.capsule_state(v_cap);
  if v_state.status not in ('SEALED'::app.capsule_status, 'OPENED'::app.capsule_status)
     or v_cap.status not in ('FILLING'::app.capsule_status, 'SEALED'::app.capsule_status) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_not_freezable', 'capsule_id', v_cap.id, 'status', v_cap.status));
  end if;

  if not exists (
    select 1 from public.capsule_members m where m.capsule_id = NEW.capsule_id and m.user_id = NEW.user_id
  ) then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_not_member', 'capsule_id', v_cap.id));
  end if;

  -- frozen_at must equal the capsule's sealed_at (owner decision A1). When sealed_at is already stored the row is checked here; when it is still null (the worker inserts
  -- the snapshot rows before it persists the seal) the equality is checked at COMMIT by app.assert_roster_complete (section 9d).
  if v_cap.sealed_at is not null and NEW.frozen_at is distinct from v_cap.sealed_at then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_frozen_at_mismatch', 'capsule_id', v_cap.id));
  end if;

  return NEW;
end
$$;
revoke all on function app.guard_roster_insert() from public, anon, authenticated;
comment on function app.guard_roster_insert() is 'Trigger: capsule_roster_snapshots rows only at the seal of a group capsule (effective SEALED/OPENED, stored FILLING/SEALED), only for capsule_members, frozen_at = sealed_at when sealed_at is stored (TT_FORBIDDEN). Completeness is checked at commit by app.assert_roster_complete. Internal; no API role has EXECUTE.';

-- 9d. Roster completeness at commit (Req 6.13, 6.15, 5.20; remediation A1) ---------------------------------------------------------------------

-- app.assert_roster_complete(): body of three DEFERRABLE INITIALLY DEFERRED constraint triggers (section 10f): on public.capsules (insert, update of kind, status, sealed_at),
-- on public.capsule_roster_snapshots (insert, delete) and on public.capsule_members (insert, update, delete). Each queued event runs at COMMIT (or at SET CONSTRAINTS ... IMMEDIATE)
-- and re-reads the CURRENT row of the capsule, so the writer may insert snapshots and update the capsule in either order inside one transaction. Verdict, per capsule:
--   * kind other than group (personal, annual): no capsule_roster_snapshots row may exist (Member_Roster is defined for Group_Capsules only), whatever the stored status.
--   * group, stored status DRAFT, FILLING or CANCELLED: no snapshot row may exist (the roster is written only together with the persisted seal; a group capsule that
--     cancels because it has fewer than 2 members at the deadline takes no snapshot).
--   * group, stored status SEALED or OPENED (the committed sealed state): sealed_at is not null; the capsule has at least 2 capsule_members rows; the set of snapshot
--     user_id equals the set of capsule_members user_id (no member without a snapshot, no snapshot without a member; duplicates are impossible, primary key
--     (capsule_id, user_id) in 0002); and every snapshot has frozen_at = capsules.sealed_at.
-- "Accepted membership at the sealing boundary" = the capsule_members rows of the capsule (0002: one row per Accepted_Member, the Group_Creator included; invitations that
-- are INVITED, DECLINED or EXPIRED have no row). That set cannot move after the deadline: guard_sealed_capsule (tt30 on capsule_members) rejects member insert, update and
-- delete once the effective status is SEALED or OPENED (Req 5.20, 6.15), the same set app.frozen_roster(capsule) returns. The members trigger re-runs this check anyway, so
-- a member change that bypasses the guard under the clone or purge token still cannot commit an unequal state.
-- Skipped: nothing by scope. Showcase and template capsules (seeded under the demo_seed token) and sandbox clones (sandbox_clone token) are checked like any other capsule,
-- so a template or showcase seed must contain a complete snapshot set with frozen_at = sealed_at (the clone copies it verbatim, timestamps included). A capsule that no
-- longer exists at commit (purge, cascade) is skipped, and deleting a whole sandbox needs no snapshot. No exception token turns this check off.
-- Existing rows are not re-validated when the trigger is created (0002 to 0005 have no writer, so no such row can exist).
-- Errors: TT_FORBIDDEN with detail reason (roster_group_only, roster_snapshot_before_seal, roster_sealed_at_missing, roster_snapshot_missing, roster_snapshot_extra,
-- roster_frozen_at_mismatch) and TT_STATE (reason group_below_minimum_members); no new code.
create function app.assert_roster_complete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_capsule_id uuid;
  v_cap public.capsules;
  v_members int;
  v_snaps int;
  v_missing int;
  v_extra int;
  v_bad_frozen int;
begin
  if TG_OP = 'DELETE' then
    v_row := to_jsonb(OLD);
  else
    v_row := to_jsonb(NEW);
  end if;
  if TG_TABLE_NAME::text = 'capsules' then
    v_capsule_id := (v_row ->> 'id')::uuid;
  else
    v_capsule_id := (v_row ->> 'capsule_id')::uuid;
  end if;

  select * into v_cap from public.capsules c where c.id = v_capsule_id;
  if not found then
    return null;                                                              -- capsule deleted in this transaction (purge or cascade): nothing to freeze
  end if;

  select count(*) into v_snaps from public.capsule_roster_snapshots s where s.capsule_id = v_cap.id;

  if v_cap.kind <> 'group'::app.capsule_kind then
    if v_snaps > 0 then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_group_only', 'capsule_id', v_cap.id));
    end if;
    return null;
  end if;

  if v_cap.status not in ('SEALED'::app.capsule_status, 'OPENED'::app.capsule_status) then
    if v_snaps > 0 then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_snapshot_before_seal', 'capsule_id', v_cap.id, 'status', v_cap.status));
    end if;
    return null;
  end if;

  -- Group capsule whose committed stored state is SEALED or OPENED.
  if v_cap.sealed_at is null then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_sealed_at_missing', 'capsule_id', v_cap.id));
  end if;

  select count(*) into v_members from public.capsule_members m where m.capsule_id = v_cap.id;
  if v_members < 2 then
    perform app.fail('TT_STATE', jsonb_build_object('reason', 'group_below_minimum_members', 'capsule_id', v_cap.id, 'members', v_members, 'status', v_cap.status));
  end if;

  select count(*) into v_missing
  from public.capsule_members m
  where m.capsule_id = v_cap.id
    and not exists (select 1 from public.capsule_roster_snapshots s where s.capsule_id = m.capsule_id and s.user_id = m.user_id);
  if v_missing > 0 then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_snapshot_missing', 'capsule_id', v_cap.id, 'missing', v_missing));
  end if;

  select count(*) into v_extra
  from public.capsule_roster_snapshots s
  where s.capsule_id = v_cap.id
    and not exists (select 1 from public.capsule_members m where m.capsule_id = s.capsule_id and m.user_id = s.user_id);
  if v_extra > 0 then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_snapshot_extra', 'capsule_id', v_cap.id, 'extra', v_extra));
  end if;

  select count(*) into v_bad_frozen
  from public.capsule_roster_snapshots s
  where s.capsule_id = v_cap.id
    and s.frozen_at is distinct from v_cap.sealed_at;
  if v_bad_frozen > 0 then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'roster_frozen_at_mismatch', 'capsule_id', v_cap.id, 'rows', v_bad_frozen));
  end if;

  return null;
end
$$;
revoke all on function app.assert_roster_complete() from public, anon, authenticated, service_role;
comment on function app.assert_roster_complete() is 'Deferred constraint trigger: at commit a group capsule stored SEALED or OPENED has exactly one snapshot per capsule_members row, each with frozen_at = sealed_at, and at least 2 members; other capsules have no snapshot rows. Internal; no API role has EXECUTE.';

-- 9c. Reflection lifecycle (Req 13.11, 13.13; remediation A4) ----------------------------------------------------------------------------------

-- app.guard_reflection_state(): contribution_reflections are the "Now" records of the Then_vs_Now_Presentation. Design readings: add_reflection requires the capsule
-- effective status OPENED (error TT_NOT_OPENED) and an owner or Accepted_Member author (design C4 table "Contributions, consents, reflections"); a Reflection is a new
-- record that never overwrites the original (Req 13.11, 13.13); the design has no RPC that edits or deletes a reflection; moderation uses the moderation_state column.
--   * INSERT: only when app.capsule_state(capsule).status is OPENED, else TT_NOT_OPENED (FILLING, SEALED, DRAFT, CANCELLED all rejected); the author must be the owner of
--     a personal capsule or a capsule_members row of a group capsule, else TT_FORBIDDEN (reason reflection_author_not_audience). The sandbox_clone token (row's sandbox
--     id) skips both checks. Showcase and template capsules are not evaluated (gated by tt10 and the demo_seed token).
--   * UPDATE: only moderation_state may change; any other column change is TT_FORBIDDEN (reason reflection_immutable).
--   * DELETE: rejected (TT_FORBIDDEN, reason reflection_retained) except under the sandbox_purge token of the row's sandbox.
create function app.guard_reflection_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capsule_id uuid;
  v_cap public.capsules;
  v_state app.capsule_state_t;
  v_author_ok boolean := false;
begin
  if TG_OP = 'DELETE' then
    if OLD.sandbox_id is not null and private.exception_active('sandbox_purge', OLD.sandbox_id) then
      return OLD;
    end if;
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'reflection_retained', 'reflection_id', OLD.id, 'op', TG_OP));
    return null;
  end if;

  if TG_OP = 'UPDATE' then
    if (to_jsonb(OLD) - 'moderation_state') is distinct from (to_jsonb(NEW) - 'moderation_state') then
      perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'reflection_immutable', 'reflection_id', OLD.id, 'op', TG_OP));
    end if;
    return NEW;
  end if;

  -- INSERT
  if NEW.sandbox_id is not null and private.exception_active('sandbox_clone', NEW.sandbox_id) then
    return NEW;
  end if;

  select p.capsule_id into v_capsule_id from public.capsule_contributions p where p.id = NEW.contribution_id;
  if not found then
    return NEW;                                                               -- the foreign key reports a missing contribution
  end if;
  select * into v_cap from public.capsules c where c.id = v_capsule_id;
  if not found then
    return NEW;
  end if;
  if v_cap.demo_scope in ('showcase'::app.demo_scope, 'template'::app.demo_scope) then
    return NEW;                                                               -- gated by block_frozen_demo_writes
  end if;

  v_state := app.capsule_state(v_cap);
  if v_state.status is distinct from 'OPENED'::app.capsule_status then
    perform app.fail('TT_NOT_OPENED', jsonb_build_object('capsule_id', v_cap.id, 'status', v_state.status));
  end if;

  if v_cap.kind = 'personal'::app.capsule_kind then
    v_author_ok := v_cap.owner_id = NEW.author_id;
  elsif v_cap.kind = 'group'::app.capsule_kind then
    v_author_ok := exists (
      select 1 from public.capsule_members m where m.capsule_id = v_cap.id and m.user_id = NEW.author_id
    );
  end if;
  if not v_author_ok then
    perform app.fail('TT_FORBIDDEN', jsonb_build_object('reason', 'reflection_author_not_audience', 'capsule_id', v_cap.id));
  end if;

  return NEW;
end
$$;
revoke all on function app.guard_reflection_state() from public, anon, authenticated;
comment on function app.guard_reflection_state() is 'Trigger: reflections only on OPENED capsules by owner or member (TT_NOT_OPENED, TT_FORBIDDEN); only moderation_state may change; no delete except a sandbox purge. Internal; no API role has EXECUTE.';

-- 10. Triggers ----------------------------------------------------------------------------------------------------------------------------------

-- 10a. Frozen demo writes (14 tables with demo_scope).
create trigger tt10_profiles_frozen_demo before insert or update or delete on public.profiles
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_capsules_frozen_demo before insert or update or delete on public.capsules
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_capsule_contract_versions_frozen_demo before insert or update or delete on public.capsule_contract_versions
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_contract_acceptances_frozen_demo before insert or update or delete on public.contract_acceptances
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_invitations_frozen_demo before insert or update or delete on public.invitations
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_capsule_members_frozen_demo before insert or update or delete on public.capsule_members
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_capsule_roster_snapshots_frozen_demo before insert or update or delete on public.capsule_roster_snapshots
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_capsule_contributions_frozen_demo before insert or update or delete on public.capsule_contributions
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_contribution_payloads_frozen_demo before insert or update or delete on public.contribution_payloads
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_media_assets_frozen_demo before insert or update or delete on public.media_assets
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_contribution_reflections_frozen_demo before insert or update or delete on public.contribution_reflections
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_early_open_requests_frozen_demo before insert or update or delete on public.early_open_requests
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_early_open_votes_frozen_demo before insert or update or delete on public.early_open_votes
  for each row execute function app.block_frozen_demo_writes();
create trigger tt10_audit_log_frozen_demo before insert or update or delete on public.audit_log
  for each row execute function app.block_frozen_demo_writes();

-- 10b. Same scope as the parent (11 child tables).
create trigger tt20_capsule_contract_versions_same_scope before insert or update on public.capsule_contract_versions
  for each row execute function app.assert_same_scope();
create trigger tt20_contract_acceptances_same_scope before insert or update on public.contract_acceptances
  for each row execute function app.assert_same_scope();
create trigger tt20_invitations_same_scope before insert or update on public.invitations
  for each row execute function app.assert_same_scope();
create trigger tt20_capsule_members_same_scope before insert or update on public.capsule_members
  for each row execute function app.assert_same_scope();
create trigger tt20_capsule_roster_snapshots_same_scope before insert or update on public.capsule_roster_snapshots
  for each row execute function app.assert_same_scope();
create trigger tt20_capsule_contributions_same_scope before insert or update on public.capsule_contributions
  for each row execute function app.assert_same_scope();
create trigger tt20_contribution_payloads_same_scope before insert or update on public.contribution_payloads
  for each row execute function app.assert_same_scope();
create trigger tt20_media_assets_same_scope before insert or update on public.media_assets
  for each row execute function app.assert_same_scope();
create trigger tt20_contribution_reflections_same_scope before insert or update on public.contribution_reflections
  for each row execute function app.assert_same_scope();
create trigger tt20_early_open_requests_same_scope before insert or update on public.early_open_requests
  for each row execute function app.assert_same_scope();
create trigger tt20_early_open_votes_same_scope before insert or update on public.early_open_votes
  for each row execute function app.assert_same_scope();

-- 10c. Sealed capsule barrier (6 tables for every write, contract versions for insert only).
create trigger tt30_capsule_contributions_sealed before insert or update or delete on public.capsule_contributions
  for each row execute function app.guard_sealed_capsule();
create trigger tt30_contribution_payloads_sealed before insert or update or delete on public.contribution_payloads
  for each row execute function app.guard_sealed_capsule();
create trigger tt30_media_assets_sealed before insert or update or delete on public.media_assets
  for each row execute function app.guard_sealed_capsule();
create trigger tt30_capsule_members_sealed before insert or update or delete on public.capsule_members
  for each row execute function app.guard_sealed_capsule();
create trigger tt30_invitations_sealed before insert or update or delete on public.invitations
  for each row execute function app.guard_sealed_capsule();
create trigger tt30_contract_acceptances_sealed before insert or update or delete on public.contract_acceptances
  for each row execute function app.guard_sealed_capsule();
create trigger tt30_capsule_contract_versions_sealed before insert on public.capsule_contract_versions
  for each row execute function app.guard_sealed_capsule();

-- 10d. Contract version immutability, append-only tables, early-open request rows, capsule lifecycle.
create trigger tt30_capsule_contract_versions_immutable before update or delete on public.capsule_contract_versions
  for each row execute function app.guard_contract_version_immutable();
create trigger tt30_early_open_votes_append_only before update or delete on public.early_open_votes
  for each row execute function app.guard_append_only();
create trigger tt30_contract_acceptances_append_only before update or delete on public.contract_acceptances
  for each row execute function app.guard_append_only();
create trigger tt30_audit_log_append_only before update or delete on public.audit_log
  for each row execute function app.guard_append_only();
create trigger tt30_early_open_requests_eor_row before update or delete on public.early_open_requests
  for each row execute function app.guard_eor_row();
create trigger tt30_capsule_roster_snapshots_append_only before update or delete on public.capsule_roster_snapshots
  for each row execute function app.guard_append_only();
create trigger tt30_capsule_roster_snapshots_insert before insert on public.capsule_roster_snapshots
  for each row execute function app.guard_roster_insert();
create trigger tt30_contribution_reflections_state before insert or update or delete on public.contribution_reflections
  for each row execute function app.guard_reflection_state();
create trigger tt30_capsules_lifecycle before insert or update on public.capsules
  for each row execute function app.guard_capsule_lifecycle();

-- 10e. Payload hash and media limit.
create trigger tt40_contribution_payloads_hash before insert or update on public.contribution_payloads
  for each row execute function app.payload_hash();
create trigger tt40_media_assets_limit before insert or update of contribution_id on public.media_assets
  for each row execute function app.media_limit();

-- 10f. Roster completeness at commit (remediation A1): three DEFERRABLE INITIALLY DEFERRED constraint triggers, all AFTER ... FOR EACH ROW, one function (section 9d). They are
-- queued by the statement and run at COMMIT, after every BEFORE trigger and every immediate constraint of the transaction; a failure aborts the whole transaction.
-- Trigger names sort after tt40, so they also fire last among triggers of the same event.
create constraint trigger tt50_capsules_roster_complete
  after insert or update of kind, status, sealed_at on public.capsules
  deferrable initially deferred
  for each row execute function app.assert_roster_complete();
create constraint trigger tt50_capsule_roster_snapshots_complete
  after insert or delete on public.capsule_roster_snapshots
  deferrable initially deferred
  for each row execute function app.assert_roster_complete();
create constraint trigger tt50_capsule_members_roster_complete
  after insert or update or delete on public.capsule_members
  deferrable initially deferred
  for each row execute function app.assert_roster_complete();

-- ROLLBACK (not executed; additive migration, no data is touched):
--   drop trigger tt50_capsule_members_roster_complete on public.capsule_members;
--   drop trigger tt50_capsule_roster_snapshots_complete on public.capsule_roster_snapshots;
--   drop trigger tt50_capsules_roster_complete on public.capsules;
--   drop trigger tt40_media_assets_limit on public.media_assets;
--   drop trigger tt40_contribution_payloads_hash on public.contribution_payloads;
--   drop trigger tt30_contribution_reflections_state on public.contribution_reflections;
--   drop trigger tt30_capsule_roster_snapshots_insert on public.capsule_roster_snapshots;
--   drop trigger tt30_capsule_roster_snapshots_append_only on public.capsule_roster_snapshots;
--   drop trigger tt30_capsules_lifecycle on public.capsules;
--   drop trigger tt30_early_open_requests_eor_row on public.early_open_requests;
--   drop trigger tt30_audit_log_append_only on public.audit_log;
--   drop trigger tt30_contract_acceptances_append_only on public.contract_acceptances;
--   drop trigger tt30_early_open_votes_append_only on public.early_open_votes;
--   drop trigger tt30_capsule_contract_versions_immutable on public.capsule_contract_versions;
--   drop trigger tt30_capsule_contract_versions_sealed on public.capsule_contract_versions;
--   drop trigger tt30_contract_acceptances_sealed on public.contract_acceptances;
--   drop trigger tt30_invitations_sealed on public.invitations;
--   drop trigger tt30_capsule_members_sealed on public.capsule_members;
--   drop trigger tt30_media_assets_sealed on public.media_assets;
--   drop trigger tt30_contribution_payloads_sealed on public.contribution_payloads;
--   drop trigger tt30_capsule_contributions_sealed on public.capsule_contributions;
--   drop trigger tt20_early_open_votes_same_scope on public.early_open_votes;
--   drop trigger tt20_early_open_requests_same_scope on public.early_open_requests;
--   drop trigger tt20_contribution_reflections_same_scope on public.contribution_reflections;
--   drop trigger tt20_media_assets_same_scope on public.media_assets;
--   drop trigger tt20_contribution_payloads_same_scope on public.contribution_payloads;
--   drop trigger tt20_capsule_contributions_same_scope on public.capsule_contributions;
--   drop trigger tt20_capsule_roster_snapshots_same_scope on public.capsule_roster_snapshots;
--   drop trigger tt20_capsule_members_same_scope on public.capsule_members;
--   drop trigger tt20_invitations_same_scope on public.invitations;
--   drop trigger tt20_contract_acceptances_same_scope on public.contract_acceptances;
--   drop trigger tt20_capsule_contract_versions_same_scope on public.capsule_contract_versions;
--   drop trigger tt10_audit_log_frozen_demo on public.audit_log;
--   drop trigger tt10_early_open_votes_frozen_demo on public.early_open_votes;
--   drop trigger tt10_early_open_requests_frozen_demo on public.early_open_requests;
--   drop trigger tt10_contribution_reflections_frozen_demo on public.contribution_reflections;
--   drop trigger tt10_media_assets_frozen_demo on public.media_assets;
--   drop trigger tt10_contribution_payloads_frozen_demo on public.contribution_payloads;
--   drop trigger tt10_capsule_contributions_frozen_demo on public.capsule_contributions;
--   drop trigger tt10_capsule_roster_snapshots_frozen_demo on public.capsule_roster_snapshots;
--   drop trigger tt10_capsule_members_frozen_demo on public.capsule_members;
--   drop trigger tt10_invitations_frozen_demo on public.invitations;
--   drop trigger tt10_contract_acceptances_frozen_demo on public.contract_acceptances;
--   drop trigger tt10_capsule_contract_versions_frozen_demo on public.capsule_contract_versions;
--   drop trigger tt10_capsules_frozen_demo on public.capsules;
--   drop trigger tt10_profiles_frozen_demo on public.profiles;
--   drop function app.assert_roster_complete();      (after the three tt50 triggers above)
--   drop function app.guard_reflection_state();
--   drop function app.guard_roster_insert();
--   drop function app.media_limit();
--   drop function app.payload_hash();
--   drop function app.guard_capsule_lifecycle();
--   drop function app.guard_eor_row();
--   drop function app.guard_append_only();
--   drop function app.guard_contract_version_immutable();
--   drop function app.guard_sealed_capsule();
--   drop function app.assert_same_scope();
--   drop function app.block_frozen_demo_writes();
--   drop function private.exception_active(text, uuid);
--   drop function private.disable_exception(text, uuid);
--   drop function private.enable_exception(text, uuid);
--   drop table private.exception_tokens;
--   (drop the private objects only after every function that calls private.enable_exception has been dropped or changed)
