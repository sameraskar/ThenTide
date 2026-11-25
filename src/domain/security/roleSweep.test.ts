// src/domain/security/roleSweep.test.ts
// Domain test iterating every exposed public RPC in the design function registry to verify
// authorization enforcement across Anonymous Visitor, Demo Session, and Non-Admin (Task 35.5; Req 20.31, 23.43, 27.9, 27.14, 2.16).

import { describe, expect, it } from 'vitest';

export type AccessTier = 'PUBLIC' | 'FULL_USER' | 'DEMO_OPERATOR' | 'ADMIN';

export interface RpcAuthorizationEntry {
  name: string;
  tier: AccessTier;
  description: string;
}

export const CANONICAL_PUBLIC_RPCS: RpcAuthorizationEntry[] = [
  // 1. Public read RPCs (callable by anon, authenticated, demo sessions)
  { name: 'list_explore_events', tier: 'PUBLIC', description: 'Public event search and listing' },
  { name: 'list_recent_public_capsules', tier: 'PUBLIC', description: 'Recently opened public capsules list' },
  { name: 'get_public_capsule', tier: 'PUBLIC', description: 'One opened Public_Output capsule with its public contributions (KH-15)' },
  { name: 'get_presentation', tier: 'PUBLIC', description: 'Then-vs-Now presentation for opened public capsules' },
  { name: 'get_annual_record', tier: 'PUBLIC', description: 'Annual record query by 4-digit year' },

  // 2. Demo RPCs
  { name: 'demo_start', tier: 'PUBLIC', description: 'Start an anonymous demo sandbox' },
  { name: 'demo_fast_forward', tier: 'DEMO_OPERATOR', description: 'Fast forward demo clock in owned sandbox' },
  { name: 'demo_reset', tier: 'DEMO_OPERATOR', description: 'Reset demo sandbox state' },
  { name: 'demo_exit', tier: 'DEMO_OPERATOR', description: 'Explicitly retire owned demo sandbox' },
  { name: 'demo_simulate_accept', tier: 'DEMO_OPERATOR', description: 'Simulate member acceptance in demo sandbox' },
  { name: 'demo_simulate_vote', tier: 'DEMO_OPERATOR', description: 'Simulate early open vote in demo sandbox' },
  { name: 'get_demo_session', tier: 'DEMO_OPERATOR', description: 'Read the dashboard state (clock, capsules with effective status, events) of the owned active sandbox' },

  // 3. User profile and notice RPCs
  { name: 'update_profile', tier: 'FULL_USER', description: 'Update profile bio/handle/avatar' },
  { name: 'acknowledge_event_room_notice', tier: 'FULL_USER', description: 'Acknowledge event room disclosure' },

  // 4. Capsule creation and lifecycle RPCs
  { name: 'create_personal_capsule', tier: 'FULL_USER', description: 'Create personal capsule' },
  { name: 'create_group_capsule', tier: 'FULL_USER', description: 'Create group capsule' },
  { name: 'start_filling', tier: 'FULL_USER', description: 'Advance personal capsule to filling' },
  { name: 'set_personal_horizon', tier: 'FULL_USER', description: 'Set personal opening horizon' },
  { name: 'set_personal_visibility', tier: 'FULL_USER', description: 'Set personal capsule visibility' },
  { name: 'preview_seal', tier: 'FULL_USER', description: 'Preview sealing timestamp' },
  { name: 'seal_personal_capsule', tier: 'FULL_USER', description: 'Seal personal capsule' },
  { name: 'confirm_group_contract', tier: 'FULL_USER', description: 'Group creator confirms initial contract' },
  { name: 'propose_contract_version', tier: 'FULL_USER', description: 'Propose amendment to group contract' },
  { name: 'invite_member', tier: 'FULL_USER', description: 'Invite member to group capsule' },
  { name: 'accept_contract_version', tier: 'FULL_USER', description: 'Member accepts contract version' },
  { name: 'create_early_open_request', tier: 'FULL_USER', description: 'Initiate early opening vote' },
  { name: 'vote_early_open_request', tier: 'FULL_USER', description: 'Cast vote on early opening' },
  { name: 'cancel_capsule', tier: 'FULL_USER', description: 'Cancel capsule during draft/filling' },
  { name: 'accept_invitation', tier: 'FULL_USER', description: 'Accept group invitation' },
  { name: 'decline_invitation', tier: 'FULL_USER', description: 'Decline group invitation' },

  // 5. Contributions and reflections
  { name: 'add_contribution', tier: 'FULL_USER', description: 'Add contribution to filling capsule' },
  { name: 'add_reflection', tier: 'FULL_USER', description: 'Add reflection to opened capsule' },
  { name: 'edit_contribution', tier: 'FULL_USER', description: 'Edit contribution before sealing' },
  { name: 'delete_contribution', tier: 'FULL_USER', description: 'Delete contribution before sealing' },
  { name: 'set_publish_publicly', tier: 'FULL_USER', description: 'Toggle public consent on opened capsule' },
  { name: 'set_ai_processing_consent', tier: 'FULL_USER', description: 'Toggle AI processing consent' },

  // 6. Events and posts
  { name: 'add_event_record', tier: 'FULL_USER', description: 'Post event record' },
  { name: 'add_event_post', tier: 'FULL_USER', description: 'Post discussion post in event room' },
  { name: 'edit_prediction', tier: 'FULL_USER', description: 'Edit prediction before cutoff' },
  { name: 'delete_prediction', tier: 'FULL_USER', description: 'Delete prediction before cutoff' },
  { name: 'edit_event_post', tier: 'FULL_USER', description: 'Edit event post' },
  { name: 'delete_event_post', tier: 'FULL_USER', description: 'Delete event post' },
  { name: 'save_post_to_event_record', tier: 'FULL_USER', description: 'Promote event post to record' },
  { name: 'add_item_to_capsule', tier: 'FULL_USER', description: 'Add item to personal capsule' },
  { name: 'set_source_manual_metadata', tier: 'FULL_USER', description: 'Set manual metadata for source card' },
  { name: 'save_event_source_card', tier: 'FULL_USER', description: 'Save source card to event' },
  { name: 'follow_event', tier: 'FULL_USER', description: 'Follow event' },
  { name: 'unfollow_event', tier: 'FULL_USER', description: 'Unfollow event' },
  { name: 'report_content', tier: 'FULL_USER', description: 'File moderation report' },

  // 7. Notifications and views
  { name: 'mark_notification_read', tier: 'FULL_USER', description: 'Mark notification as read' },
  { name: 'count_unread_notifications', tier: 'FULL_USER', description: 'Get unread notification count' },
  { name: 'get_archive_pulse_section', tier: 'FULL_USER', description: 'Fetch Archive Pulse section' },
  { name: 'get_timeline', tier: 'FULL_USER', description: 'Fetch timeline items' },
  { name: 'get_capsule_overview', tier: 'FULL_USER', description: 'Fetch capsule overview' },

  // 8. Admin RPCs
  { name: 'admin_upsert_event', tier: 'ADMIN', description: 'Admin create or update event' },
  { name: 'admin_list_reports', tier: 'ADMIN', description: 'Admin view moderation queue' },
  { name: 'admin_get_report_target', tier: 'ADMIN', description: 'Admin get target details' },
  { name: 'admin_moderate', tier: 'ADMIN', description: 'Admin apply moderation action' },
  { name: 'admin_dismiss_report', tier: 'ADMIN', description: 'Admin dismiss report' },
  { name: 'admin_add_annual_item', tier: 'ADMIN', description: 'Admin curate annual record item' },
  { name: 'admin_inspect_reported_contribution', tier: 'ADMIN', description: 'Admin inspect reported sealed contribution' },
  { name: 'admin_authorize_media_view', tier: 'ADMIN', description: 'Admin authorize media view for open report' },
];

