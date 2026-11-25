// Pure domain types for Events, Event Rooms, phases, and hierarchy.
// Aligned with requirements 8.1, 8.2, 9.1, 9.14, 26.3.

export type EventCategory =
  | 'World and international affairs'
  | 'Politics and public policy'
  | 'Local and community'
  | 'Sports'
  | 'Science and research'
  | 'Technology and innovation'
  | 'Business and economy'
  | 'Entertainment'
  | 'Movies television and music'
  | 'Culture and society'
  | 'Gaming'
  | 'Education'
  | 'Environment and climate'
  | 'Personal milestones'
  | 'Other';

export const EVENT_CATEGORIES: readonly EventCategory[] = [
  'World and international affairs',
  'Politics and public policy',
  'Local and community',
  'Sports',
  'Science and research',
  'Technology and innovation',
  'Business and economy',
  'Entertainment',
  'Movies television and music',
  'Culture and society',
  'Gaming',
  'Education',
  'Environment and climate',
  'Personal milestones',
  'Other',
] as const;

export type EventPhase = 'BEFORE' | 'DURING' | 'AFTER';

export type EventRecordKind = 'prediction' | 'live_experience' | 'event_reflection';

export type PredictionSubkind = 'prediction' | 'expectation';

export type DemoScope = 'none' | 'showcase' | 'template' | 'sandbox';

export interface EventModel {
  id: string;
  slug: string;
  title: string;
  category: EventCategory;
  startsAt: Date;
  endsAt: Date;
  predictionCutoffAt: Date;
  parentEventId?: string | null;
  status: 'scheduled' | 'active' | 'concluded' | 'cancelled';
  outcomeSummary?: string | null;
  snapshotPhase?: EventPhase | null;
  demoScope: DemoScope;
  sandboxId?: string | null;
}
