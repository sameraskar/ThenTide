-- Purpose: Read helpers (app.owns_active_sandbox, app.is_audience, app.is_audience_of, app.contribution_in_public_output, app.can_read_capsule_meta, app.can_read_payload, app.can_read_media, app.can_read_reflection_parent), COLUMN-LEVEL SELECT privileges (least privilege, see the column-visibility matrix below) and row level security policies per the design's RLS matrix, for every table created by 0002 and 0003. No client INSERT, UPDATE or DELETE privilege or policy exists on any table, and no table-level SELECT is granted to any API role.
-- Requirements: 3.20, 14.4, 14.11, 14.12, 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.17, 27.18, 27.19, 27.20, 27.21, 27.22, 27.45 (design.md: "Read helper functions", "RLS and privilege model", "Policy matrix", "Function registry (b)").
-- Rollback: additive only. Drop the policies, revoke the column SELECT grants, then drop the eight functions (commented script at the end of this file). RLS stays enabled (it was enabled by 0002 and 0003; this migration does not change that).
--
-- Remediation 2026-11-22 (KH-4): "active sandbox" now means expires_at > now() AND retired_at is null in app.owns_active_sandbox and in the policy
-- demo_sandboxes_select_own (retired_at is added by 0002 and is used only inside the policy and the helper, it is not in the column SELECT grant).
--
-- SECURITY REVIEW (read before approving)
--
--   Privilege changes made by this migration:
--     * GRANT SELECT (column list) on the 16 readable tables, COLUMN-LEVEL ONLY (anon and/or authenticated, see the matrix below). No table-level SELECT is granted
--       to any API role, so a column that is not listed is unreadable even for a row that passes the policy. Nothing else is granted on any table. INSERT, UPDATE,
--       DELETE, TRUNCATE, REFERENCES and TRIGGER are revoked again (idempotent safety net) from anon, authenticated and public on all 19 tables, and so is any
--       pre-existing table-level or column-level SELECT (step 3 revokes SELECT first, so the grants below are the complete, exact SELECT surface).
--     * GRANT EXECUTE to anon, authenticated on exactly eight new functions (RLS policy expressions run as the invoking role): app.owns_active_sandbox(uuid),
--       app.is_audience(public.capsules), app.is_audience_of(uuid), app.contribution_in_public_output(public.capsule_contributions),
--       app.can_read_capsule_meta(public.capsules), app.can_read_payload(uuid), app.can_read_media(public.media_assets), app.can_read_reflection_parent(uuid).
--       Each is STABLE SECURITY DEFINER, set search_path = '', with "revoke all ... from public, anon, authenticated" before the grant. "grant usage on schema app"
--       was already done by 0004 and is not repeated. The two functions app.is_audience_of and app.can_read_reflection_parent exist so that NO policy contains a
--       sub-select on another table (see "Policy privilege semantics").
--     * No grant to service_role (it keeps its Supabase defaults and bypasses RLS). No extension, no pg_net, pg_cron or pgtap.
--
--   Per table (RLS on = every table, enabled by 0002/0003 and re-asserted below; "no policy" means deny-by-default):
--     profiles                    RLS on. SELECT to authenticated. Policy profiles_select_scoped: own row (demo_scope none, auth_user_id = auth.uid()) or sandbox rows of the caller's active sandbox. No anon access. The public columns for everybody come from view public_profiles (task 7.1).
--     admin_users                 RLS on. NO grant, NO policy (Req 27.34, 27.35).
--     demo_templates              RLS on. NO grant, NO policy (no client access).
--     demo_sandboxes              RLS on. SELECT to authenticated. Policy demo_sandboxes_select_own: owner_id = auth.uid() and expires_at > now() and retired_at is null (own active sandbox).
--     capsules                    RLS on. SELECT to anon, authenticated. Policy capsules_select: showcase rows; own active sandbox rows; scope none rows through app.can_read_capsule_meta (audience or Public_Output).
--     capsule_contract_versions   RLS on. SELECT to anon, authenticated. Policies *_select_showcase (showcase rows) and *_select_scoped (authenticated: audience of the capsule, or own sandbox).
--     contract_acceptances        RLS on. Same two policies and grants as capsule_contract_versions.
--     invitations                 RLS on. Same two policies and grants; the scoped policy also lets the Invitee read the Invitee's own row (requires app.is_full_user()).
--     capsule_members             RLS on. Same two policies and grants as capsule_contract_versions (audience of the capsule, or own sandbox).
--     capsule_roster_snapshots    RLS on. Same two policies and grants as capsule_contract_versions.
--     capsule_contributions       RLS on. SELECT to anon, authenticated. Policies capsule_contributions_select_showcase (showcase rows with moderation_state visible) and capsule_contributions_select_scoped (scope none: audience of the capsule, or Public_Output; or own sandbox). METADATA only; the payload is in contribution_payloads.
--     contribution_payloads       RLS on. SELECT to anon, authenticated. Policy contribution_payloads_select: scope predicate AND app.can_read_payload(contribution_id). No Admin clause and no Admin policy (Req 27.45).
--     media_assets                RLS on. SELECT to anon, authenticated. Policy media_assets_select: scope predicate AND app.can_read_media(row).
--     contribution_reflections    RLS on. SELECT to anon, authenticated. Policy contribution_reflections_select: scope predicate, visible reflection, visible parent, and (audience of an OPENED capsule, or the parent is in Public_Output).
--     early_open_requests         RLS on. SELECT to anon, authenticated. Policies *_select_showcase and *_select_scoped (audience of the capsule, or own sandbox).
--     early_open_votes            RLS on. Same two policies and grants as early_open_requests.
--     audit_log                   RLS on. SELECT to authenticated. Policy audit_log_select_admin: app.is_admin() and (demo_scope none, or own active sandbox). Admins only (Req 27.32).
--     worker_errors               RLS on. NO grant, NO policy (service role only).
--     content_blocklist           RLS on. SELECT to authenticated. Policy content_blocklist_select_admin: app.is_admin() (matrix: ADM R).
--
-- COLUMN-VISIBILITY MATRIX (remediation A1; least privilege; this is the complete SELECT surface of the API roles)
--
--   Why column grants: RLS filters ROWS only. A table-level SELECT would let every role that passes the row policy read EVERY column of the row (for example
--   capsules.owner_id, capsule_contributions.ai_processing_consent, moderation_state, sandbox_id, voter_id). So no table-level SELECT exists; each role gets
--   "grant select (column list)". Where the same role is both an "audience" and a public viewer (anon and authenticated both read Public_Output and showcase
--   rows; authenticated also covers the audience), a column grant cannot tell the two apart. Rule used: a column may be granted to a role only if it is safe for
--   EVERY audience that can pass a row policy of that role. A column that only the audience (or only the author) may see is NOT granted at all; it is served
--   by the SECURITY DEFINER read RPCs the design already prescribes (get_capsule_overview, get_timeline, list_recent_public_capsules, get_presentation, the
--   author's own edit/read RPCs), which check the audience themselves. This is the simplest mechanism that works: no views are needed (a security-definer view in
--   public would trigger the Supabase security_definer_view advisory; a security_invoker view would still need these column grants).
--   Audiences: AV = anonymous visitor (anon); NM = signed-in non-member and anonymous demo session (authenticated); PUB = any viewer of a row in Public_Output or
--   the Showcase_Demo; AUD = audience (personal owner, group Accepted_Member incl. creator); INV = invitee; SBX = sandbox operator (own active sandbox); ADM = admin.
--   Identity columns (user, author, voter, requester, inviter, invitee ids): the public side (anon) never receives them from these tables. Identities of
--   persons reach anon only through public_profiles (task 7.1) and the read RPCs. For authenticated, identity columns are granted ONLY on tables whose rows are
--   audience-only (members, roster, acceptances, invitations, votes, requests), on capsule_contributions.author_id (Req 27.19: the audience reads "author") and on
--   contribution_reflections.author_id (the "Now" author shown to the audience). The last two rows are also readable by a signed-in non-member for Public_Output
--   rows (see "Fields exposed on purpose").
--
--   Table / readable by                     Columns granted                                                                          Columns NOT granted (and why)
--   capsules  (anon, authenticated; rows: showcase, own sandbox, audience, Public_Output)
--     AV, NM, PUB, AUD, SBX, ADM(public)    id, kind, title, description, status, visibility, filling_window, opening_horizon,       owner_id (identity; owner = the audience itself for a personal capsule;
--                                           draft_allowed_types, draft_event_id, event_id, filling_started_at, sealing_deadline,    group creator is capsule_members.is_creator); initial_opens_at (early-opening
--                                           sealed_at, opens_at, opened_at, cancelled_at, in_force_version, created_at,             audit); public_release_checked_at (moderation/release internals);
--                                           demo_scope, snapshot_label                                                              showcase_group_key, sandbox_id (demo internals)
--   capsule_contract_versions  (showcase rows: anon, authenticated; scope none / sandbox rows: authenticated, AUD / SBX)
--     AV (showcase only)                    capsule_id, version_no, canonical_text, canonical_sha256, filling_window,                proposed_by (identity), sandbox_id
--                                           sealing_deadline, opening_horizon, visibility, allowed_types, linked_event_id,
--                                           created_at, demo_scope
--     AUD, SBX, NM (showcase only)          the anon list plus proposed_by                                                           sandbox_id
--   contract_acceptances  (same row rules)
--     AV                                    capsule_id, version_no, accepted_at, simulated, demo_scope                              user_id, sandbox_id
--     AUD, SBX                              the anon list plus user_id                                                              sandbox_id
--   invitations  (showcase: anon, authenticated; AUD roster view of statuses; INV own row; SBX)
--     AV                                    id, capsule_id, status, created_at, expires_at, responded_at, accepted_version,          invitee_id, inviter_id, sandbox_id
--                                           simulated, demo_scope
--     AUD, INV (own row), SBX               the anon list plus invitee_id, inviter_id                                               sandbox_id
--   capsule_members  (same row rules as contract versions)
--     AV                                    capsule_id, accepted_version, accepted_at, is_creator, demo_scope                       user_id, invitation_id, sandbox_id
--     AUD, SBX                              the anon list plus user_id, invitation_id                                               sandbox_id
--   capsule_roster_snapshots
--     AV                                    capsule_id, frozen_at, demo_scope                                                       user_id, sandbox_id
--     AUD, SBX                              the anon list plus user_id                                                              sandbox_id
--   capsule_contributions  (METADATA; anon + authenticated; rows: showcase visible, AUD every state, Public_Output, SBX)
--     AV, PUB                               id, capsule_id, content_type, created_at, demo_scope, snapshot_label                    author_id, publish_publicly, ai_processing_consent, event_id, source_item_type,
--                                                                                                                                   source_item_id, content_check_status, ai_status, moderation_state, sandbox_id
--     AUD, SBX, NM (Public_Output rows)     the anon list plus author_id                                                            the rest as above (consents, moderation, AI and check status: author or admin
--                                                                                                                                   RPCs only; ADM has no table path at all, Req 27.45 matrix "RPC only")
--   contribution_payloads  (anon, authenticated; only through app.can_read_payload; no ADM path)
--     AUD (DRAFT/FILLING/OPENED), author     contribution_id, body_text, video_url, image_description, updated_at, demo_scope      payload_sha256 (integrity metadata, trigger-maintained), sandbox_id
--     (CANCELLED / own restricted), PUB (Public_Output)
--   media_assets  (anon, authenticated; only through app.can_read_media; no ADM path)
--     same audiences as payloads             id, contribution_id, mime_type, size_bytes, width_px, height_px, created_at,           bucket, storage_path (bytes only through media-url with a signed URL),
--                                           demo_scope                                                                              checksum_sha256, sandbox_id
--   contribution_reflections  (anon, authenticated; rows: visible reflection of an OPENED capsule for AUD, or parent in Public_Output)
--     AV, PUB                               id, contribution_id, body, created_at, demo_scope                                       author_id, moderation_state, sandbox_id
--     AUD, SBX, NM (Public_Output rows)     the anon list plus author_id                                                            moderation_state, sandbox_id
--   early_open_requests  (showcase: anon, authenticated; AUD; SBX)
--     AV                                    id, capsule_id, proposed_open_at, status, created_at, expires_at, closed_at,             requested_by, sandbox_id
--                                           demo_scope, snapshot_label
--     AUD, SBX                              the anon list plus requested_by                                                         sandbox_id
--   early_open_votes  (same row rules)
--     AV                                    request_id, capsule_id, decision, voted_at, simulated, demo_scope                       voter_id (voter identity), sandbox_id
--     AUD, SBX                              the anon list plus voter_id (Req 7.21 lists non-voters; Req 27.19 votes are audience data)   sandbox_id
--   profiles  (authenticated only; own row, or sandbox persona rows of the caller's own active sandbox; no anon; public fields: view public_profiles, 7.1)
--     own / SBX                             id, auth_user_id, kind, handle, display_name, bio, avatar_path, theme_preference,       sandbox_id
--                                           event_room_notice_ack_at, created_at, updated_at, demo_scope
--   demo_sandboxes  (authenticated only; own active sandbox)
--     SBX                                   id, clock_at, created_at, expires_at                                                    owner_id (= auth.uid() anyway), template_id (internal)
--   audit_log  (authenticated; app.is_admin() in the policy)
--     ADM                                   id, actor_id, actor_kind, action, target_type, target_id, metadata, created_at,         sandbox_id
--                                           demo_scope
--   content_blocklist  (authenticated; app.is_admin() in the policy)
--     ADM                                   id, term, created_at                                                                    (none)
--   admin_users, demo_templates, worker_errors: no grant of any kind (unchanged).
--
--   Fields exposed on purpose (each is deliberate; the owner should confirm them at review):
--     * capsules.title, description, status, visibility and the date columns to PUB: "capsule title and dates" of a Public_Output capsule (design policy matrix
--       notes; Req 14.4, 27.20, 27.22). status is the stored value (the Effective_Status comes from the RPCs). event_id, draft_event_id and draft_allowed_types are
--       granted because they carry no personal data and the group creator needs the DRAFT terms before contract version 1 exists (design: draft terms live on capsules); a DRAFT or
--       private capsule is never readable by PUB, so only Public_Output capsules (OPENED, public) or fake showcase rows expose them. in_force_version is a number.
--     * capsules.demo_scope and snapshot_label (and the same two columns on the other demo-capable tables) to everybody who reads the row: Req 20.5 and 20.32
--       require the "Demo" label and the snapshot label of every displayed Showcase_Demo record, so the client must see them. sandbox_id is never granted.
--     * capsule_contributions.author_id and contribution_reflections.author_id to AUTHENTICATED (not anon): Req 27.19 lets the audience read the author of
--       sealed Contribution metadata directly. A column grant cannot separate audience from signed-in non-member, so a signed-in viewer can also read the author id
--       of a Public_Output row. That row was published with the author's Public_Consent (Req 14.5, 14.7) and the author's handle and display name are public
--       Profile fields for every actor (Req 27.10), so no new fact is exposed; anon does not receive the column.
--     * early_open_votes.voter_id and early_open_requests.requested_by to AUD only (authenticated; no Public_Output row exists for these tables, anon sees none):
--       Req 7.20 retained record and Req 7.21 (the list of members who have not voted).
--     * contract_acceptances.user_id, capsule_members.user_id, capsule_roster_snapshots.user_id, invitations.invitee_id and inviter_id to AUD: design matrix "roster view of
--       statuses", Req 27.19 (Member_Roster, contract), 27.21 (INV reads only the own Invitation row and the inviter's public profile fields).
--     * contribution_payloads.updated_at: needed for an "edited" marker while a contribution is editable (Req 4).
--     * media_assets.mime_type, size_bytes, width_px, height_px: descriptors needed to lay out an image before the signed URL is requested (Req 4.12, 27.27).
--   Data the app still needs but that is NOT in a direct column grant (must come from SECURITY DEFINER RPCs added by later tasks, each checking the audience):
--     owner_id and initial_opens_at of a capsule (get_capsule_overview), the author's own publish_publicly, ai_processing_consent, moderation_state,
--     content_check_status, ai_status, event_id and source link of a contribution (the author-facing read RPC of the Contribution tasks, Req 4.4, 14.9, 28.2),
--     votes and requests identities for anon on the showcase (get_capsule_overview), reflection and contribution authors for anon (get_presentation).
--     Clients must therefore name columns explicitly: "select *" and filters or ordering on a non-granted column fail with "permission denied" (fail closed).
--
-- POLICY PRIVILEGE SEMANTICS (verified from PostgreSQL behaviour, not executed here):
--   * Columns referenced by a policy USING expression on the table being read (for example demo_scope, sandbox_id, invitee_id, moderation_state, and the whole-row
--     argument of app.can_read_capsule_meta(capsules)) do NOT need SELECT privilege for the invoking role. Policy quals are attached by the rewriter after the
--     privilege set of the user's own query was fixed, and the executor checks only the columns of the user's own query. Granting a column to a role is therefore
--     never required just because a policy mentions it.
--   * Functions called from a policy run with their own privileges: the eight helpers are SECURITY DEFINER (owner postgres, which bypasses RLS and holds all column
--     privileges), so they read every column they need regardless of the API role's grants.
--   * A sub-select inside a policy is different: it is a separate relation reference that is checked against the invoking role's table and column privileges
--     (and its whole-row arguments need SELECT on every column of that table). The earlier draft used such sub-selects on public.capsules and
--     public.capsule_contributions and passed whole rows to app.is_audience and app.contribution_in_public_output; with column grants those sub-selects would
--     fail. They are therefore replaced by app.is_audience_of(capsule_id) and app.can_read_reflection_parent(contribution_id) (SECURITY DEFINER), so every policy
--     reads only its own table's columns plus definer functions.
--   * If the first point were wrong the failure mode is fail-closed (permission denied), never a leak. The behaviour is to be confirmed by the deferred pgTAP
--     tests (DEFERRED, not run); it is not claimed as tested.
--
-- Review notes:
--  * Depends on 0001, 0002, 0003 (all must be applied before) and 0004 (app.is_full_user, app.is_admin, app.capsule_state, grant usage on schema app).
--    Execution role: must run as postgres (precondition block below). The SECURITY DEFINER helpers read RLS-enabled tables as the owner (postgres bypasses RLS), so
--    they never recurse through a policy. No policy contains a sub-select on another table any more (remediation A1): audience and reflection-parent checks go through
--    app.is_audience_of and app.can_read_reflection_parent, so no policy depends on the invoking role's privileges on a second table.
--  * Scope predicate (design principle 3): every policy starts from the demo_scope column: scope none is the normal rule, showcase rows are readable, sandbox
--    rows only through app.owns_active_sandbox(sandbox_id), template rows are never granted. Showcase rows with payload (payloads, media, reflections) still go
--    through the sealed barrier because they use app.can_read_payload / Public_Output.
--  * Design deviation 1 (signatures): the design writes the helpers with a "(contribution)" or "(asset)" argument. app.can_read_payload takes the contribution id
--    (uuid) because the payload table only carries contribution_id and the helper must read the contribution row bypassing RLS. app.can_read_media takes the
--    public.media_assets row (it calls can_read_payload with the row's contribution_id). is_audience, can_read_capsule_meta take public.capsules rows and
--    contribution_in_public_output takes a public.capsule_contributions row, as the design says. app.can_read_target (event and AI targets) is not created here.
--  * Design deviation 2 (invitee branch): the design lists "Invitee with an effective INVITED invitation" in can_read_capsule_meta, but the matrix and Req 27.21
--    give the Invitee only the limited get_capsule_overview RPC and no table access to capsules. Using the helper in the capsules policy with that branch would
--    expose every column of the capsules row to an Invitee. The branch is therefore NOT in the helper; the Invitee reads through the RPC (task 13.3).
--  * Design deviation 3 (restricted and quarantined): can_read_payload hides quarantined contributions from every actor, and shows a restricted contribution only
--    to its author (design text: hidden from every actor except the author's own view of their restricted content), and never while the capsule is SEALED.
--    can_read_payload also returns false when the contribution and its capsule have different demo_scope values (fail closed until the scope trigger of 5.11 exists)
--    and for template rows.
--  * Design deviation 4 (generic showcase row): the matrix row "Any demo_scope='showcase' row: R" is applied to the capsule-side tables (capsules, contract versions,
--    acceptances, invitations, members, roster snapshots, contributions metadata, early-open tables) for anon and authenticated, because the Showcase_Demo is public.
--    Payloads, media and reflections of showcase rows keep the sealed barrier. profiles showcase personas are exposed only by the public_profiles view (task 7.1).
--  * Design deviation 5 (sandbox reflections): in the caller's own sandbox, reflections of an OPENED capsule are readable even when the caller is not the audience
--    (demo personas own some sandbox capsules), consistent with the matrix cell "own sandbox". Payloads and media have no such extension.
--  * Design deviation 6 (audit_log sandbox rows): the generic matrix row would let a sandbox owner read sandbox audit rows, but Req 27.32 allows only Admins to read
--    audit_log. The policy therefore needs app.is_admin() in both scope branches (Admin reads scope none, or the Admin's own sandbox, Req 20.9).
--  * Column grants (remediation A1): SELECT is column-level, see the column-visibility matrix. Clients cannot use select=* on these tables (permission denied, fail
--    closed) and cannot filter or order by a non-granted column; they name the granted columns or call the read RPCs. Contribution metadata is shown to the whole
--    audience without a moderation filter (Req 27.19 needs it while SEALED); only the public branch requires moderation_state visible, and moderation_state itself is
--    not a granted column. Later tables follow the same rule: a SELECT grant on a new table lists columns.
--  * Design deviation 7 (two extra helpers): app.is_audience_of(uuid) and app.can_read_reflection_parent(uuid) are not in the design's helper list. They are thin
--    SECURITY DEFINER wrappers (is_audience of the capsule with the given id; the reflection parent rule of the former policy sub-select) that keep policies free of
--    sub-selects on other tables, which column grants would otherwise break (see "Policy privilege semantics"). Their behaviour equals the former sub-selects.
--  * Downstream impact: supabase/tests/database/catalogue.test.sql counts the 0005 SECURITY DEFINER functions in a comment; the real number is 8 helper functions
--    (app.owns_active_sandbox, app.is_audience, app.is_audience_of, app.contribution_in_public_output, app.can_read_capsule_meta, app.can_read_payload, app.can_read_media,
--    app.can_read_reflection_parent), and a lower-bound assertion remains correct. Migration 0006 and the other pgTAP files do not read these tables as an API role. The later public_profiles view (7.1) must not rely on table grants of
--    anon or authenticated on profiles (own-row columns only); tasks that add read RPCs must return the fields listed under "Data the app still needs".
--  * Forward references (NOT created here; no later table is created by this migration):
--      - events, event_records, event_posts, event_sources, event_follows, source_cards, source_domain_policies, notifications, reports, moderation_actions,
--        annual_records, annual_record_items, ai_* and then_now_presentations: each is created with RLS and its SELECT policy by the task that creates the table (events: 19.1; notifications: 13.1; reports, moderation,
--        AI, source cards and annual records: their own table tasks). Their policies use the helpers defined here.
--      - app.can_read_target(type, id) (design) is added by the task that creates source_cards or the AI target tables (23.x and 25.x); it must call can_read_payload / can_read_capsule_meta.
--      - Source_Cards of a contribution parent (matrix "source_cards (contribution parent)") use can_read_payload: policy added with the source_cards table.
--      - Event-linked clauses: none of the eight helpers reads an event table, so no clause is pending in them. capsules.event_id and the related FKs are added by task 19.1.
--      - public_profiles view and its grants: task 7.1. get_capsule_overview (Invitee view) and the other read RPCs: tasks 13.3 and later.
--      - Triggers (immutability, scope, append-only): task 5.11. Storage policies (staging upload, app.staging_upload_allowed): tasks 11.x.

-- Precondition: fail fast, before any change, unless the migration runs as postgres.
DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'migration 0005_read_helpers_rls must run as postgres, but current_user is %',
      current_user
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

-- 1. Read helpers (STABLE, SECURITY DEFINER, search_path = '') ---------------------------------------------------------------------------------

-- app.owns_active_sandbox(p_sandbox_id): the caller (auth.uid()) owns the sandbox and it has not expired (real clock, as in app.require_demo_operator).
create function app.owns_active_sandbox(p_sandbox_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_sandbox_id is not null
    and auth.uid() is not null
    and exists (
      select 1
      from public.demo_sandboxes s
      where s.id = p_sandbox_id
        and s.owner_id = auth.uid()
        and s.expires_at > now()
        and s.retired_at is null
    )
$$;
revoke all on function app.owns_active_sandbox(uuid) from public, anon, authenticated;
grant execute on function app.owns_active_sandbox(uuid) to anon, authenticated;
comment on function app.owns_active_sandbox(uuid) is 'True when auth.uid() owns the unexpired, unretired Demo_Sandbox. RLS helper; EXECUTE for anon and authenticated.';

-- app.is_audience(c): personal capsule -> owner; group capsule -> member (capsule_members). Annual capsules have no audience. Template rows: false.
-- Scope none and showcase rows need a full user (anonymous sessions are not members); sandbox rows need the caller to own the active sandbox.
create function app.is_audience(c public.capsules)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case
      when auth.uid() is null then false
      when c.demo_scope = 'template'::app.demo_scope then false
      when c.demo_scope = 'sandbox'::app.demo_scope and not app.owns_active_sandbox(c.sandbox_id) then false
      when c.demo_scope <> 'sandbox'::app.demo_scope and not app.is_full_user() then false
      when c.kind = 'personal'::app.capsule_kind then c.owner_id = auth.uid()
      when c.kind = 'group'::app.capsule_kind then exists (
        select 1
        from public.capsule_members m
        where m.capsule_id = c.id
          and m.user_id = auth.uid()
      )
      else false
    end,
    false)
$$;
revoke all on function app.is_audience(public.capsules) from public, anon, authenticated;
grant execute on function app.is_audience(public.capsules) to anon, authenticated;
comment on function app.is_audience(public.capsules) is 'Owner of a personal capsule or member of a group capsule (full user, or own active sandbox). RLS helper; EXECUTE for anon and authenticated.';

-- app.contribution_in_public_output(c): Public_Output (Req 14.4 to 14.7, 19.12, 20.32). Capsule PUBLIC_ON_OPENING, Effective_Status OPENED, release check done,
-- Public_Consent (group: publish_publicly; personal and annual: the capsule visibility already checked), content check passed, moderation visible, scope none or
-- showcase (contribution and capsule must have the same scope; fail closed otherwise).
create function app.contribution_in_public_output(c public.capsule_contributions)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cap public.capsules;
begin
  select * into cap from public.capsules where id = c.capsule_id;
  if not found then
    return false;
  end if;

  return coalesce(
    cap.visibility = 'PUBLIC_ON_OPENING'::app.visibility
    and cap.public_release_checked_at is not null
    and cap.demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
    and c.demo_scope = cap.demo_scope
    and (app.capsule_state(cap)).status = 'OPENED'::app.capsule_status
    and (cap.kind <> 'group'::app.capsule_kind or c.publish_publicly)
    and c.content_check_status = 'passed'::app.content_check
    and c.moderation_state = 'visible'::app.moderation_state,
    false);
end
$$;
revoke all on function app.contribution_in_public_output(public.capsule_contributions) from public, anon, authenticated;
grant execute on function app.contribution_in_public_output(public.capsule_contributions) to anon, authenticated;
comment on function app.contribution_in_public_output(public.capsule_contributions) is 'True when the contribution is in Public_Output (public, opened, released, consented, checked, visible, scope none or showcase). RLS helper; EXECUTE for anon and authenticated.';

-- app.can_read_capsule_meta(c): capsule row readable (metadata). Template: never. Showcase: yes. Sandbox: the caller owns the active sandbox.
-- Scope none: audience, or the capsule appears in Public_Output (PUBLIC_ON_OPENING with at least one contribution in Public_Output).
-- The Invitee branch of the design is deliberately absent (deviation 2).
create function app.can_read_capsule_meta(c public.capsules)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case c.demo_scope
      when 'template'::app.demo_scope then false
      when 'showcase'::app.demo_scope then true
      when 'sandbox'::app.demo_scope then app.owns_active_sandbox(c.sandbox_id)
      else
        app.is_audience(c)
        or (
          c.visibility = 'PUBLIC_ON_OPENING'::app.visibility
          and exists (
            select 1
            from public.capsule_contributions cc
            where cc.capsule_id = c.id
              and app.contribution_in_public_output(cc)
          )
        )
    end,
    false)
$$;
revoke all on function app.can_read_capsule_meta(public.capsules) from public, anon, authenticated;
grant execute on function app.can_read_capsule_meta(public.capsules) to anon, authenticated;
comment on function app.can_read_capsule_meta(public.capsules) is 'Capsule row readable: showcase, own sandbox, audience, or in Public_Output. No Invitee branch (Invitees use get_capsule_overview). RLS helper; EXECUTE for anon and authenticated.';

-- app.can_read_payload(p_contribution_id): the Read-permission decision (Req 3.20, 14.11, 27.17 to 27.20, 27.45). st = Effective_Status of the capsule.
--   st DRAFT or FILLING: audience.  st OPENED: audience, or the contribution is in Public_Output.  st CANCELLED: the author.  st SEALED: ALWAYS false.
-- There is NO Admin clause: an Admin who is also a member or author is treated only as that member or author. Quarantined: false for everybody.
-- Restricted: only the author's own view. Template rows and rows whose scope differs from the capsule scope: false. Sandbox rows need app.owns_active_sandbox.
create function app.can_read_payload(p_contribution_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.capsule_contributions;
  cap public.capsules;
  st app.capsule_status;
  v_uid uuid := auth.uid();
  v_author boolean;
begin
  if p_contribution_id is null then
    return false;
  end if;

  select * into c from public.capsule_contributions where id = p_contribution_id;
  if not found then
    return false;
  end if;
  select * into cap from public.capsules where id = c.capsule_id;
  if not found then
    return false;
  end if;

  if c.demo_scope = 'template'::app.demo_scope
     or cap.demo_scope = 'template'::app.demo_scope
     or c.demo_scope <> cap.demo_scope then
    return false;
  end if;
  if c.demo_scope = 'sandbox'::app.demo_scope and not app.owns_active_sandbox(c.sandbox_id) then
    return false;
  end if;

  st := (app.capsule_state(cap)).status;
  if st is null or st = 'SEALED'::app.capsule_status then
    return false;                                                             -- sealed barrier (Req 3.20, 27.18)
  end if;

  if c.moderation_state = 'quarantined'::app.moderation_state then
    return false;
  end if;

  v_author := v_uid is not null
    and c.author_id = v_uid
    and (c.demo_scope = 'sandbox'::app.demo_scope or app.is_full_user());
  if c.moderation_state = 'restricted'::app.moderation_state then
    return v_author;                                                          -- only the author's own view of restricted content
  end if;

  if st in ('DRAFT'::app.capsule_status, 'FILLING'::app.capsule_status) then
    return coalesce(app.is_audience(cap), false);
  elsif st = 'OPENED'::app.capsule_status then
    return coalesce(app.is_audience(cap), false) or coalesce(app.contribution_in_public_output(c), false);
  elsif st = 'CANCELLED'::app.capsule_status then
    return coalesce(v_author, false);
  end if;
  return false;
end
$$;
revoke all on function app.can_read_payload(uuid) from public, anon, authenticated;
grant execute on function app.can_read_payload(uuid) to anon, authenticated;
comment on function app.can_read_payload(uuid) is 'Read-permission decision for a contribution payload: false while SEALED, audience while DRAFT/FILLING/OPENED, Public_Output when OPENED, author when CANCELLED. No Admin clause. RLS helper; EXECUTE for anon and authenticated.';

-- app.can_read_media(a): a media asset is readable exactly when its parent contribution payload is (Req 4.12, 27.27), within the asset's own scope.
create function app.can_read_media(a public.media_assets)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    a.demo_scope <> 'template'::app.demo_scope
    and (a.demo_scope <> 'sandbox'::app.demo_scope or app.owns_active_sandbox(a.sandbox_id))
    and app.can_read_payload(a.contribution_id),
    false)
$$;
revoke all on function app.can_read_media(public.media_assets) from public, anon, authenticated;
grant execute on function app.can_read_media(public.media_assets) to anon, authenticated;
comment on function app.can_read_media(public.media_assets) is 'Media asset readable when its parent contribution payload is readable (app.can_read_payload). RLS helper; EXECUTE for anon and authenticated.';

-- app.is_audience_of(p_capsule_id): app.is_audience of the capsule with that id; false when the capsule does not exist. Used by the policies of the capsule-side tables
-- in place of a sub-select on public.capsules (the invoking role has only column grants on that table, see "Policy privilege semantics").
create function app.is_audience_of(p_capsule_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select app.is_audience(c) from public.capsules c where c.id = p_capsule_id),
    false)
$$;
revoke all on function app.is_audience_of(uuid) from public, anon, authenticated;
grant execute on function app.is_audience_of(uuid) to anon, authenticated;
comment on function app.is_audience_of(uuid) is 'app.is_audience of the capsule with the given id (false if missing). RLS helper; EXECUTE for anon and authenticated.';

-- app.can_read_reflection_parent(p_contribution_id): the parent rule of contribution_reflections (formerly a sub-select in the policy): the parent contribution is
-- visible and either the capsule is OPENED and the caller is its audience (or the capsule is a sandbox capsule, deviation 5), or the parent is in Public_Output.
create function app.can_read_reflection_parent(p_contribution_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select cc.moderation_state = 'visible'::app.moderation_state
        and (
          (
            (app.is_audience(cap) or cap.demo_scope = 'sandbox'::app.demo_scope)
            and (app.capsule_state(cap)).status = 'OPENED'::app.capsule_status
          )
          or app.contribution_in_public_output(cc)
        )
     from public.capsule_contributions cc
     join public.capsules cap on cap.id = cc.capsule_id
     where cc.id = p_contribution_id),
    false)
$$;
revoke all on function app.can_read_reflection_parent(uuid) from public, anon, authenticated;
grant execute on function app.can_read_reflection_parent(uuid) to anon, authenticated;
comment on function app.can_read_reflection_parent(uuid) is 'Parent rule of contribution_reflections: visible parent, and OPENED for the audience (or sandbox), or the parent is in Public_Output. RLS helper; EXECUTE for anon and authenticated.';

-- 2. Row level security (idempotent re-assertion) and privilege baseline ---------------------------------------------------------------------

alter table public.demo_templates enable row level security;
alter table public.demo_sandboxes enable row level security;
alter table public.profiles enable row level security;
alter table public.admin_users enable row level security;
alter table public.capsules enable row level security;
alter table public.capsule_contract_versions enable row level security;
alter table public.contract_acceptances enable row level security;
alter table public.invitations enable row level security;
alter table public.capsule_members enable row level security;
alter table public.capsule_roster_snapshots enable row level security;
alter table public.capsule_contributions enable row level security;
alter table public.contribution_payloads enable row level security;
alter table public.media_assets enable row level security;
alter table public.contribution_reflections enable row level security;
alter table public.early_open_requests enable row level security;
alter table public.early_open_votes enable row level security;
alter table public.audit_log enable row level security;
alter table public.worker_errors enable row level security;
alter table public.content_blocklist enable row level security;

-- No client write privilege of any kind on any of the 19 tables (also withheld by 0001 default privileges and revoked by 0002 and 0003; asserted again here).
revoke insert, update, delete, truncate, references, trigger on table
  public.demo_templates, public.demo_sandboxes, public.profiles, public.admin_users, public.capsules, public.capsule_contract_versions,
  public.contract_acceptances, public.invitations, public.capsule_members, public.capsule_roster_snapshots, public.capsule_contributions,
  public.contribution_payloads, public.media_assets, public.contribution_reflections, public.early_open_requests, public.early_open_votes,
  public.audit_log, public.worker_errors, public.content_blocklist
  from anon, authenticated, public;

-- 3. SELECT grants (only tables with a read rule; admin_users, demo_templates and worker_errors get none) ------------------------------------

-- Start from zero SELECT (also clears every column privilege of these tables), then grant exactly the columns of the column-visibility matrix in the header.
-- There is no table-level SELECT grant anywhere in this file.
revoke select on table
  public.demo_templates, public.demo_sandboxes, public.profiles, public.admin_users, public.capsules, public.capsule_contract_versions,
  public.contract_acceptances, public.invitations, public.capsule_members, public.capsule_roster_snapshots, public.capsule_contributions,
  public.contribution_payloads, public.media_assets, public.contribution_reflections, public.early_open_requests, public.early_open_votes,
  public.audit_log, public.worker_errors, public.content_blocklist
  from anon, authenticated, public;

-- capsules: public-safe set (Public_Output capsule title and dates, showcase labels). No owner_id, initial_opens_at, public_release_checked_at,
-- showcase_group_key, sandbox_id.
grant select (
  id, kind, title, description, status, visibility, filling_window, opening_horizon, draft_allowed_types, draft_event_id, event_id,
  filling_started_at, sealing_deadline, sealed_at, opens_at, opened_at, cancelled_at, in_force_version, created_at, demo_scope, snapshot_label
) on table public.capsules to anon, authenticated;

-- capsule_contract_versions: anon reads showcase rows only; authenticated adds proposed_by. No sandbox_id.
grant select (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types,
  linked_event_id, created_at, demo_scope
) on table public.capsule_contract_versions to anon;
grant select (
  capsule_id, version_no, canonical_text, canonical_sha256, filling_window, sealing_deadline, opening_horizon, visibility, allowed_types,
  linked_event_id, proposed_by, created_at, demo_scope
) on table public.capsule_contract_versions to authenticated;

-- contract_acceptances: anon (showcase rows) without user_id; authenticated (audience, sandbox) with user_id. No sandbox_id.
grant select (capsule_id, version_no, accepted_at, simulated, demo_scope) on table public.contract_acceptances to anon;
grant select (capsule_id, version_no, user_id, accepted_at, simulated, demo_scope) on table public.contract_acceptances to authenticated;

-- invitations: anon (showcase rows) without invitee_id and inviter_id; authenticated (audience roster view, the Invitee's own row, sandbox) with them. No sandbox_id.
grant select (id, capsule_id, status, created_at, expires_at, responded_at, accepted_version, simulated, demo_scope) on table public.invitations to anon;
grant select (
  id, capsule_id, invitee_id, inviter_id, status, created_at, expires_at, responded_at, accepted_version, simulated, demo_scope
) on table public.invitations to authenticated;

-- capsule_members: anon (showcase rows) without user_id and invitation_id. No sandbox_id.
grant select (capsule_id, accepted_version, accepted_at, is_creator, demo_scope) on table public.capsule_members to anon;
grant select (capsule_id, user_id, accepted_version, accepted_at, is_creator, invitation_id, demo_scope) on table public.capsule_members to authenticated;

-- capsule_roster_snapshots: anon (showcase rows) without user_id. No sandbox_id.
grant select (capsule_id, frozen_at, demo_scope) on table public.capsule_roster_snapshots to anon;
grant select (capsule_id, user_id, frozen_at, demo_scope) on table public.capsule_roster_snapshots to authenticated;

-- capsule_contributions (metadata): anon and Public_Output rows see type, time and labels only; authenticated adds author_id (Req 27.19).
-- Never granted: publish_publicly, ai_processing_consent, event_id, source_item_type, source_item_id, content_check_status, ai_status, moderation_state, sandbox_id.
grant select (id, capsule_id, content_type, created_at, demo_scope, snapshot_label) on table public.capsule_contributions to anon;
grant select (id, capsule_id, author_id, content_type, created_at, demo_scope, snapshot_label) on table public.capsule_contributions to authenticated;

-- contribution_payloads: rows only through app.can_read_payload. Never granted: payload_sha256, sandbox_id.
grant select (contribution_id, body_text, video_url, image_description, updated_at, demo_scope) on table public.contribution_payloads to anon, authenticated;

-- media_assets: rows only through app.can_read_media. Descriptors only. Never granted: bucket, storage_path, checksum_sha256, sandbox_id.
grant select (id, contribution_id, mime_type, size_bytes, width_px, height_px, created_at, demo_scope) on table public.media_assets to anon, authenticated;

-- contribution_reflections: anon without author_id; authenticated with author_id. Never granted: moderation_state, sandbox_id.
grant select (id, contribution_id, body, created_at, demo_scope) on table public.contribution_reflections to anon;
grant select (id, contribution_id, author_id, body, created_at, demo_scope) on table public.contribution_reflections to authenticated;

-- early_open_requests: anon (showcase rows) without requested_by. No sandbox_id.
grant select (id, capsule_id, proposed_open_at, status, created_at, expires_at, closed_at, demo_scope, snapshot_label) on table public.early_open_requests to anon;
grant select (
  id, capsule_id, requested_by, proposed_open_at, status, created_at, expires_at, closed_at, demo_scope, snapshot_label
) on table public.early_open_requests to authenticated;

-- early_open_votes: anon (showcase rows) without voter_id (voter identity). No sandbox_id.
grant select (request_id, capsule_id, decision, voted_at, simulated, demo_scope) on table public.early_open_votes to anon;
grant select (request_id, capsule_id, voter_id, decision, voted_at, simulated, demo_scope) on table public.early_open_votes to authenticated;

-- authenticated only (no anon access to these tables):
grant select (
  id, auth_user_id, kind, handle, display_name, bio, avatar_path, theme_preference, event_room_notice_ack_at, created_at, updated_at, demo_scope
) on table public.profiles to authenticated;
grant select (id, clock_at, created_at, expires_at) on table public.demo_sandboxes to authenticated;
grant select (id, actor_id, actor_kind, action, target_type, target_id, metadata, created_at, demo_scope) on table public.audit_log to authenticated;
grant select (id, term, created_at) on table public.content_blocklist to authenticated;

-- 4. Policies (SELECT only; permissive policies of one table are OR-ed) -----------------------------------------------------------------------

-- profiles: own full row, or personas and the operator profile of the caller's own active sandbox. Public fields for everybody: view public_profiles (task 7.1).
create policy profiles_select_scoped on public.profiles
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and auth_user_id = (select auth.uid()))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

-- demo_sandboxes: the caller's own active sandbox.
create policy demo_sandboxes_select_own on public.demo_sandboxes
  for select to authenticated
  using (owner_id = (select auth.uid()) and expires_at > now() and retired_at is null);

-- capsules: showcase, own sandbox, or (scope none) audience / Public_Output through the helper.
create policy capsules_select on public.capsules
  for select to anon, authenticated
  using (
    demo_scope = 'showcase'::app.demo_scope
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    or (demo_scope = 'none'::app.demo_scope and app.can_read_capsule_meta(capsules))
  );

-- capsule_contract_versions, contract_acceptances, capsule_members, capsule_roster_snapshots, early_open_requests, early_open_votes:
-- showcase rows for everybody; scope none for the audience of the parent capsule; sandbox rows for the sandbox owner.
create policy capsule_contract_versions_select_showcase on public.capsule_contract_versions
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope);
create policy capsule_contract_versions_select_scoped on public.capsule_contract_versions
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and app.is_audience_of(capsule_id))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

