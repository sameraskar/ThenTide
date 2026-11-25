// Pure TypeScript date formatting and countdown decomposition (Req 3.12, 25.6, 25.7, 25.8, 25.14).
// Framework independent: no React, Next.js, DOM or Supabase imports.

export interface CountdownDecomposition {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isPast: boolean;
  totalMs: number;
}

/**
 * Decomposes time remaining until target instant into days, hours (< 24), minutes (< 60), seconds (< 60).
 * If target is at or before now, returns isPast: true with zeroed values (Req 3.12).
 */
export function decomposeCountdown(target: Date, now: Date): CountdownDecomposition {
  const totalMs = target.getTime() - now.getTime();
  if (totalMs <= 0) {
    return {
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      isPast: true,
      totalMs: 0,
    };
  }

  const SECOND_MS = 1_000;
  const MINUTE_MS = 60 * SECOND_MS;
  const HOUR_MS = 60 * MINUTE_MS;
  const DAY_MS = 24 * HOUR_MS;

  const days = Math.floor(totalMs / DAY_MS);
  const remainderAfterDays = totalMs % DAY_MS;
  const hours = Math.floor(remainderAfterDays / HOUR_MS);
  const remainderAfterHours = remainderAfterDays % HOUR_MS;
  const minutes = Math.floor(remainderAfterHours / MINUTE_MS);
  const remainderAfterMinutes = remainderAfterHours % MINUTE_MS;
  const seconds = Math.floor(remainderAfterMinutes / SECOND_MS);

  return {
    days,
    hours,
    minutes,
    seconds,
    isPast: false,
    totalMs,
  };
}

/**
 * Returns a human-friendly countdown label such as "12d 4h 30m" or "45m 10s" or "Expired".
 */
export function formatCountdown(target: Date, now: Date): string {
  const cd = decomposeCountdown(target, now);
  if (cd.isPast) return '0m';
  if (cd.days > 0) {
    return `${cd.days}d ${cd.hours}h ${cd.minutes}m`;
  }
  if (cd.hours > 0) {
    return `${cd.hours}h ${cd.minutes}m`;
  }
  return `${cd.minutes}m ${cd.seconds}s`;
}

/**
 * Formats a date in a specified or local timezone, appending timezone abbreviation or UTC offset (Req 25.6, 25.7).
 * If the timezone cannot be determined or is invalid, falls back to UTC labeled as UTC (Req 25.8).
 */
export function formatLocal(
  date: Date,
  timeZone?: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  const fallbackOptions: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
    ...options,
  };

  // Attempt target timezone or system timezone
  const targetZone = timeZone || (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      ...fallbackOptions,
      timeZone: targetZone,
    });
    return formatter.format(date);
  } catch {
    // Fall back to UTC and explicitly label as UTC (Req 25.8)
    try {
      const utcFormatter = new Intl.DateTimeFormat('en-US', {
        ...fallbackOptions,
        timeZone: 'UTC',
      });
      return utcFormatter.format(date);
    } catch {
      return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
    }
  }
}
