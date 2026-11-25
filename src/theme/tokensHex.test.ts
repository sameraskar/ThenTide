// Domain unit test: token module equals hex tables in steering documentation (Req 18.2, 18.3).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { dark, light } from './tokens';

interface TokenTable {
  [key: string]: string;
}

function parseMarkdownHexTable(content: string, headingPattern: RegExp): TokenTable {
  const out: TokenTable = {};
  const lines = content.split(/\r?\n/);
  let active = false;

  for (const line of lines) {
    if (headingPattern.test(line)) {
      active = true;
      continue;
    }
    if (active && /^##\s/.test(line)) {
      break;
    }
    if (active && line.startsWith('|')) {
      const cells = line.split('|').map((c) => c.trim());
      // Expecting | Label | `#HEX` | ...
      const label = cells[1]?.toLowerCase();
      const hexMatch = /^`(#[0-9A-Fa-f]{6})`$/.exec(cells[2] ?? '');
      if (label && hexMatch?.[1]) {
        out[label] = hexMatch[1].toUpperCase();
      }
    }
  }
  return out;
}

describe('Theme tokens equality with design system specification (Req 18.2, 18.3)', () => {
  const steeringPath = resolve(process.cwd(), '.kiro/steering/design-system.md');
  const steeringContent = readFileSync(steeringPath, 'utf8');

  it('matches all light tokens with design-system.md hex table', () => {
    const table = parseMarkdownHexTable(steeringContent, /^##\s*light tokens/i);

    expect(light.background.toUpperCase()).toBe(table['background']);
    expect(light.surface.toUpperCase()).toBe(table['surface']);
    expect(light.surfaceMuted.toUpperCase()).toBe(table['muted surface']);
    expect(light.ink.toUpperCase()).toBe(table['ink']);
    expect(light.textMuted.toUpperCase()).toBe(table['secondary text']);
    expect(light.teal.toUpperCase()).toBe(table['teal']);
    expect(light.tealText.toUpperCase()).toBe(table['accessible teal text']);
    expect(light.ember.toUpperCase()).toBe(table['ember']);
    expect(light.emberAccessible.toUpperCase()).toBe(table['accessible ember']);
    expect(light.brass.toUpperCase()).toBe(table['brass']);
    expect(light.border.toUpperCase()).toBe(table['border']);
  });

  it('matches all dark tokens with design-system.md hex table', () => {
    const table = parseMarkdownHexTable(steeringContent, /^##\s*dark tokens/i);

    expect(dark.background.toUpperCase()).toBe(table['background']);
    expect(dark.surface.toUpperCase()).toBe(table['surface']);
    expect(dark.surfaceRaised.toUpperCase()).toBe(table['raised surface']);
    expect(dark.text.toUpperCase()).toBe(table['text']);
    expect(dark.textMuted.toUpperCase()).toBe(table['secondary text']);
    expect(dark.sage.toUpperCase()).toBe(table['sage']);
    expect(dark.sageText.toUpperCase()).toBe(table['accessible sage text']);
    expect(dark.coral.toUpperCase()).toBe(table['coral']);
    expect(dark.stone.toUpperCase()).toBe(table['stone']);
    expect(dark.brass.toUpperCase()).toBe(table['brass']);
    expect(dark.border.toUpperCase()).toBe(table['border']);
  });
});
