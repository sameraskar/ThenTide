// Pure TypeScript timeline grouping and filtering (Req 17.1, 17.4, Property 29).
// Framework independent: no React, Next.js, DOM or Supabase imports.

import type { TimelineFilter, TimelineGrouping, TimelineItem } from './types';

function getLocalDateString(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    return parts; // 'YYYY-MM-DD' in en-CA
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Filters items according to the active timeline filter (Req 17.4).
 */
export function filterTimeline(items: TimelineItem[], filter: TimelineFilter = 'All'): TimelineItem[] {
  if (filter === 'All') return items;
  if (filter === 'Mine') return items.filter((item) => item.isOwn === true);
  if (filter === 'Groups') return items.filter((item) => item.capsuleKind === 'group');
  if (filter === 'Events') return items.filter((item) => Boolean(item.eventId));
  return items;
}

/**
 * Groups timeline items into Past, Now and Future based on local calendar day boundaries in timeZone (Req 17.1, Property 29).
 */
export function groupTimeline(
  items: TimelineItem[],
  nowMs: number,
  timeZone: string,
  filter: TimelineFilter = 'All',
): TimelineGrouping {
  const filtered = filterTimeline(items, filter);
  const nowDate = new Date(nowMs);
  const todayStr = getLocalDateString(nowDate, timeZone);

  const past: TimelineItem[] = [];
  const now: TimelineItem[] = [];
  const future: TimelineItem[] = [];

  for (const item of filtered) {
    const itemDate = new Date(item.timestamp);
    const itemDayStr = getLocalDateString(itemDate, timeZone);

    if (itemDayStr === todayStr) {
      now.push(item);
    } else if (itemDate.getTime() < nowMs) {
      past.push(item);
    } else {
      future.push(item);
    }
  }

  // Sort past descending (most recent first)
  past.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  // Sort now chronologically
  now.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  // Sort future chronologically (closest opening first)
  future.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  return { past, now, future };
}
