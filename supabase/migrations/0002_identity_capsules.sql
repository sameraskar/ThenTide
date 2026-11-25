-- Purpose: Identity, demo and capsule tables: profiles, admin_users, demo_templates, demo_sandboxes, capsules, capsule_contract_versions, contract_acceptances, invitations, capsule_members, capsule_roster_snapshots, with demo columns, CHECK constraints and indexes as specified in design.md (Data Models).
-- Requirements: 2.8, 3.10, 3.17, 3.18, 5.15, 6.11, 20.7, 20.22 (design.md: Data Models "Shared column groups", "Identity and administration", "Capsules, contracts, membership", "Demo").
-- Rollback: additive only. Drop the ten tables in reverse dependency order (commented script at the end of this file). Valid only while no later migration (5.6 and following) has added tables or functions that depend on them.
--
-- Remediation 2026-11-22 (KH-2..KH-4): public.demo_sandboxes gains retired_at (null = not retired) and the one-per-owner unique index is PARTIAL (where retired_at is null).
-- A sandbox replaced by demo_reset, or an expired one replaced by demo_start, is retired (UPDATE) instead of deleted by the user session; only the trusted worker
-- (private.process_due_sandboxes, service_role) deletes retired or expired rows. Rollback of the column and index goes with the table drop below.
--
-- Review notes (read before approving):
--  * Depends on 0001_extensions.sql (applied): schema app and the enums app.capsule_kind, capsule_status, visibility, filling_window, opening_horizon,
--    contribution_type, invitation_status, demo_scope, profile_kind and theme_preference. No extension is added or used; UUIDs come from the built-in
--    gen_random_uuid(). pg_net, pg_cron and pgtap are not used.
--  * RLS choice: row level security is ENABLED on every table in this migration, so no table is ever reachable through the Data API without it.
--    No policy and no GRANT is created here, which means deny-by-default for anon and authenticated (and, because the default privileges from 0001
--    already withheld table privileges, there is no privilege either). Each table also gets an explicit "revoke all ... from anon, authenticated, public".
--    Task 5.10 adds the read helpers, SELECT-only grants and policies per the RLS matrix. service_role keeps its Supabase defaults and bypasses RLS.
--  * Execution role: tables are created by the migration role (postgres), the same role whose default privileges 0001 restricted.
--  * Order of creation: demo_templates, demo_sandboxes, profiles, admin_users, capsules, capsule_contract_versions, contract_acceptances,
--    invitations, capsule_members, capsule_roster_snapshots. profiles carries sandbox_id, so demo_sandboxes comes first; demo_sandboxes.owner_id is
--    an Auth identity id with no foreign key (design: may be an anonymous Demo_Session_Identity) and demo_templates.operator_placeholder_id has no
--    foreign key either (the design declares none; the placeholder profile is created by the demo seed).
--  * Design deviation 1 (events): capsules.draft_event_id, capsules.event_id and capsule_contract_versions.linked_event_id are declared as plain
--    nullable uuid columns WITHOUT the foreign key to public.events, because public.events is created by task 19.1 (event tables). Task 19.1 must add
--    the three constraints (alter table ... add constraint ... foreign key (...) references public.events(id)). Until then the columns hold only null.
--  * Design deviation 2 (additions allowed by the design: "minor additions (for example extra indexes) are allowed if they do not weaken a constraint"):
--    a partial index on sandbox_id for each demo-capable table (keeps the ON DELETE CASCADE of a sandbox purge from scanning whole tables), and
--    capsule_members (user_id). capsules also gets check (demo_scope <> 'showcase' or snapshot_label is not null), which is the design's rule that
--    snapshot_label is required for showcase rows.
--  * Design deviation 3 (names): the profiles column is theme_preference exactly as in the DDL (the design prose mentions "profiles.theme").
--  * Not created here: triggers (updated_at, contract text check, immutability, scope guards: task 5.11), helper functions (5.7), audit_log (5.6).
--    The contract_acceptances, capsule_members and capsule_roster_snapshots tables are append-only or RPC-written; that is enforced by triggers and RPCs later.

