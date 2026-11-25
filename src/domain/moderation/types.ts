// src/domain/moderation/types.ts
// Pure types for moderation, reporting, content checks, and admin review (Task 27)
// Requirements: 19.1-19.16, 27.30-27.45

export type ReportCategory =
  | 'harassment_abuse'
  | 'hate_discrimination'
  | 'privacy_violation'
  | 'illegal_content'
  | 'spam'
  | 'other';

export const REPORT_CATEGORIES: readonly ReportCategory[] = [
  'harassment_abuse',
  'hate_discrimination',
  'privacy_violation',
  'illegal_content',
  'spam',
  'other',
] as const;

export const REPORT_CATEGORY_LABELS: Readonly<Record<ReportCategory, string>> = {
  harassment_abuse: 'Harassment or abuse',
  hate_discrimination: 'Hate or discrimination',
  privacy_violation: 'Privacy violation',
  illegal_content: 'Illegal content',
  spam: 'Spam',
  other: 'Other',
};

export type ReportStatus = 'OPEN' | 'RESOLVED' | 'DISMISSED';

export type TargetType =
  | 'contribution'
  | 'event_record'
  | 'event_post'
  | 'source_card'
  | 'reflection'
  | 'profile';

export type ModerationAction = 'restrict' | 'quarantine' | 'dismiss';

export type ModerationState = 'visible' | 'restricted' | 'quarantined';

export type ContentCheckFailure =
  | 'disallowed_url_scheme'
  | 'length_limit_exceeded'
  | 'blocklist_match';

export interface ReportItem {
  id: string;
  reporter_id: string | null;
  source: 'user' | 'system_content_check';
  target_type: TargetType;
  target_id: string;
  category: ReportCategory;
  comment: string;
  status: ReportStatus;
  created_at: string;
  reporter_handle?: string | null;
  reporter_display_name?: string | null;
}

export interface ReportContentInput {
  targetType: TargetType | 'capsule_contribution';
  targetId: string;
  category: ReportCategory;
  comment?: string;
}

export interface InspectedContribution {
  contribution: {
    id: string;
    capsule_id: string;
    author_id: string;
    content_type: string;
    created_at: string;
    publish_publicly: boolean;
    ai_processing_consent: boolean;
    content_check_status: string;
    moderation_state: ModerationState;
  };
  payload?: {
    body_text?: string | null;
    video_url?: string | null;
  } | null;
  source_card?: {
    id: string;
    url: string;
    commentary?: string | null;
  } | null;
  media?: Array<{
    asset_id: string;
    mime: string;
    width: number;
    height: number;
  }>;
}