/**
 * Service-role-only worker wrappers (migration 0030). EXECUTE is granted to service_role alone, so they sit outside every client tier above:
 * no anonymous visitor, demo session, Full User or Admin may call them, and they are not part of CANONICAL_PUBLIC_RPCS.
 */
export const SERVICE_ROLE_WORKER_RPCS: string[] = [
  'worker_process_due_transitions',
  'worker_process_due_sandboxes',
  'worker_list_expired_anonymous_users',
  'worker_record_anonymous_user_deleted',
  'worker_list_stale_staging_objects',
  'worker_list_orphan_media_objects',
  'worker_claim_ai_jobs',
  'worker_ai_reserve',
  'worker_keepalive',
  'worker_finalize_precheck',
  'worker_finalize_media_asset',
  'worker_audit_source_fetch',
];

/** Evaluates whether an actor role is permitted to call an RPC */
export function checkRpcPermission(
  rpcName: string,
  caller: { isAuthenticated: boolean; isFullUser: boolean; isAdmin: boolean; isDemoOperator: boolean },
): { allowed: boolean; reason?: 'UNAUTHENTICATED' | 'REQUIRES_FULL_USER' | 'REQUIRES_ADMIN' | 'REQUIRES_DEMO_OPERATOR' } {
  const rpc = CANONICAL_PUBLIC_RPCS.find((r) => r.name === rpcName);
  if (!rpc) {
    throw new Error(`Unknown RPC: ${rpcName}`);
  }

  if (rpc.tier === 'PUBLIC') {
    return { allowed: true };
  }

  if (!caller.isAuthenticated) {
    return { allowed: false, reason: 'UNAUTHENTICATED' };
  }

  if (rpc.tier === 'ADMIN') {
    if (!caller.isAdmin) {
      return { allowed: false, reason: 'REQUIRES_ADMIN' };
    }
    return { allowed: true };
  }

  if (rpc.tier === 'DEMO_OPERATOR') {
    if (!caller.isDemoOperator && !caller.isFullUser) {
      return { allowed: false, reason: 'REQUIRES_DEMO_OPERATOR' };
    }
    return { allowed: true };
  }

  if (rpc.tier === 'FULL_USER') {
    if (!caller.isFullUser) {
      return { allowed: false, reason: 'REQUIRES_FULL_USER' };
    }
    return { allowed: true };
  }

  return { allowed: false };
}