create policy contract_acceptances_select_showcase on public.contract_acceptances
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope);
create policy contract_acceptances_select_scoped on public.contract_acceptances
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and app.is_audience_of(capsule_id))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

-- invitations: additionally the Invitee's own row (a full user). Other Invitees' rows are visible to the audience (roster view of statuses).
create policy invitations_select_showcase on public.invitations
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope);
create policy invitations_select_scoped on public.invitations
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and (
      (invitee_id = (select auth.uid()) and app.is_full_user())
      or app.is_audience_of(capsule_id)
    ))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

create policy capsule_members_select_showcase on public.capsule_members
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope);
create policy capsule_members_select_scoped on public.capsule_members
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and app.is_audience_of(capsule_id))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

create policy capsule_roster_snapshots_select_showcase on public.capsule_roster_snapshots
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope);
create policy capsule_roster_snapshots_select_scoped on public.capsule_roster_snapshots
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and app.is_audience_of(capsule_id))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

create policy early_open_requests_select_showcase on public.early_open_requests
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope);
create policy early_open_requests_select_scoped on public.early_open_requests
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and app.is_audience_of(capsule_id))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

create policy early_open_votes_select_showcase on public.early_open_votes
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope);
create policy early_open_votes_select_scoped on public.early_open_votes
  for select to authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and app.is_audience_of(capsule_id))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

