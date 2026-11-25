// Design-token lint (task 3.5; Req 18.1, 18.10, 18.11).
// Run: node scripts/check-tokens.ts [--selftest]
// Scans app/ and src/ (.ts, .tsx, .js, .jsx, .mjs, .cjs, .css), excluding src/theme/ and test files, and fails on:
//   hex colour literals (#RGB, #RGBA, #RRGGBB, #RRGGBBAA); colour functions rgb()/rgba()/hsl()/hsla()/hwb()/
//   oklch()/oklab()/lab()/lch(); Tailwind arbitrary colour values (bg-[#...], text-[rgb(...)], border-[hsl(...)],
//   fill-[color:...]); `fontFamily:` string literals and CSS `font-family` declarations not using var();
//   numeric `borderRadius` values, CSS `border-radius` literals and Tailwind arbitrary radii (rounded-[12px]);
//   string colours inside inline `style={{ ... }}` objects (color, backgroundColor, borderColor, fill, stroke ...).
// var(--...) references are allowed everywhere, so the app/globals.css @theme mapping passes.
// Task 3.6 (Req 18.5): text/background pairing rules, generated from TEXT_UTILITY_RULES in
// src/theme/contrast.ts (theme-independent, so a pairing that passes in one theme cannot fail in the other):
//   text-muted-on-bg-or-muted  `text-text-muted` with `bg-bg` or `bg-surface-alt` (light 4.21:1 / 3.85:1);
//                              allowed only on `bg-surface`.
//   now-text-off-page-bg       `text-now-text` with `bg-surface` or `bg-surface-alt` (dark coral 3.93:1 /
//                              3.42:1, light ember on muted 4.46:1); allowed only on `bg-bg`.
// Detection is same-literal only: one string/template literal in a script file, or one CSS rule block,
// holding both utilities (any variant prefix, `!` or opacity suffix), or CSS `color: var(--[tt-]color-<role>)`
// with a `background[-color]` using `var(--[tt-]color-<surface>)`. Not detected: classes split across
// literals or cn() arguments, text that inherits its background from an ancestor element (including the
// page background), and runtime-composed class names. Those cases are covered by code review of each usage.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { SURFACE_UTILITY, TEXT_UTILITY_RULES, type TextUtilityRule } from '../src/theme/contrast.ts';

export type Rule =
  | 'hex-color'
  | 'color-function'
  | 'arbitrary-color'
  | 'font-family-literal'
  | 'numeric-border-radius'
  | 'arbitrary-radius'
  | 'inline-style-color'
  | PairingRule;

export type PairingRule = 'text-muted-on-bg-or-muted' | 'now-text-off-page-bg';

export interface Violation {
  file: string;
  line: number;
  column: number;
  rule: Rule;
  text: string;
}

type Lang = 'script' | 'css';

const COLOR_FN = String.raw`(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\s*\(`;
const STYLE_COLOR_PROPS = String.raw`(?:color|background|backgroundColor|border(?:Top|Right|Bottom|Left|Block|Inline)?Color|outlineColor|textDecorationColor|caretColor|accentColor|fill|stroke)`;

