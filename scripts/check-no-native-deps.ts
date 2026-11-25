// No native-client dependency check (task 3.2; Req 1.1, 1.6; native client postponed).
// Run: node scripts/check-no-native-deps.ts [--selftest]
//
// Fails when package.json (dependencies, devDependencies, optionalDependencies,
// peerDependencies, including `npm:` aliases) or pnpm-lock.yaml names a package that is
// exactly `expo`, `react-native`, `react-native-web`, `expo-router`, or matches `expo-*`,
// `react-native-*`, `@expo/*`, `@react-native/*`.
// Matching is on extracted package names only (YAML keys, `name@version` tokens, peer
// suffixes, `npm:` aliases), never on free text, so words such as "export" or
// "exponential-backoff" and integrity hashes do not trigger it.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

/** True for a forbidden native-client package name. */
export function isNativePackage(name: string): boolean {
  const n = name.trim().toLowerCase();
  return (
    n === 'expo' ||
    n.startsWith('expo-') || // includes expo-router
    n.startsWith('@expo/') ||
    n === 'react-native' ||
    n.startsWith('react-native-') || // includes react-native-web
    n.startsWith('@react-native/')
  );
}

const NAME = String.raw`(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*`;
const ALIAS = new RegExp(String.raw`npm:(${NAME})(?:@|$)`, 'gi');

function aliasNames(value: string): string[] {
  return [...value.matchAll(ALIAS)].map((m) => m[1] as string);
}

export function namesInPackageJson(text: string): string[] {
  const pkg = JSON.parse(text) as Record<string, unknown>;
  const names: string[] = [];
  for (const field of DEP_FIELDS) {
    const deps = pkg[field];
    if (typeof deps !== 'object' || deps === null) continue;
    for (const [name, spec] of Object.entries(deps as Record<string, unknown>)) {
      names.push(name);
      if (typeof spec === 'string') names.push(...aliasNames(spec));
    }
  }
  return names;
}

// YAML key at line start, optionally quoted, optionally followed by @version or a peer suffix:
//   `  expo@52.0.0:`  `  '@expo/vector-icons@14.0.0':`  `      react-native: 0.79.0`
const LOCK_KEY = new RegExp(String.raw`^\s*(?:-\s+)?['"]?(${NAME})(?:@[^\s:'"]*)?(?:\([^\s]*\))*['"]?\s*:`, 'i');
// Peer-dependency suffixes inside keys: `(react-native@0.79.0)` `(@expo/x@1.0.0)`
const LOCK_PEER = new RegExp(String.raw`\((${NAME})@`, 'gi');
// `name@version` values such as `version: react-native@0.79.0` or `/expo@52.0.0`
const LOCK_AT = new RegExp(String.raw`(?:^|[\s'"/(])(${NAME})@\d`, 'gi');

export function namesInLockfile(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const key = LOCK_KEY.exec(line);
    if (key) names.push(key[1] as string);
    for (const m of line.matchAll(LOCK_PEER)) names.push(m[1] as string);
    for (const m of line.matchAll(LOCK_AT)) names.push(m[1] as string);
    names.push(...aliasNames(line));
  }
  return names;
}

export function checkNoNativeDeps(root: string): string[] {
  const errors: string[] = [];
  const report = (file: string, names: string[]): void => {
    for (const n of [...new Set(names.filter(isNativePackage))].sort()) {
      errors.push(`${file} names native-client package "${n}" (Expo / React Native are postponed; web MVP only).`);
    }
  };
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) errors.push('package.json is missing.');
  else {
    try {
      report('package.json', namesInPackageJson(readFileSync(pkgPath, 'utf8')));
    } catch {
      errors.push('package.json is not valid JSON.');
    }
  }
  const lockPath = join(root, 'pnpm-lock.yaml');
  if (!existsSync(lockPath)) errors.push('pnpm-lock.yaml is missing.');
  else report('pnpm-lock.yaml', namesInLockfile(readFileSync(lockPath, 'utf8')));
  return errors;
}

