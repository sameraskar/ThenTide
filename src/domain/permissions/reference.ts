// Pure TypeScript reference models for the Read-permission decision and the sealed-write barrier.
// They mirror app.can_read_payload (and the helpers it calls: app.is_audience,
// app.contribution_in_public_output) in supabase/migrations/0005_read_helpers_rls.sql and
// app.guard_sealed_capsule in supabase/migrations/0006_integrity_triggers.sql
// (design.md: "Read-permission decision", Properties 8 and 9). Framework independent: no React,
// Next.js, DOM or Supabase imports. This is a model, not a client-side authority: the database decides.

import {
  deriveCapsuleState,
  type CapsuleKind,
  type CapsuleStateInput,
  type CapsuleStatus,
  type Clocks,
  type DemoScope,
} from '../dates';

export type Visibility = 'PRIVATE' | 'GROUP_PRIVATE' | 'PUBLIC_ON_OPENING';
export type ModerationState = 'visible' | 'restricted' | 'quarantined';
export type ContentCheck = 'pending' | 'passed' | 'failed';

/**
 * The caller, reduced to the facts the SQL reads. An Admin has no extra fact: app.can_read_payload
 * has no Admin clause, so `isAdmin` exists only so tests can prove it changes nothing.
 * - anonymous visitor: authenticated = false (auth.uid() is null)
 * - demo anonymous session: authenticated = true, fullUser = false
 * - Invitee, Non_Member: authenticated + fullUser, not owner/member
 */
export interface Actor {
  authenticated: boolean;
  /** app.is_full_user(): a non-anonymous account. */
  fullUser: boolean;
  isAdmin: boolean;
  /** Owner of the capsule (decides the audience of a personal capsule). */
  isOwner: boolean;
  /** Row in capsule_members (decides the audience of a group capsule). */
  isMember: boolean;
  /** auth.uid() = capsule_contributions.author_id. */
  isAuthor: boolean;
  /** app.owns_active_sandbox(sandbox_id) for the sandbox of the rows. */
  ownsActiveSandbox: boolean;
}

export interface ReadCapsule {
  state: CapsuleStateInput;
  visibility: Visibility;
  publicReleaseCheckedAt: Date | null;
}

export interface ReadContribution {
  demoScope: DemoScope;
  moderationState: ModerationState;
  contentCheckStatus: ContentCheck;
  publishPublicly: boolean;
}

/** Mirror of app.is_audience(capsule): owner of a personal capsule or member of a group capsule. */
export function isAudienceReference(cap: CapsuleStateInput, actor: Actor): boolean {
  if (!actor.authenticated) return false;
  if (cap.demoScope === 'template') return false;
  if (cap.demoScope === 'sandbox' && !actor.ownsActiveSandbox) return false;
  if (cap.demoScope !== 'sandbox' && !actor.fullUser) return false;
  if (cap.kind === 'personal') return actor.isOwner;
  if (cap.kind === 'group') return actor.isMember;
  return false; // annual capsules have no audience
}

/** Mirror of app.contribution_in_public_output (Req 14.4 to 14.7, 19.12). */
export function inPublicOutputReference(
  cap: ReadCapsule,
  c: ReadContribution,
  status: CapsuleStatus,
): boolean {
  return (
    cap.visibility === 'PUBLIC_ON_OPENING' &&
    cap.publicReleaseCheckedAt !== null &&
    (cap.state.demoScope === 'none' || cap.state.demoScope === 'showcase') &&
    c.demoScope === cap.state.demoScope &&
    status === 'OPENED' &&
    (cap.state.kind !== 'group' || c.publishPublicly) &&
    c.contentCheckStatus === 'passed' &&
    c.moderationState === 'visible'
  );
}

/**
 * Mirror of app.can_read_payload(contribution_id) for an existing contribution of an existing capsule.
 * Order of the SQL is kept. No Admin clause. False whenever the derived status is SEALED.
 * Not modelled: missing rows / null id (the SQL returns false for them).
 */
