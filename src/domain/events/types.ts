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

export const EVENT_CATEGORY_OPTIONS: ReadonlyArray<{ value: string; label: EventCategory }> = [
  { value: 'world_international', label: 'World and international affairs' },
  { value: 'politics_policy', label: 'Politics and public policy' },
  { value: 'local_community', label: 'Local and community' },
  { value: 'sports', label: 'Sports' },
  { value: 'science_research', label: 'Science and research' },
  { value: 'technology_innovation', label: 'Technology and innovation' },
  { value: 'business_economy', label: 'Business and economy' },
  { value: 'entertainment', label: 'Entertainment' },
  { value: 'movies_tv_music', label: 'Movies television and music' },
  { value: 'culture_society', label: 'Culture and society' },
  { value: 'gaming', label: 'Gaming' },
  { value: 'education', label: 'Education' },
  { value: 'environment_climate', label: 'Environment and climate' },
  { value: 'personal_milestones', label: 'Personal milestones' },
  { value: 'other', label: 'Other' },
];

export const EVENT_CATEGORIES: readonly EventCategory[] = EVENT_CATEGORY_OPTIONS.map((option) => option.label);

/** Formats database enum values and existing display labels for event UI. */
export function eventCategoryLabel(category: string): string {
  const enumValue = category.toLowerCase();
  return EVENT_CATEGORY_OPTIONS.find((option) => option.value === enumValue || option.label === category)?.label ?? category;
}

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
