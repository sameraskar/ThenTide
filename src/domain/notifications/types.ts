// Pure domain types for notifications, payloads, and badge formatting.
// Aligned with Requirements 16.1, 16.2, 16.5, 16.12, 26.12-26.16.

export type NotificationType =
  | 'capsule_invitation'
  | 'contract_acceptance'
  | 'contract_decline'
  | 'contract_version_proposed'
  | 'group_contributions'
  | 'early_open_request'
  | 'early_open_outcome'
  | 'capsule_sealed'
  | 'capsule_cancelled'
  | 'capsule_opened'
  | 'event_activity'
  | 'then_now_reflection'
  | 'content_check_notice';

export const NOTIFICATION_TYPES: readonly NotificationType[] = [
  'capsule_invitation',
  'contract_acceptance',
  'contract_decline',
  'contract_version_proposed',
  'group_contributions',
  'early_open_request',
  'early_open_outcome',
  'capsule_sealed',
  'capsule_cancelled',
  'capsule_opened',
  'event_activity',
  'then_now_reflection',
  'content_check_notice',
] as const;

export const ALLOWED_PAYLOAD_KEYS: Record<NotificationType, readonly string[]> = {
  capsule_invitation: ['capsule_id', 'capsule_title', 'invitation_id', 'inviter_id', 'inviter_handle'],
  contract_acceptance: ['capsule_id', 'capsule_title', 'user_id', 'handle', 'version'],
  contract_decline: ['capsule_id', 'capsule_title', 'user_id', 'handle'],
  contract_version_proposed: ['capsule_id', 'capsule_title', 'version', 'proposed_by'],
  group_contributions: ['capsule_id', 'capsule_title', 'contribution_id', 'author_id'],
  early_open_request: ['capsule_id', 'capsule_title', 'request_id', 'proposed_open_at', 'requested_by'],
  early_open_outcome: ['capsule_id', 'capsule_title', 'request_id', 'outcome', 'opens_at'],
  capsule_sealed: ['capsule_id', 'capsule_title', 'sealed_at', 'opens_at'],
  capsule_cancelled: ['capsule_id', 'capsule_title', 'cancelled_at', 'reason'],
  capsule_opened: ['capsule_id', 'capsule_title', 'opened_at'],
  event_activity: ['event_id', 'event_title', 'event_slug', 'record_id'],
  then_now_reflection: ['capsule_id', 'capsule_title', 'contribution_id', 'author_id'],
  content_check_notice: ['target_type', 'target_id', 'capsule_id', 'reason'],
};

export interface NotificationItem {
  id: string;
  recipient_id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  idempotency_key: string;
  dedupe_scope?: string | null;
  read_at?: string | null;
  created_at: string;
}

export interface MarkReadResult {
  related_type: string;
  related_id?: string | null;
  accessible: boolean;
}
