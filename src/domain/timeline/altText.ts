// Pure TypeScript timeline accessible alt text generation (Req 17.11, Property 31).
// Framework independent: no React, Next.js, DOM or Supabase imports.

import { formatLocal } from '../dates/formatting';

/**
 * Returns non-empty alt text for a timeline image.
 * Uses the user-supplied description when present; otherwise returns "<item type>, <formatted date>" (Req 17.11, Property 31).
 */
export function getTimelineImageAlt(
  description: string | null | undefined,
  itemType: string,
  date: Date,
  timeZone?: string,
): string {
  if (description && description.trim().length > 0) {
    return description.trim();
  }

  const formattedDate = formatLocal(date, timeZone);
  const cleanType = itemType.trim().length > 0 ? itemType.trim() : 'Timeline photo';
  return `${cleanType}, ${formattedDate}`;
}
