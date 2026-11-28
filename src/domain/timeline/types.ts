// Pure TypeScript types for Timeline domain (Req 17.1 to 17.11, design.md "Timeline domain").
// Framework independent: no React, Next.js, DOM or Supabase imports.

export type TimelineFilter = 'All' | 'Mine' | 'Groups' | 'Events';

export type TimelineItemKind =
  | 'capsule_created'
  | 'capsule_sealed'
  | 'capsule_opened'
  | 'contribution'
  | 'reflection'
  | 'event_record'
  | 'event_created';

export interface BranchContinuation {
  id: string;
  contributorId: string;
  contributorName: string;
  text: string;
  timestamp: string;
}

export interface TimelineItem {
  id: string;
  kind: TimelineItemKind;
  timestamp: string; // ISO 8601 UTC
  title: string;
  summary?: string;
  capsuleId?: string;
  capsuleKind?: 'personal' | 'group' | 'annual';
  authorId?: string;
  authorHandle?: string;
  authorDisplayName?: string;
  isOwn?: boolean;
  eventId?: string;
  eventTitle?: string;
  mediaUrl?: string;
  mediaDescription?: string;
  continuations?: BranchContinuation[];
  /** Demo_Clock of the item's Demo_Sandbox (ISO 8601 UTC); null or absent for records outside a sandbox. Sandbox items are grouped against it. */
  sandboxClockAt?: string | null;
}

export interface TimelineGrouping {
  past: TimelineItem[];
  now: TimelineItem[];
  future: TimelineItem[];
}

export interface KeysetCursor {
  timestamp: string;
  id: string;
}