const RULES: Array<{ rule: Rule; re: RegExp; langs: readonly Lang[] }> = [
  {
    rule: 'arbitrary-color',
    re: new RegExp(String.raw`[\w:!-]*-\[(?:#|color:|${COLOR_FN})[^\]\s]*\]`, 'g'),
    langs: ['script', 'css'],
  },
  {
    rule: 'hex-color',
    re: /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g,
    langs: ['script', 'css'],
  },
  { rule: 'color-function', re: new RegExp(String.raw`\b${COLOR_FN}`, 'g'), langs: ['script', 'css'] },
  { rule: 'font-family-literal', re: /\bfontFamily\s*:\s*['"`](?!var\()/g, langs: ['script'] },
  { rule: 'font-family-literal', re: /(?<![\w-])font-family\s*:\s*(?!var\()[^;}\s]/g, langs: ['css'] },
  {
    rule: 'numeric-border-radius',
    re: /\bborder(?:Top|Bottom)?(?:Left|Right|Start|End)?Radius\s*:\s*['"`]?-?\d/g,
    langs: ['script'],
  },
  {
    rule: 'numeric-border-radius',
    re: /(?<![\w-])border(?:-(?:top|bottom|start|end)(?:-(?:left|right|start|end))?)?-radius\s*:\s*-?\.?\d/g,
    langs: ['css'],
  },
  { rule: 'arbitrary-radius', re: /\brounded(?:-[a-z]{1,2})?-\[(?!var\()[^\]\s]*\]/g, langs: ['script', 'css'] },
  {
    rule: 'inline-style-color',
    re: new RegExp(String.raw`(?<=style=\{\{[^}]*)\b${STYLE_COLOR_PROPS}\s*:\s*['"\`](?!var\()`, 'g'),
    langs: ['script'],
  },
];

/** Inner matches already reported by an enclosing arbitrary-color match are dropped (one report per class). */
const COVERED_BY_ARBITRARY: ReadonlySet<Rule> = new Set(['hex-color', 'color-function']);

/** Replaces comments with spaces (keeps line/column positions). Script line comments only count at a token boundary so URLs in strings survive. */
function maskComments(src: string, lang: Lang): string {
  const blank = (m: string) => m.replace(/[^\n]/g, ' ');
  const noBlocks = src.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (lang === 'css') return noBlocks;
  return noBlocks.replace(/(^|[\s;{}(),])\/\/[^\n]*/g, (m, p1: string) => p1 + blank(m.slice(p1.length)));
}

function langOf(file: string): Lang {
  return file.endsWith('.css') ? 'css' : 'script';
}

/** Base utility of a Tailwind class token: drops variants (md:, dark:, hover:), `!` and an opacity suffix. */
function baseUtility(token: string): string {
  return (token.split(':').pop() ?? '').replace(/^!|!$/g, '').replace(/\/[^/\s]*$/, '');
}

const PAIRING_RULE_NAMES: Readonly<Partial<Record<TextUtilityRule['role'], PairingRule>>> = {
  textMuted: 'text-muted-on-bg-or-muted',
  nowText: 'now-text-off-page-bg',
};

/** Utility name without its namespace prefix, as used in the CSS variables (`text-now-text` -> `now-text`). */
const cssName = (utility: string) => utility.replace(/^(?:text|bg)-/, '');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface PairingCheck {
  rule: PairingRule;
  textUtility: string;
  forbiddenBgUtilities: readonly string[];
  allowedBgUtilities: readonly string[];
  cssColor: RegExp;
  cssForbiddenBg: RegExp;
}

export const PAIRING_CHECKS: readonly PairingCheck[] = TEXT_UTILITY_RULES.filter((r) => r.forbiddenOn.length > 0).map(
  (r) => {
    const rule = PAIRING_RULE_NAMES[r.role];
    if (!rule) throw new Error(`check-tokens: no rule name for forbidden pairings of ${r.role}`);
    const forbiddenBgUtilities = r.forbiddenOn.map((s) => SURFACE_UTILITY[s]);
    const bgAlternation = forbiddenBgUtilities.map((u) => escapeRe(cssName(u))).join('|');
    return {
      rule,
      textUtility: r.utility,
      forbiddenBgUtilities,
      allowedBgUtilities: r.allowedOn.map((s) => SURFACE_UTILITY[s]),
      cssColor: new RegExp(String.raw`(?<![\w-])color\s*:\s*var\(\s*--(?:tt-)?color-${escapeRe(cssName(r.utility))}\s*\)`),
      cssForbiddenBg: new RegExp(
        String.raw`(?<![\w-])background(?:-color)?\s*:[^;}]*var\(\s*--(?:tt-)?color-(?:${bgAlternation})\s*\)`,
      ),
    };
  },
);

function classPairingHits(classText: string): PairingRule[] {
  const bases = new Set(classText.split(/[\s'"`]+/).map(baseUtility));
  return PAIRING_CHECKS.filter(
    (c) => bases.has(c.textUtility) && c.forbiddenBgUtilities.some((bg) => bases.has(bg)),
  ).map((c) => c.rule);
}

const STRING_LITERAL = /'(?:\\.|[^\\'\n])*'|"(?:\\.|[^\\"\n])*"|`(?:\\.|[^\\`])*`/g;
const CSS_BLOCK = /\{[^{}]*\}/g;

/** Same-literal / same-rule-block detection of forbidden text/background pairings (see header). */
function findForbiddenPairings(masked: string, lang: Lang): Array<{ idx: number; rule: PairingRule; text: string }> {
  const out: Array<{ idx: number; rule: PairingRule; text: string }> = [];
  const re = lang === 'css' ? CSS_BLOCK : STRING_LITERAL;
  re.lastIndex = 0;
  for (const m of masked.matchAll(re)) {
    const body = m[0];
    const hits = new Set<PairingRule>();
    if (lang === 'css') {
      for (const c of PAIRING_CHECKS) if (c.cssColor.test(body) && c.cssForbiddenBg.test(body)) hits.add(c.rule);
      for (const a of body.matchAll(/@apply\s+([^;}]*)/g)) for (const r of classPairingHits(a[1] ?? '')) hits.add(r);
    } else {
      for (const r of classPairingHits(body)) hits.add(r);
    }
    const text = body.length > 80 ? `${body.slice(0, 77)}...` : body;
    for (const rule of hits) out.push({ idx: m.index ?? 0, rule, text });
  }
  return out;
}

export function scanSource(file: string, source: string): Violation[] {
  const lang = langOf(file);
  const masked = maskComments(source, lang);
  const lineStarts = [0];
  for (let i = 0; i < masked.length; i++) if (masked[i] === '\n') lineStarts.push(i + 1);
  const found: Array<{ idx: number; end: number; rule: Rule; text: string }> = [];
  for (const { rule, re, langs } of RULES) {
    if (!langs.includes(lang)) continue;
    re.lastIndex = 0;
    for (const m of masked.matchAll(re)) {
      const idx = m.index ?? 0;
      found.push({ idx, end: idx + m[0].length, rule, text: m[0] });
    }
  }
  for (const { idx, rule, text } of findForbiddenPairings(masked, lang)) {
    found.push({ idx, end: idx + text.length, rule, text });
  }
  const arbitrary = found.filter((f) => f.rule === 'arbitrary-color');
  const kept = found.filter(
    (f) => !(COVERED_BY_ARBITRARY.has(f.rule) && arbitrary.some((a) => f.idx >= a.idx && f.idx < a.end)),
  );
  const out = kept.map(({ idx, rule, text }) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= idx) lo = mid;
      else hi = mid - 1;
    }
    return { file, line: lo + 1, column: idx - lineStarts[lo]! + 1, rule, text };
  });
  return out.sort((a, b) => a.line - b.line || a.column - b.column);
}

