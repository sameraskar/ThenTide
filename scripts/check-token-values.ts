// Verifies src/theme/tokens.ts equals the hex tables in .kiro/steering/design-system.md (task 3.5; Req 18.2, 18.3).
// Run: node scripts/check-token-values.ts [--selftest]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Table = Record<string, string>;

/** Extracts `key: '#HEX'` pairs from `export const <name> = { ... }` in tokens.ts source (text parse; avoids importing TS from a CommonJS package). */
export function parseTokensSource(src: string, name: 'light' | 'dark'): Table {
  const body = new RegExp(`export const ${name}\\s*=\\s*\\{([\\s\\S]*?)\\}\\s*as const`).exec(src)?.[1] ?? '';
  const out: Table = {};
  for (const m of body.matchAll(/(\w+)\s*:\s*'(#[0-9A-Fa-f]{6})'/g)) out[m[1]!] = m[2]!;
  return out;
}

// Steering row label (lowercase) -> token key.
const LIGHT_LABELS: Record<string, string> = {
  background: 'background',
  surface: 'surface',
  'muted surface': 'surfaceMuted',
  ink: 'ink',
  'secondary text': 'textMuted',
  teal: 'teal',
  'accessible teal text': 'tealText',
  ember: 'ember',
  'accessible ember': 'emberAccessible',
  brass: 'brass',
  border: 'border',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};
const DARK_LABELS: Record<string, string> = {
  background: 'background',
  surface: 'surface',
  'raised surface': 'surfaceRaised',
  text: 'text',
  'secondary text': 'textMuted',
  sage: 'sage',
  'accessible sage text': 'sageText',
  coral: 'coral',
  stone: 'stone',
  brass: 'brass',
  border: 'border',
};

/** Parses the markdown tables under "## Light tokens" and "## Dark tokens" into {label: HEX}. */
export function parseSteering(md: string): { light: Table; dark: Table } {
  const result = { light: {} as Table, dark: {} as Table };
  let section: 'light' | 'dark' | null = null;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^##\s+light tokens/i.test(line)) section = 'light';
    else if (/^##\s+dark tokens/i.test(line)) section = 'dark';
    else if (/^##\s/.test(line)) section = null;
    else if (section && line.startsWith('|')) {
      const cells = line.split('|').map((c) => c.trim());
      const label = cells[1]?.toLowerCase();
      const value = /^`(#[0-9A-Fa-f]{6})`$/.exec(cells[2] ?? '')?.[1];
      if (label && value) result[section][label] = value.toUpperCase();
    }
  }
  return result;
}

function compare(name: string, labels: Record<string, string>, steering: Table, tokens: Record<string, string>): string[] {
  const errors: string[] = [];
  for (const [label, key] of Object.entries(labels)) {
    const expected = steering[label];
    if (expected === undefined) errors.push(`${name}: steering row "${label}" not found`);
    else if (tokens[key]?.toUpperCase() !== expected) errors.push(`${name}.${key}: tokens ${tokens[key]} != steering ${expected}`);
  }
  for (const label of Object.keys(steering)) {
    if (!(label in labels)) errors.push(`${name}: steering row "${label}" has no token mapping`);
  }
  const mapped = new Set(Object.values(labels));
  for (const key of Object.keys(tokens)) {
    if (!mapped.has(key)) errors.push(`${name}.${key}: token not present in steering table`);
  }
  return errors;
}

export function checkValues(md: string, l: Table, d: Table): string[] {
  const s = parseSteering(md);
  return [...compare('light', LIGHT_LABELS, s.light, l), ...compare('dark', DARK_LABELS, s.dark, d)];
}

function selftest(): string[] {
  const failures: string[] = [];
  const row = (label: string, v: string) => `| ${label} | \`${v}\` |`;
  const md = (lv: string) =>
    [
      '## Light tokens',
      '| Token | Value |',
      '|---|---|',
      ...Object.entries(LIGHT_LABELS).map(([k]) => row(k, k === 'ink' ? lv : '#112233')),
      '## Dark tokens',
      '| Token | Value |',
      '|---|---|',
      ...Object.keys(DARK_LABELS).map((k) => row(k, '#445566')),
    ].join('\n');
  const flatLight = Object.fromEntries(Object.values(LIGHT_LABELS).map((k) => [k, k === 'ink' ? '#26302F' : '#112233']));
  const flatDark = Object.fromEntries(Object.values(DARK_LABELS).map((k) => [k, '#445566']));
  if (checkValues(md('#26302F'), flatLight, flatDark).length !== 0) failures.push('matching fixture should pass');
  if (checkValues(md('#26302E'), flatLight, flatDark).length !== 1) failures.push('one wrong hex should give one error');
  if (checkValues(md('#26302f'), flatLight, flatDark).length !== 0) failures.push('hex comparison is case-insensitive');
  if (checkValues(md('#26302F'), { ...flatLight, extra: '#000000' }, flatDark).length !== 1) failures.push('extra token should fail');
  if (checkValues('no tables', flatLight, flatDark).length === 0) failures.push('missing tables should fail');
  const src = "export const light = {\n  a: '#112233',\n  b: '#AABBCC',\n} as const;\nexport const dark = {\n  c: '#445566',\n} as const;";
  const pl = parseTokensSource(src, 'light');
  const pd = parseTokensSource(src, 'dark');
  if (Object.keys(pl).length !== 2 || pl.b !== '#AABBCC' || Object.keys(pd).length !== 1) failures.push('tokens source parse');
  return failures;
}

function main(): number {
  if (process.argv.includes('--selftest')) {
    const failures = selftest();
    if (failures.length > 0) {
      console.error('check-token-values selftest FAILED:\n' + failures.map((f) => `  - ${f}`).join('\n'));
      return 1;
    }
    console.log('check-token-values selftest passed.');
    return 0;
  }
  const root = resolve(import.meta.dirname, '..');
  const md = readFileSync(resolve(root, '.kiro/steering/design-system.md'), 'utf8');
  const tokensSrc = readFileSync(resolve(root, 'src/theme/tokens.ts'), 'utf8');
  const l = parseTokensSource(tokensSrc, 'light');
  const d = parseTokensSource(tokensSrc, 'dark');
  const errors = checkValues(md, l, d);
  if (errors.length > 0) {
    console.error(errors.join('\n'));
    return 1;
  }
  console.log(
    `check-token-values: ${Object.keys(l).length} light and ${Object.keys(d).length} dark tokens match design-system.md.`,
  );
  return 0;
}

if (import.meta.main) process.exitCode = main();