-- capsule_contributions (METADATA, split policies from the payload): showcase visible rows; scope none for the audience (every state, Req 27.19) or Public_Output
-- (anon and authenticated); sandbox rows for the sandbox owner. No Admin policy (matrix: RPC only).
create policy capsule_contributions_select_showcase on public.capsule_contributions
  for select to anon, authenticated
  using (demo_scope = 'showcase'::app.demo_scope and moderation_state = 'visible'::app.moderation_state);
create policy capsule_contributions_select_scoped on public.capsule_contributions
  for select to anon, authenticated
  using (
    (demo_scope = 'none'::app.demo_scope and (
      app.is_audience_of(capsule_id)
      or app.contribution_in_public_output(capsule_contributions)
    ))
    or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
  );

-- contribution_payloads: the only read path is app.can_read_payload (sealed barrier, no Admin clause, Req 27.45).
create policy contribution_payloads_select on public.contribution_payloads
  for select to anon, authenticated
  using (
    (
      demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    )
    and app.can_read_payload(contribution_id)
  );

-- media_assets: readable exactly when the parent payload is (app.can_read_media).
create policy media_assets_select on public.media_assets
  for select to anon, authenticated
  using (
    (
      demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    )
    and app.can_read_media(media_assets)
  );

-- contribution_reflections: visible reflection of a visible contribution of an OPENED capsule, for the audience or when the parent is in Public_Output
-- (deviation 5 for sandbox rows).
create policy contribution_reflections_select on public.contribution_reflections
  for select to anon, authenticated
  using (
    (
      demo_scope in ('none'::app.demo_scope, 'showcase'::app.demo_scope)
      or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    )
    and moderation_state = 'visible'::app.moderation_state
    and app.can_read_reflection_parent(contribution_id)
  );