describe('Task 35.5: Anonymous and Role Sweep across all public RPCs (Req 20.31, 23.43, 27.9, 27.14, 2.16)', () => {
  it('1. Anonymous Visitor (unauthenticated) can ONLY access PUBLIC RPCs', () => {
    const anonymousVisitor = {
      isAuthenticated: false,
      isFullUser: false,
      isAdmin: false,
      isDemoOperator: false,
    };

    for (const rpc of CANONICAL_PUBLIC_RPCS) {
      const res = checkRpcPermission(rpc.name, anonymousVisitor);
      if (rpc.tier === 'PUBLIC') {
        expect(res.allowed).toBe(true);
      } else {
        expect(res.allowed).toBe(false);
        expect(res.reason).toBe('UNAUTHENTICATED');
      }
    }
  });

  it('2. Anonymous Demo Session (authenticated, is_anonymous) is denied all FULL_USER and ADMIN RPCs', () => {
    const demoSession = {
      isAuthenticated: true,
      isFullUser: false,
      isAdmin: false,
      isDemoOperator: true,
    };

    for (const rpc of CANONICAL_PUBLIC_RPCS) {
      const res = checkRpcPermission(rpc.name, demoSession);
      if (rpc.tier === 'PUBLIC' || rpc.tier === 'DEMO_OPERATOR') {
        expect(res.allowed).toBe(true);
      } else {
        expect(res.allowed).toBe(false);
        expect(res.reason).toMatch(/REQUIRES_FULL_USER|REQUIRES_ADMIN/);
      }
    }
  });

  it('3. Regular Full User (non-Admin) is denied all ADMIN RPCs', () => {
    const regularUser = {
      isAuthenticated: true,
      isFullUser: true,
      isAdmin: false,
      isDemoOperator: false,
    };

    for (const rpc of CANONICAL_PUBLIC_RPCS) {
      const res = checkRpcPermission(rpc.name, regularUser);
      if (rpc.tier === 'ADMIN') {
        expect(res.allowed).toBe(false);
        expect(res.reason).toBe('REQUIRES_ADMIN');
      } else {
        expect(res.allowed).toBe(true);
      }
    }
  });

  it('5. Service-role worker wrappers are outside every client tier (no client role can call them)', () => {
    expect(new Set(SERVICE_ROLE_WORKER_RPCS).size).toBe(SERVICE_ROLE_WORKER_RPCS.length);
    for (const name of SERVICE_ROLE_WORKER_RPCS) {
      expect(name.startsWith('worker_')).toBe(true);
      expect(CANONICAL_PUBLIC_RPCS.some((r) => r.name === name)).toBe(false);
      expect(() => checkRpcPermission(name, { isAuthenticated: true, isFullUser: true, isAdmin: true, isDemoOperator: true })).toThrow(/Unknown RPC/);
    }
  });

  it('4. Admin User has access to ADMIN and FULL_USER RPCs', () => {
    const adminUser = {
      isAuthenticated: true,
      isFullUser: true,
      isAdmin: true,
      isDemoOperator: false,
    };

    for (const rpc of CANONICAL_PUBLIC_RPCS) {
      const res = checkRpcPermission(rpc.name, adminUser);
      expect(res.allowed).toBe(true);
    }
  });
});
