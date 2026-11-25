// Contrast unit test (task 3.6; Req 18.5, 18.25; design: "Contrast verification").
// Recomputes every declared pairing from the semantic palette so a token change cannot silently
// break the contrast requirements. Each assertion message carries the computed ratio.
//
// The hex tokens are owner-locked. Pairs below 4.5:1 (light textMuted on background 4.21:1 and on
// muted surface 3.85:1, light ember on muted surface 4.46:1, dark coral on surface 3.93:1 and raised
// 3.42:1) are FORBIDDEN_PAIRS: the test asserts they stay below 4.5:1 so the forbidden list cannot go
// stale, and TEXT_UTILITY_RULES (enforced by scripts/check-tokens.ts) keeps components off them.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_PAIRS,
  MIN_TEXT_CONTRAST,
  SURFACE_ROLES,
  TEXT_PAIRS,
  TEXT_UTILITY_RULES,
  contrastRatio,
  parseHex,
  relativeLuminance,
  resolvePair,
} from './contrast';
import { TEXT_ROLES } from './semantic';
import type { ThemeName } from './tokens';

const THEME_NAMES = ['light', 'dark'] as const satisfies readonly ThemeName[];
const fmt = (r: number) => `${r.toFixed(2)}:1`;

describe('contrastRatio', () => {
  it('is 21 for black on white and 1 for identical colours', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 10);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 10);
    expect(contrastRatio('#55796E', '#55796E')).toBe(1);
  });

  it('matches known WCAG values', () => {
    // #777777 on white is the classic 4.48:1 near-miss; #767676 is the lightest grey passing 4.5:1.
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(relativeLuminance('#FFFFFF')).toBe(1);
    expect(relativeLuminance('#000000')).toBe(0);
  });

  it('accepts lowercase hex and rejects other formats', () => {
    expect(parseHex('#9f533d')).toEqual([0x9f, 0x53, 0x3d]);
    for (const bad of ['#FFF', 'FFFFFF', '#GGGGGG', '#FFFFFFFF', 'rgb(0,0,0)', '']) {
      expect(() => parseHex(bad), bad).toThrow();
    }
  });

  it('is symmetric and within [1, 21] for any pair of colours (property)', () => {
    const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, '0')}`);
    fc.assert(
      fc.property(hex, hex, (a, b) => {
        const ab = contrastRatio(a, b);
        expect(ab).toBe(contrastRatio(b, a));
        expect(ab).toBeGreaterThanOrEqual(1);
        expect(ab).toBeLessThanOrEqual(21 + 1e-9);
      }),
      { numRuns: 500 },
    );
  });
});

describe('TEXT_PAIRS (permitted pairings)', () => {
  const rows = TEXT_PAIRS.map((pair) => ({ pair, ...resolvePair(pair) }));

  it.each(rows)('$pair.kind $label meets its minimum', ({ pair, label, ratio }) => {
    expect(ratio, `${pair.kind} ${label}: ${fmt(ratio)} (minimum ${pair.min}:1)`).toBeGreaterThanOrEqual(pair.min);
  });

  it('covers accessible teal, ember and sage text on every permitted surface (Req 18.5)', () => {
    const has = (theme: string, fg: string, bg: string) =>
      TEXT_PAIRS.some((p) => p.theme === theme && p.fg === fg && p.bg === bg && p.min >= MIN_TEXT_CONTRAST);
    for (const bg of ['bg', 'surface', 'surfaceAlt']) expect(has('light', 'accentText', bg), bg).toBe(true);
    for (const bg of ['bg', 'surface']) expect(has('light', 'nowText', bg), bg).toBe(true);
    for (const bg of ['bg', 'surface', 'surfaceAlt']) expect(has('dark', 'accentText', bg), bg).toBe(true);
  });

  it('never lists a forbidden pairing as permitted', () => {
    for (const f of FORBIDDEN_PAIRS) {
      expect(TEXT_PAIRS.some((p) => p.theme === f.theme && p.fg === f.fg && p.bg === f.bg)).toBe(false);
    }
  });

  it('classifies every (theme, text role, surface) as permitted or forbidden', () => {
    for (const theme of THEME_NAMES) {
      for (const fg of TEXT_ROLES) {
        for (const bg of SURFACE_ROLES) {
          const permitted = TEXT_PAIRS.some((p) => p.kind === 'text' && p.theme === theme && p.fg === fg && p.bg === bg);
          const forbidden = FORBIDDEN_PAIRS.some((p) => p.theme === theme && p.fg === fg && p.bg === bg);
          expect(permitted !== forbidden, `${theme} ${fg} on ${bg}: exactly one of permitted/forbidden`).toBe(true);
        }
      }
    }
  });
});

describe('FORBIDDEN_PAIRS', () => {
  it.each(FORBIDDEN_PAIRS.map((f) => ({ f, ...resolvePair(f) })))(
    '$label is below 4.5:1 ($f.reason)',
    ({ f, label, ratio }) => {
      expect(ratio, `${label}: ${fmt(ratio)} must stay below ${MIN_TEXT_CONTRAST}:1`).toBeLessThan(MIN_TEXT_CONTRAST);
      expect(ratio, `${label}: ${fmt(ratio)}, design.md states ${f.designRatio}:1`).toBeCloseTo(f.designRatio, 2);
    },
  );

  it.each([
    ['light', 'nowText', 'surfaceAlt', 4.46],
    ['light', 'textMuted', 'bg', 4.21],
    ['light', 'textMuted', 'surfaceAlt', 3.85],
    ['dark', 'nowText', 'surface', 3.93],
    ['dark', 'nowText', 'surfaceAlt', 3.42],
  ] as const)('includes %s %s on %s at about %s:1', (theme, fg, bg, want) => {
    const f = FORBIDDEN_PAIRS.find((p) => p.theme === theme && p.fg === fg && p.bg === bg);
    expect(f).toBeDefined();
    expect(resolvePair(f!).ratio).toBeCloseTo(want, 2);
  });
});

describe('TEXT_UTILITY_RULES (theme-independent usage)', () => {
  it.each(TEXT_UTILITY_RULES)('$utility splits all surfaces into allowed and forbidden', (rule) => {
    const all = [...rule.allowedOn, ...rule.forbiddenOn].sort();
    expect(all).toEqual([...SURFACE_ROLES].sort());
  });

  it.each(TEXT_UTILITY_RULES)('$utility passes 4.5:1 in both themes on every allowed surface', (rule) => {
    for (const theme of THEME_NAMES) {
      for (const bg of rule.allowedOn) {
        const { label, ratio } = resolvePair({ theme, fg: rule.role, bg });
        expect(ratio, `${label}: ${fmt(ratio)}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    }
  });

  it.each(TEXT_UTILITY_RULES)('$utility fails 4.5:1 in at least one theme on every forbidden surface', (rule) => {
    for (const bg of rule.forbiddenOn) {
      const ratios = THEME_NAMES.map((theme) => resolvePair({ theme, fg: rule.role, bg }).ratio);
      expect(Math.min(...ratios), `${rule.utility} on ${bg}: ${ratios.map(fmt).join(' / ')}`).toBeLessThan(MIN_TEXT_CONTRAST);
    }
  });

  it('forbids every FORBIDDEN_PAIRS surface for its role', () => {
    for (const f of FORBIDDEN_PAIRS) {
      const rule = TEXT_UTILITY_RULES.find((r) => r.role === f.fg);
      expect(rule?.forbiddenOn, `${f.theme} ${f.fg} on ${f.bg}`).toContain(f.bg);
    }
  });

  it('pins the agreed rules: text-muted on surface only, now-text on page background only', () => {
    const byUtility = Object.fromEntries(TEXT_UTILITY_RULES.map((r) => [r.utility, r.allowedOn]));
    expect(byUtility['text-text-muted']).toEqual(['surface']);
    expect(byUtility['text-now-text']).toEqual(['bg']);
  });
});

describe('design.md contrast table', () => {
  // [theme, role, on bg, on surface, on surfaceAlt] as published in design.md "Contrast verification".
  const TABLE = [
    ['light', 'textMuted', 4.21, 4.76, 3.85],
    ['light', 'accentText', 6.17, 6.97, 5.64],
    ['light', 'nowText', 4.88, 5.51, 4.46],
    ['dark', 'textMuted', 9.27, 7.67, 6.67],
    ['dark', 'accentText', 6.78, 5.61, 4.88],
    ['dark', 'nowText', 4.75, 3.93, 3.42],
  ] as const;

  it.each(TABLE)('%s %s matches the published ratios', (theme, fg, onBg, onSurface, onAlt) => {
    const got = SURFACE_ROLES.map((bg) => resolvePair({ theme, fg, bg }).ratio);
    const want = [onBg, onSurface, onAlt];
    got.forEach((r, i) => expect(r, `${theme} ${fg}: ${fmt(r)} vs design ${want[i]}`).toBeCloseTo(want[i]!, 2));
  });
});