const EXTENSIONS = /\.(?:ts|tsx|js|jsx|mjs|cjs|css)$/;
const TEST_FILE = /(?:\.test\.|\.spec\.|[\\/]__tests__[\\/]|[\\/]__fixtures__[\\/])/;

export function isExcluded(rel: string): boolean {
  const norm = rel.split(sep).join('/');
  return norm.startsWith('src/theme/') || TEST_FILE.test(norm) || norm.endsWith('.d.ts');
}

function* walk(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) yield* walk(full);
    else if (EXTENSIONS.test(name)) yield full;
  }
}

export function checkTokens(root: string): Violation[] {
  const out: Violation[] = [];
  for (const top of ['app', 'src']) {
    for (const file of walk(join(root, top))) {
      const rel = relative(root, file);
      if (isExcluded(rel)) continue;
      out.push(...scanSource(rel.split(sep).join('/'), readFileSync(file, 'utf8')));
    }
  }
  return out;
}

function selftest(): string[] {
  const failures: string[] = [];
  const expectRules = (name: string, src: string, rules: Rule[], file = 'fixture.tsx') => {
    const got = scanSource(file, src).map((v) => v.rule);
    if (JSON.stringify(got) !== JSON.stringify(rules)) failures.push(`${name}: expected [${rules}] got [${got}]`);
  };
  // Script files.
  expectRules('hex6', "const a = { color: '#F3F0E8' };", ['hex-color']);
  expectRules('hex3', 'const a = "#abc";', ['hex-color']);
  expectRules('hex8', 'const a = `#F3F0E8CC`;', ['hex-color']);
  expectRules('hex4', 'const a = "#abcd";', ['hex-color']);
  expectRules('rgb', "const a = 'x'; const b = rgb(1,2,3);", ['color-function']);
  expectRules('rgba', 'const b = rgba(0, 0, 0, 0.1);', ['color-function']);
  expectRules('hsl', 'const b = `hsl(10 20% 30%)`;', ['color-function']);
  expectRules('hsla', "const b = 'hsla(10, 20%, 30%, 0.5)';", ['color-function']);
  expectRules('oklch', "const b = 'oklch(0.7 0.1 200)';", ['color-function']);
  expectRules('fontFamily', "const s = { fontFamily: 'Georgia' };", ['font-family-literal']);
  expectRules('radius', 'const s = { borderRadius: 12 };', ['numeric-border-radius']);
  expectRules('radius string', "const s = { borderRadius: '12px' };", ['numeric-border-radius']);
  expectRules('radius corner', 'const s = { borderTopLeftRadius: 4 };', ['numeric-border-radius']);
  expectRules('tw bg hex', '<div className="p-4 bg-[#F3F0E8]" />', ['arbitrary-color']);
  expectRules('tw text rgb', '<p className="text-[rgb(1,2,3)]" />', ['arbitrary-color']);
  expectRules('tw border hsl', '<p className="md:border-[hsl(10_20%_30%)]" />', ['arbitrary-color']);
  expectRules('tw color hint', '<p className="fill-[color:red]" />', ['arbitrary-color']);
  expectRules('tw radius', '<div className="rounded-[12px]" />', ['arbitrary-radius']);
  expectRules('tw corner radius', '<div className="rounded-tl-[3px]" />', ['arbitrary-radius']);
  expectRules('inline style color', "<p style={{ color: 'red' }} />", ['inline-style-color']);
  expectRules('inline style bg', '<p style={{ padding: 4, backgroundColor: "white" }} />', ['inline-style-color']);
  expectRules('inline style hex', "<p style={{ color: '#FFF' }} />", ['inline-style-color', 'hex-color']);
  // Allowed in script files.
  expectRules('ok token radius', 'const s = { borderRadius: radii.card };', []);
  expectRules('ok fontFamily var', 'const s = { fontFamily: family };', []);
  expectRules('ok fontFamily css var', "const s = { fontFamily: 'var(--font-sans)' };", []);
  expectRules('ok anchor and word', "const a = '#main-content'; const b = '#bad-link'; const c = '#section';", []);
  expectRules('ok comments', '// #F3F0E8 rgb(1,2,3)\n/* fontFamily: "x" */\nconst a = 1;', []);
  expectRules('ok url with slashes', "const u = 'https://example.com/#abc123x';", []);
  expectRules('ok tw tokens', '<div className="bg-surface text-ink border-border rounded-card font-display" />', []);
  expectRules('ok tw var', '<div className="bg-[var(--tt-color-bg)] rounded-[var(--tt-radius-card)]" />', []);
  expectRules('ok tw size', '<div className="text-[18px] w-[calc(100%-2rem)] border-[2px]" />', []);
  expectRules('ok inline style var', "<p style={{ color: 'var(--tt-color-text)' }} />", []);
  expectRules('ok non-style color key', "const variant = { color: 'accent' };", []);
  // CSS files.
  const css = (name: string, src: string, rules: Rule[]) => expectRules(name, src, rules, 'fixture.css');
  css('css hex', 'a { color: #26302F; }', ['hex-color']);
  css('css rgb', 'a { box-shadow: 0 1px 2px rgb(0 0 0 / 0.1); }', ['color-function']);
  css('css font-family', 'a { font-family: Georgia, serif; }', ['font-family-literal']);
  css('css radius', 'a { border-radius: 12px; }', ['numeric-border-radius']);
  css('css corner radius', 'a { border-top-left-radius: .5rem; }', ['numeric-border-radius']);
  css('css apply arbitrary', 'a { @apply bg-[#fff]; }', ['arbitrary-color']);
  css(
    'ok css theme mapping',
    '@theme inline {\n  --color-bg: var(--tt-color-bg);\n  --font-display: var(--tt-font-display);\n  --radius-card: var(--tt-radius-card);\n}\nhtml { font-family: var(--tt-font-sans); border-radius: var(--tt-radius-card); }\n:focus-visible { outline: 2px solid var(--tt-color-focus); }',
    [],
  );
  css('ok css comment', '/* #F3F0E8 rgb(1 2 3) font-family: x */ a { color: var(--x); }', []);
  css('ok css id selector', '#main-content { margin: 0; }', []);
  // Text/background pairing rules (task 3.6). Must flag:
  const MUTED: Rule = 'text-muted-on-bg-or-muted';
  const NOW: Rule = 'now-text-off-page-bg';
  expectRules('muted on page bg', '<p className="bg-bg text-text-muted" />', [MUTED]);
  expectRules('muted on muted', '<p className="bg-surface-alt p-4 text-text-muted" />', [MUTED]);
  expectRules('muted on muted variants', "<p className={'lg:bg-surface-alt/90 placeholder:text-text-muted'} />", [MUTED]);
  expectRules('now on surface', '<p className="bg-surface text-now-text" />', [NOW]);
  expectRules('now on muted', '<p className="bg-surface-alt p-4 text-now-text" />', [NOW]);
  expectRules('now on muted variants', "<p className={'md:bg-surface-alt/80 dark:!text-now-text'} />", [NOW]);
  expectRules('now on surface template', '<p className={`text-now-text ${x}\n  bg-surface`} />', [NOW]);
  expectRules('both rules in one literal', '<p className="bg-surface-alt text-text-muted text-now-text" />', [MUTED, NOW]);
  css('css now on muted apply', '.x { @apply bg-surface-alt text-now-text; }', [NOW]);
  css('css muted on bg apply', '.x { @apply bg-bg text-text-muted; }', [MUTED]);
  css('css now on surface decl', '.x { background-color: var(--tt-color-surface); color: var(--color-now-text); }', [NOW]);
  css('css muted on bg decl', '.x { color: var(--tt-color-text-muted); background: var(--tt-color-bg); }', [MUTED]);
  css('css muted on muted decl', '.x { color: var(--tt-color-text-muted); background: var(--tt-color-surface-alt); }', [
    MUTED,
  ]);
  // Must not flag:
  expectRules('ok muted on surface', '<p className="bg-surface text-text-muted placeholder:text-text-muted" />', []);
  expectRules('ok now on page bg', '<p className="bg-bg text-now-text" />', []);
  expectRules('ok now fill with bg label', '<span className="border-now-text bg-now-text text-bg" />', []);
  expectRules('ok ink on muted', '<p className="bg-surface-alt text-ink" />', []);
  expectRules('ok text on page bg', '<p className="bg-bg text-text" />', []);
  expectRules('ok muted border on bg', '<p className="bg-bg border-text-muted text-text" />', []);
  expectRules('ok now mark on muted', '<p className="bg-surface-alt border-now fill-now text-now" />', []);
  expectRules('ok split literals (documented limit)', '<div className="bg-surface-alt"><p className="text-now-text" /></div>', []);
  expectRules('ok inherited bg (documented limit)', '<p className="text-text-muted" />', []);
  expectRules('ok near names', '<p className="bg-surface-alt-x bg-bgx text-now-texts text-text-muted-x" />', []);
  expectRules('ok comment', '// "bg-surface-alt text-now-text bg-bg text-text-muted"\nconst a = 1;', []);
  css('ok css now on bg', '.x { background: var(--tt-color-bg); color: var(--tt-color-now-text); }', []);
  css('ok css muted on surface', '.x { background: var(--tt-color-surface); color: var(--tt-color-text-muted); }', []);
  css('ok css text on muted', '.x { background: var(--tt-color-surface-alt); color: var(--tt-color-text); }', []);
  css(
    'ok css theme names',
    '@theme inline { --color-now-text: var(--tt-color-now-text); --color-text-muted: var(--tt-color-text-muted); --color-surface-alt: var(--tt-color-surface-alt); --color-bg: var(--tt-color-bg); }',
    [],
  );
  const ruleSummary = PAIRING_CHECKS.map((c) => `${c.rule}:${c.textUtility}!${c.forbiddenBgUtilities.join('+')}`).join(' ');
  const wantSummary =
    'text-muted-on-bg-or-muted:text-text-muted!bg-bg+bg-surface-alt now-text-off-page-bg:text-now-text!bg-surface+bg-surface-alt';
  if (ruleSummary !== wantSummary) failures.push(`pairing rules: expected "${wantSummary}" got "${ruleSummary}"`);
  const pos = scanSource('f.ts', 'a\n  const c = "#FFFFFF";')[0];
  if (!pos || pos.line !== 2 || pos.column !== 14) failures.push(`position: got ${JSON.stringify(pos)}`);
  if (
    !isExcluded('src/theme/tokens.ts') ||
    !isExcluded('src/theme/tokens.css') ||
    !isExcluded('src/a/b.test.tsx') ||
    isExcluded('src/components/x.tsx') ||
    isExcluded('app/globals.css')
  ) {
    failures.push('exclusion rules wrong');
  }
  return failures;
}

function main(): number {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    const failures = selftest();
    if (failures.length > 0) {
      console.error('check-tokens selftest FAILED:\n' + failures.map((f) => `  - ${f}`).join('\n'));
      return 1;
    }
    console.log('check-tokens selftest passed.');
    return 0;
  }
  const root = resolve(import.meta.dirname, '..');
  const violations = checkTokens(root);
  if (violations.length > 0) {
    for (const v of violations) console.error(`${v.file}:${v.line}:${v.column} ${v.rule} ${v.text}`);
    console.error(`check-tokens: ${violations.length} violation(s). Use src/theme tokens instead.`);
    for (const c of PAIRING_CHECKS) {
      if (violations.some((v) => v.rule === c.rule)) {
        console.error(
          `${c.rule}: ${c.textUtility} is allowed only on ${c.allowedBgUtilities.join(', ')}; use text-text elsewhere ` +
            '(ember/coral stay available for non-text marks; Req 18.5).',
        );
      }
    }
    return 1;
  }
  console.log('check-tokens: no violations in app/ and src/ (excluding src/theme and tests).');
  return 0;
}

if (import.meta.main) process.exitCode = main();