-- audit_log: Admins only (Req 27.32); scope none, or the Admin's own active sandbox (Req 20.9).
create policy audit_log_select_admin on public.audit_log
  for select to authenticated
  using (
    app.is_admin()
    and (
      demo_scope = 'none'::app.demo_scope
      or (demo_scope = 'sandbox'::app.demo_scope and app.owns_active_sandbox(sandbox_id))
    )
  );

-- content_blocklist: Admin read (matrix: ADM R; writes through Admin RPCs later).
create policy content_blocklist_select_admin on public.content_blocklist
  for select to authenticated
  using (app.is_admin());

-- admin_users, demo_templates, worker_errors: RLS on, no grant, no policy (deny for every client role).

-- ROLLBACK (not executed; valid only while no later migration depends on these objects):
--   drop policy content_blocklist_select_admin on public.content_blocklist;
--   drop policy audit_log_select_admin on public.audit_log;
--   drop policy contribution_reflections_select on public.contribution_reflections;
--   drop policy media_assets_select on public.media_assets;
--   drop policy contribution_payloads_select on public.contribution_payloads;
--   drop policy capsule_contributions_select_scoped on public.capsule_contributions;
--   drop policy capsule_contributions_select_showcase on public.capsule_contributions;
--   drop policy early_open_votes_select_scoped on public.early_open_votes;
--   drop policy early_open_votes_select_showcase on public.early_open_votes;
--   drop policy early_open_requests_select_scoped on public.early_open_requests;
--   drop policy early_open_requests_select_showcase on public.early_open_requests;
--   drop policy capsule_roster_snapshots_select_scoped on public.capsule_roster_snapshots;
--   drop policy capsule_roster_snapshots_select_showcase on public.capsule_roster_snapshots;
--   drop policy capsule_members_select_scoped on public.capsule_members;
--   drop policy capsule_members_select_showcase on public.capsule_members;
--   drop policy invitations_select_scoped on public.invitations;
--   drop policy invitations_select_showcase on public.invitations;
--   drop policy contract_acceptances_select_scoped on public.contract_acceptances;
--   drop policy contract_acceptances_select_showcase on public.contract_acceptances;
--   drop policy capsule_contract_versions_select_scoped on public.capsule_contract_versions;
--   drop policy capsule_contract_versions_select_showcase on public.capsule_contract_versions;
--   drop policy capsules_select on public.capsules;
--   drop policy demo_sandboxes_select_own on public.demo_sandboxes;
--   drop policy profiles_select_scoped on public.profiles;
--   revoke select on table public.profiles, public.demo_sandboxes, public.audit_log, public.content_blocklist from authenticated;   (also removes the column privileges)
--   revoke select on table public.capsules, public.capsule_contract_versions, public.contract_acceptances, public.invitations, public.capsule_members,
--     public.capsule_roster_snapshots, public.capsule_contributions, public.contribution_payloads, public.media_assets, public.contribution_reflections,
--     public.early_open_requests, public.early_open_votes from anon, authenticated;   (also removes the column privileges)
--   revoke execute on function app.can_read_reflection_parent(uuid), app.is_audience_of(uuid), app.can_read_media(public.media_assets), app.can_read_payload(uuid),
--     app.can_read_capsule_meta(public.capsules), app.contribution_in_public_output(public.capsule_contributions), app.is_audience(public.capsules),
--     app.owns_active_sandbox(uuid) from anon, authenticated;
--   drop function app.can_read_reflection_parent(uuid);
--   drop function app.is_audience_of(uuid);
--   drop function app.can_read_media(public.media_assets);
--   drop function app.can_read_payload(uuid);
--   drop function app.can_read_capsule_meta(public.capsules);
--   drop function app.contribution_in_public_output(public.capsule_contributions);
--   drop function app.is_audience(public.capsules);
--   drop function app.owns_active_sandbox(uuid);
--   (row level security stays enabled on all tables, as left by 0002 and 0003)