export function canReadPayloadReference(
  cap: ReadCapsule,
  c: ReadContribution,
  actor: Actor,
  clocks: Clocks,
): boolean {
  if (c.demoScope === 'template' || cap.state.demoScope === 'template' || c.demoScope !== cap.state.demoScope) {
    return false;
  }
  if (c.demoScope === 'sandbox' && !actor.ownsActiveSandbox) return false;

  const status = deriveCapsuleState(cap.state, clocks).status;
  if (status === 'SEALED') return false; // sealed barrier (Req 3.20, 27.18)
  if (c.moderationState === 'quarantined') return false;

  const author = actor.authenticated && actor.isAuthor && (c.demoScope === 'sandbox' || actor.fullUser);
  if (c.moderationState === 'restricted') return author;

  const audience = isAudienceReference(cap.state, actor);
  switch (status) {
    case 'DRAFT':
    case 'FILLING':
      return audience;
    case 'OPENED':
      return audience || inPublicOutputReference(cap, c, status);
    case 'CANCELLED':
      return author;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Sealed-write barrier (app.guard_sealed_capsule, tables tt30_*).
// ---------------------------------------------------------------------------------------------

export const SEALED_ERROR_CODE = 'TT_CAPSULE_SEALED';

/** Tables carrying the trigger. capsule_contract_versions is guarded for INSERT only. */
export type GuardedTable =
  | 'capsule_contributions'
  | 'contribution_payloads'
  | 'media_assets'
  | 'capsule_members'
  | 'invitations'
  | 'contract_acceptances'
  | 'capsule_contract_versions';

export type WriteOp = 'INSERT' | 'UPDATE' | 'DELETE';

export interface StoredRow {
  readonly table: GuardedTable;
  readonly id: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/** Immutable store of the rows of one capsule. */
export interface CapsuleStore {
  readonly capsule: CapsuleStateInput;
  readonly rows: readonly StoredRow[];
}

export interface WriteRequest {
  op: WriteOp;
  table: GuardedTable;
  /** Target row id (UPDATE, DELETE) or the id of the new row (INSERT). */
  rowId: string;
  /** New column values: full new row for INSERT, partial patch for UPDATE, ignored for DELETE. */
  values?: Readonly<Record<string, unknown>>;
}

export type WriteResult =
  | { ok: true; store: CapsuleStore }
  | { ok: false; code: typeof SEALED_ERROR_CODE; store: CapsuleStore };

/**
 * Columns of an UPDATE that the barrier lets through (all other columns must be unchanged):
 * capsule_contributions: moderation_state, content_check_status, ai_status; publish_publicly true to
 * false on a group capsule (Req 14.10). invitations: status INVITED to EXPIRED (Req 6.14).
 * Returns null when the table has no exception.
 */
function strippedColumns(
  table: GuardedTable,
  kind: CapsuleKind,
  oldRow: Readonly<Record<string, unknown>>,
  newRow: Readonly<Record<string, unknown>>,
): string[] | null {
  if (table === 'capsule_contributions') {
    const strip = ['moderation_state', 'content_check_status', 'ai_status'];
    if (oldRow.publish_publicly === true && newRow.publish_publicly === false && kind === 'group') {
      strip.push('publish_publicly');
    }
    return strip;
  }
  if (table === 'invitations' && oldRow.status === 'INVITED' && newRow.status === 'EXPIRED') {
    return ['status'];
  }
  return null;
}

function sameWithout(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
  strip: readonly string[],
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (strip.includes(k)) continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/** True when the barrier treats the capsule as closed: SEALED/OPENED, or stored FILLING at or after the deadline. */
export function isClosedForWrites(cap: CapsuleStateInput, clocks: Clocks): boolean {
  if (cap.demoScope === 'showcase' || cap.demoScope === 'template') return false; // block_frozen_demo_writes handles them
  const s = deriveCapsuleState(cap, clocks);
  return (
    s.status === 'SEALED' ||
    s.status === 'OPENED' ||
    (cap.status === 'FILLING' && s.clock !== null && s.clock.getTime() >= cap.sealingDeadline.getTime())
  );
}

/**
 * Mirror of app.guard_sealed_capsule for one write against one capsule. The sandbox purge/clone
 * settings are not modelled (service paths). Stored DRAFT and CANCELLED are not rejected by the
 * trigger (the RPCs do that). capsule_contract_versions: only INSERT is guarded. Rows are never
 * mutated: a rejected write returns the very same store; an accepted write returns a new store.
 * Other rules (immutability, append-only, scope) are outside this barrier and are not modelled.
 */
export function applyWrite(store: CapsuleStore, req: WriteRequest, clocks: Clocks): WriteResult {
  const guarded = req.table !== 'capsule_contract_versions' || req.op === 'INSERT';
  const existing = store.rows.find((r) => r.table === req.table && r.id === req.rowId);

  if (guarded && isClosedForWrites(store.capsule, clocks)) {
    if (req.op === 'UPDATE' && existing) {
      const newData = { ...existing.data, ...(req.values ?? {}) };
      const strip = strippedColumns(req.table, store.capsule.kind, existing.data, newData);
      if (strip === null || !sameWithout(existing.data, newData, strip)) {
        return { ok: false, code: SEALED_ERROR_CODE, store };
      }
    } else {
      return { ok: false, code: SEALED_ERROR_CODE, store };
    }
  }

  let rows: StoredRow[];
  if (req.op === 'INSERT') {
    rows = [...store.rows, Object.freeze({ table: req.table, id: req.rowId, data: Object.freeze({ ...(req.values ?? {}) }) })];
  } else if (req.op === 'DELETE') {
    rows = store.rows.filter((r) => r !== existing);
  } else {
    rows = store.rows.map((r) =>
      r === existing ? Object.freeze({ ...r, data: Object.freeze({ ...r.data, ...(req.values ?? {}) }) }) : r,
    );
  }
  return { ok: true, store: { capsule: store.capsule, rows } };
}