function selftest(): number {
  const root = mkdtempSync(join(tmpdir(), 'tt-native-'));
  let failures = 0;
  const report = (label: string, ok: boolean, detail: string): void => {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${label}${detail ? `: ${detail}` : ''}`);
  };
  const cleanLock = [
    "lockfileVersion: '9.0'",
    'importers:',
    '  .:',
    '    dependencies:',
    '      next:',
    '        specifier: 16.4.6',
    '        version: 16.4.6(react-dom@19.3.1(react@19.3.1))(react@19.3.1)',
    '      exponential-backoff:',
    '        specifier: 3.1.1',
    '        version: 3.1.1',
    'packages:',
    "  '@next/env@16.4.6':",
    '    resolution: {integrity: sha512-expo/react-native+expo-router==}',
    '  exponential-backoff@3.1.1:',
    '    resolution: {integrity: sha512-abc==}',
    '  export-to-csv@1.0.0:',
    '    resolution: {integrity: sha512-abc==}',
    '',
  ].join('\n');
  const cleanPkg = { dependencies: { next: '16.4.6', 'exponential-backoff': '3.1.1', 'export-to-csv': '1.0.0' }, scripts: { 'export:web': 'expo export' } };
  const make = (name: string, pkg: object | string, lock: string | null): string => {
    const d = join(root, name);
    mkdirSync(d);
    writeFileSync(join(d, 'package.json'), typeof pkg === 'string' ? pkg : JSON.stringify(pkg, null, 2));
    if (lock !== null) writeFileSync(join(d, 'pnpm-lock.yaml'), lock);
    return d;
  };
  const withLockPkg = (line: string): string => `${cleanLock}  ${line}:\n    resolution: {integrity: sha512-abc==}\n`;
  const cases: Array<[string, string, boolean]> = [
    ['clean (expo-like words, scripts and hashes ignored)', make('clean', cleanPkg, cleanLock), true],
    ['dep expo', make('dep-expo', { dependencies: { expo: '52.0.0' } }, cleanLock), false],
    ['devDep expo-router', make('dev-router', { devDependencies: { 'expo-router': '4.0.0' } }, cleanLock), false],
    ['optionalDep @expo/vector-icons', make('opt-expo', { optionalDependencies: { '@expo/vector-icons': '14.0.0' } }, cleanLock), false],
    ['peerDep react-native', make('peer-rn', { peerDependencies: { 'react-native': '0.79.0' } }, cleanLock), false],
    ['dep react-native-web', make('dep-rnw', { dependencies: { 'react-native-web': '0.20.0' } }, cleanLock), false],
    ['dep @react-native/assets', make('dep-rn-scope', { dependencies: { '@react-native/assets': '1.0.0' } }, cleanLock), false],
    ['npm alias to react-native', make('alias', { dependencies: { rn: 'npm:react-native@0.79.0' } }, cleanLock), false],
    ['lock package expo-font', make('lock-font', cleanPkg, withLockPkg('expo-font@13.0.0')), false],
    ['lock package @expo/cli (quoted)', make('lock-cli', cleanPkg, withLockPkg("'@expo/cli@0.22.0'")), false],
    ['lock importer key react-native', make('lock-imp', cleanPkg, cleanLock.replace('      exponential-backoff:', '      react-native:')), false],
    ['lock peer suffix (react-native@)', make('lock-peer', cleanPkg, withLockPkg('foo@1.0.0(react-native@0.79.0)')), false],
    ['lock snapshot dependency line', make('lock-snap', cleanPkg, `${cleanLock}snapshots:\n  foo@1.0.0:\n    dependencies:\n      expo-modules-core: 2.0.0\n`), false],
    ['missing lockfile', make('no-lock', cleanPkg, null), false],
    ['invalid package.json', make('bad-json', '{ not json', cleanLock), false],
  ];
  for (const [label, dir, shouldPass] of cases) {
    const errs = checkNoNativeDeps(dir);
    report(label, (errs.length === 0) === shouldPass, `${errs.length === 0 ? 'accepted' : 'rejected'}${errs[0] ? ` (${errs[0]})` : ''}`);
  }
  const names: Array<[string, boolean]> = [
    ['expo', true], ['expo-router', true], ['@expo/metro-runtime', true], ['react-native', true], ['react-native-web', true],
    ['@react-native/babel-preset', true], ['export', false], ['exponential-backoff', false], ['expose-loader', false],
    ['react-native2', false], ['@expose/x', false], ['react', false], ['@react-navigation/native', false],
  ];
  for (const [n, expected] of names) report(`isNativePackage ${n}`, isNativePackage(n) === expected, String(expected));
  rmSync(root, { recursive: true, force: true });
  return failures === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.argv.includes('--selftest')) {
    process.exit(selftest());
  }
  const errors = checkNoNativeDeps(resolve(import.meta.dirname, '..'));
  if (errors.length > 0) {
    for (const e of errors) console.error(`check-no-native-deps: ${e}`);
    process.exit(1);
  }
  console.log('check-no-native-deps: OK (no Expo or React Native package in package.json or pnpm-lock.yaml)');
}