-- 1. Demo templates and sandboxes -------------------------------------------------------------------------------------------------------------------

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
  retired_at timestamptz null,                   -- set by demo_start/demo_reset (Remediation 2026-11-22, KH-2..KH-4): the row is never usable again; only the trusted worker deletes it
  check (expires_at = created_at + interval '24 hours')
);
-- At most one UNRETIRED row per owner (Req 20.22). Retired rows (replaced by a reset or a restart after expiry) wait for the trusted worker purge and do not block a new start.
create unique index demo_one_active_per_owner on public.demo_sandboxes (owner_id) where retired_at is null;
create index demo_sandboxes_expires on public.demo_sandboxes (expires_at);

-- 2. Identity and administration --------------------------------------------------------------------------------------------------------------------

create table public.profiles (                   -- demo-capable (personas only)
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete cascade,
  kind app.profile_kind not null default 'user',
  handle text not null check (handle ~ '^[a-z0-9_]{3,30}$'),                      -- Req 2.8
  display_name text not null check (char_length(display_name) between 1 and 50),  -- Req 2.10
  bio text not null default '' check (char_length(bio) <= 280),
  avatar_path text null,
  theme_preference app.theme_preference not null default 'system',
  event_room_notice_ack_at timestamptz null,                                      -- Req 27.15
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  check ((kind in ('user','demo_operator')) = (auth_user_id is not null)),
  check (kind = 'demo_persona' or id = auth_user_id)
);
create unique index profiles_handle_lower on public.profiles (lower(handle));     -- case-insensitive uniqueness (Req 2.8)
create index profiles_sandbox on public.profiles (sandbox_id) where sandbox_id is not null;

create table public.admin_users (                -- no client privileges at all (Req 27.34, 27.35)
  user_id uuid primary key references public.profiles(id) on delete cascade,
  granted_at timestamptz not null default now(),
  note text not null default ''
);

-- 3. Capsules, contracts, membership ----------------------------------------------------------------------------------------------------------------

create table public.capsules (                   -- demo-capable, showcase-capable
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
  draft_event_id uuid null,                                     -- FK to public.events added by task 19.1 (deviation 1)
  event_id uuid null,                                           -- FK to public.events added by task 19.1 (deviation 1)
  filling_started_at timestamptz null,
  sealing_deadline timestamptz null,
  sealed_at timestamptz null,
  opens_at timestamptz null,
  initial_opens_at timestamptz null,                            -- opens_at at seal, kept for audit
  opened_at timestamptz null,
  cancelled_at timestamptz null,
  in_force_version int null,
  public_release_checked_at timestamptz null,                   -- Req 19.11 release check done
  showcase_group_key text null,
  created_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  snapshot_label text null,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  check (demo_scope <> 'showcase' or snapshot_label is not null),                       -- snapshot_label required for showcase rows
  check (kind <> 'personal' or visibility in ('PRIVATE','PUBLIC_ON_OPENING')),          -- Req 14.1
  check (kind <> 'group' or visibility in ('GROUP_PRIVATE','PUBLIC_ON_OPENING')),
  check (kind = 'annual' or owner_id is not null),
  check (opens_at is null or sealed_at is null or opens_at > sealed_at),                -- Req 3.10
  check (status not in ('SEALED','OPENED') or (sealed_at is not null and opens_at is not null)),
  check (status = 'DRAFT' or kind = 'annual' or sealing_deadline is not null)
);
create index capsules_opens_status on public.capsules (opens_at, status);               -- Req 3.18
create index capsules_deadline_status on public.capsules (sealing_deadline, status);
create index capsules_owner_created on public.capsules (owner_id, created_at);
create index capsules_public_opened on public.capsules (opens_at desc) where visibility = 'PUBLIC_ON_OPENING';
create index capsules_sandbox on public.capsules (sandbox_id) where sandbox_id is not null;

