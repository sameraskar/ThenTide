// Archive Pulse types for Home screen (Req 15.1, 15.4, 15.6, 15.8; design line 618).

export type ArchivePulseSectionKey =
  | 'filling_capsules'
  | 'upcoming_openings'
  | 'group_activity'
  | 'followed_events'
  | 'recent_public_capsules';

export interface FillingCapsuleItem {
  id: string;
  title: string;
  description: string;
  kind: 'personal' | 'group';
  created_at: string;
  sealing_deadline_at?: string | null;
  opens_at?: string | null;
}

export interface UpcomingOpeningItem {
  id: string;
  title: string;
  description: string;
  kind: 'personal' | 'group' | 'annual';
  opens_at: string;
  sealed_at: string;
}

export interface GroupActivityItem {
  id: string;
  title: string;
  kind: string;
  status: string;
  created_at: string;
}

export interface FollowedEventItem {
  id: string;
  slug: string;
  title: string;
  category: string;
  starts_at: string;
  ends_at: string;
  prediction_cutoff_at: string;
  phase: 'BEFORE' | 'DURING' | 'AFTER';
  predictions_frozen: boolean;
  followed_at: string;
}

export interface RecentPublicCapsuleItem {
  id: string;
  title: string;
  description: string;
  kind: string;
  opens_at: string;
  sealed_at: string;
  contribution_count: number;
}

export interface SectionState<T> {
  status: 'loading' | 'success' | 'error';
  items: T[];
  errorMessage: string | null;
  cursor: string | null;
  hasMore: boolean;
}
