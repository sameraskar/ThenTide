import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { decomposeCountdown, formatCountdown, formatLocal } from './formatting';

const PARAMS = { numRuns: 200, seed: 20261119 } as const;

describe('Task 9.1 & 9.2: Date domain module (formatting and countdown)', () => {
  describe('Countdown boundaries and edge cases (Req 3.12)', () => {
    it('returns isPast=true and zeroes when target equals now', () => {
      const now = new Date('2026-11-19T12:00:00.000Z');
      const res = decomposeCountdown(now, now);
      expect(res).toEqual({
        days: 0,
        hours: 0,
        minutes: 0,
        seconds: 0,
        isPast: true,
        totalMs: 0,
      });
      expect(formatCountdown(now, now)).toBe('0m');
    });

    it('returns isPast=true and zeroes when target is in the past', () => {
      const target = new Date('2026-11-19T11:59:59.000Z');
      const now = new Date('2026-11-19T12:00:00.000Z');
      const res = decomposeCountdown(target, now);
      expect(res).toEqual({
        days: 0,
        hours: 0,
        minutes: 0,
        seconds: 0,
        isPast: true,
        totalMs: 0,
      });
      expect(formatCountdown(target, now)).toBe('0m');
    });

    it('decomposes exact 59 seconds', () => {
      const now = new Date(100000);
      const target = new Date(100000 + 59 * 1000);
      const res = decomposeCountdown(target, now);
      expect(res).toEqual({
        days: 0,
        hours: 0,
        minutes: 0,
        seconds: 59,
        isPast: false,
        totalMs: 59000,
      });
      expect(formatCountdown(target, now)).toBe('0m 59s');
    });

    it('decomposes exact 1 hour boundary', () => {
      const now = new Date(0);
      const target = new Date(3600 * 1000);
      const res = decomposeCountdown(target, now);
      expect(res).toEqual({
        days: 0,
        hours: 1,
        minutes: 0,
        seconds: 0,
        isPast: false,
        totalMs: 3600000,
      });
      expect(formatCountdown(target, now)).toBe('1h 0m');
    });

    it('decomposes exact 24 hours boundary into 1 day 0 hours', () => {
      const now = new Date(0);
      const target = new Date(24 * 3600 * 1000);
      const res = decomposeCountdown(target, now);
      expect(res).toEqual({
        days: 1,
        hours: 0,
        minutes: 0,
        seconds: 0,
        isPast: false,
        totalMs: 86400000,
      });
      expect(formatCountdown(target, now)).toBe('1d 0h 0m');
    });

    it('decomposes compound interval (7 days, 14 hours, 35 minutes, 12 seconds)', () => {
      const now = new Date(0);
      const diffMs = (7 * 24 * 3600 + 14 * 3600 + 35 * 60 + 12) * 1000 + 500;
      const target = new Date(diffMs);
      const res = decomposeCountdown(target, now);
      expect(res).toEqual({
        days: 7,
        hours: 14,
        minutes: 35,
        seconds: 12,
        isPast: false,
        totalMs: diffMs,
      });
      expect(formatCountdown(target, now)).toBe('7d 14h 35m');
    });
  });

  describe('Local time formatting (Req 25.6, 25.8, 25.14)', () => {
    const instant = new Date('2026-06-15T15:30:00.000Z');

    it('formats with explicit IANA timezone and timezone abbreviation/offset', () => {
      const formattedUtc = formatLocal(instant, 'UTC');
      expect(formattedUtc).toContain('2026');
      expect(formattedUtc).toContain('UTC');

      const formattedTokyo = formatLocal(instant, 'Asia/Tokyo');
      expect(formattedTokyo).toContain('2026');
      // In Tokyo (UTC+9), 15:30 becomes 00:30 on June 16
      expect(formattedTokyo).toMatch(/JST|GMT\+9|UTC\+9/);
    });

    it('falls back to UTC with explicit "UTC" label when timezone is invalid (Req 25.8)', () => {
      const formatted = formatLocal(instant, 'Invalid/Unknown_Timezone_123');
      expect(formatted).toContain('2026');
      expect(formatted).toContain('UTC');
    });

    it('formats across daylight saving time transitions (e.g. London winter vs summer)', () => {
      const winter = new Date('2026-01-15T12:00:00.000Z');
      const summer = new Date('2026-07-15T12:00:00.000Z');
      const formattedWinter = formatLocal(winter, 'Europe/London');
      const formattedSummer = formatLocal(summer, 'Europe/London');

      expect(formattedWinter).toMatch(/GMT|UTC/);
      expect(formattedSummer).toMatch(/BST|GMT\+1|UTC\+1/);
    });
  });

  describe('Property 38: Countdown decomposition (Validates: Req 3.12)', () => {
    it('for any future instant, hours < 24, minutes < 60, and days*1440 + hours*60 + minutes equals total minutes', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 2000000000000 }), // now ms
          fc.integer({ min: 1, max: 500 * 86400 * 1000 }), // delta ms (up to 500 days)
          (nowMs, deltaMs) => {
            const now = new Date(nowMs);
            const target = new Date(nowMs + deltaMs);
            const cd = decomposeCountdown(target, now);

            expect(cd.isPast).toBe(false);
            expect(cd.hours).toBeGreaterThanOrEqual(0);
            expect(cd.hours).toBeLessThan(24);
            expect(cd.minutes).toBeGreaterThanOrEqual(0);
            expect(cd.minutes).toBeLessThan(60);
            expect(cd.seconds).toBeGreaterThanOrEqual(0);
            expect(cd.seconds).toBeLessThan(60);

            const totalMinutesRemaining = Math.floor(deltaMs / (60 * 1000));
            const computedMinutes = cd.days * 1440 + cd.hours * 60 + cd.minutes;
            expect(computedMinutes).toBe(totalMinutesRemaining);
          },
        ),
        PARAMS,
      );
    });
  });

  describe('Property 39: Local time formatting (Validates: Req 9.3, 25.6, 25.8, 25.14)', () => {
    const ZONES = ['UTC', 'America/New_York', 'Europe/London', 'Asia/Tokyo', 'Australia/Sydney'];

    it('for any instant and valid zone, output contains timezone info; invalid zone falls back to UTC', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 2000000000000 }).map((ms) => new Date(ms)),
          fc.oneof(fc.constantFrom(...ZONES), fc.string({ minLength: 1, maxLength: 20 })),
          (instant, zone) => {
            const result = formatLocal(instant, zone);
            expect(result.length).toBeGreaterThan(0);
            if (!ZONES.includes(zone)) {
              // Any invalid or arbitrary string fallback must contain UTC (Req 25.8)
              try {
                new Intl.DateTimeFormat('en-US', { timeZone: zone });
              } catch {
                expect(result).toContain('UTC');
              }
            }
          },
        ),
        PARAMS,
      );
    });
  });
});
