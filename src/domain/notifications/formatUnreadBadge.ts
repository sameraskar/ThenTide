// Pure function for unread notification badge formatting (Task 21.2, Property 23)
// Requirements: 16.12. Design lines 465, 1042, 2183.

/**
 * Formats the count of unread notifications for display in the badge.
 * - Returns null when count is 0 or non-positive (hidden when 0).
 * - Returns the exact decimal string for 1 to 99.
 * - Returns "99+" for 100 or more.
 */
export function formatUnreadBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) {
    return null;
  }

  const rounded = Math.floor(count);
  if (rounded <= 0) {
    return null;
  }

  if (rounded >= 100) {
    return '99+';
  }

  return String(rounded);
}