create table public.capsule_contract_versions (  -- immutable snapshots (Req 5.15); immutability trigger arrives with task 5.11
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  version_no int not null check (version_no >= 1),
  canonical_text text not null,                  -- Capsule_Contract_Serializer output (Req 25.1)
  canonical_sha256 bytea not null,
  filling_window app.filling_window not null,
  sealing_deadline timestamptz not null,
  opening_horizon app.opening_horizon not null,
  visibility app.visibility not null,
  allowed_types app.contribution_type[] not null check (cardinality(allowed_types) >= 1),
  linked_event_id uuid null,                     -- FK to public.events added by task 19.1 (deviation 1)
  proposed_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  primary key (capsule_id, version_no)
);
create index capsule_contract_versions_sandbox on public.capsule_contract_versions (sandbox_id) where sandbox_id is not null;

create table public.contract_acceptances (       -- append-only (trigger in task 5.11)
  capsule_id uuid not null,
  version_no int not null,
  user_id uuid not null references public.profiles(id),
  accepted_at timestamptz not null default now(),
  simulated boolean not null default false,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  primary key (capsule_id, version_no, user_id),
  foreign key (capsule_id, version_no) references public.capsule_contract_versions (capsule_id, version_no) on delete cascade
);
create index contract_acceptances_sandbox on public.contract_acceptances (sandbox_id) where sandbox_id is not null;

create table public.invitations (                -- demo-capable
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  invitee_id uuid not null references public.profiles(id),
  inviter_id uuid not null references public.profiles(id),
  status app.invitation_status not null default 'INVITED',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,               -- least(created_at + 14 days, sealing_deadline) (Req 6.1)
  responded_at timestamptz null,
  accepted_version int null,
  simulated boolean not null default false,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  check (expires_at <= created_at + interval '14 days')
);
create unique index invitations_one_open on public.invitations (capsule_id, invitee_id)
  where status in ('INVITED','ACCEPTED');        -- Req 6.2
create index invitations_invitee on public.invitations (invitee_id, status);
create index invitations_sandbox on public.invitations (sandbox_id) where sandbox_id is not null;

create table public.capsule_members (            -- Accepted_Members (including the Group_Creator)
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  accepted_version int not null,
  accepted_at timestamptz not null,
  is_creator boolean not null default false,
  invitation_id uuid null references public.invitations(id),
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  primary key (capsule_id, user_id)              -- Req 6.11
);
create index capsule_members_user on public.capsule_members (user_id);
create index capsule_members_sandbox on public.capsule_members (sandbox_id) where sandbox_id is not null;

create table public.capsule_roster_snapshots (   -- frozen roster written at seal persistence (Req 6.13)
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  frozen_at timestamptz not null,
  demo_scope app.demo_scope not null default 'none',
  sandbox_id uuid null references public.demo_sandboxes(id) on delete cascade,
  check ((demo_scope = 'sandbox') = (sandbox_id is not null)),
  primary key (capsule_id, user_id)
);
create index capsule_roster_snapshots_sandbox on public.capsule_roster_snapshots (sandbox_id) where sandbox_id is not null;

-- 4. Privileges and row level security (deny-by-default; policies and SELECT grants arrive with task 5.10) -----------------------------------------

revoke all on table public.demo_templates from anon, authenticated, public;
revoke all on table public.demo_sandboxes from anon, authenticated, public;
revoke all on table public.profiles from anon, authenticated, public;
revoke all on table public.admin_users from anon, authenticated, public;
revoke all on table public.capsules from anon, authenticated, public;
revoke all on table public.capsule_contract_versions from anon, authenticated, public;
revoke all on table public.contract_acceptances from anon, authenticated, public;
revoke all on table public.invitations from anon, authenticated, public;
revoke all on table public.capsule_members from anon, authenticated, public;
revoke all on table public.capsule_roster_snapshots from anon, authenticated, public;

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

-- ROLLBACK (not executed; valid only while no later migration depends on these tables):
--   drop table public.capsule_roster_snapshots;
--   drop table public.capsule_members;
--   drop table public.invitations;
--   drop table public.contract_acceptances;
--   drop table public.capsule_contract_versions;
--   drop table public.capsules;
--   drop table public.admin_users;
--   drop table public.profiles;
--   drop table public.demo_sandboxes;
--   drop table public.demo_templates;
--   (indexes, check constraints and row level security settings are dropped with their tables; no data exists before first use)
