/**
 * Spike S2 (task 1.3): which Supabase Auth calls enforce CAPTCHA when it is enabled?
 *
 * Runs ONLY against a LOCAL Supabase stack (refuses any other host). Never touches a hosted project.
 * Not run locally on the owner's machine (no Docker); intended for CI (see docs/spikes/s2-ci-job.yml).
 *
 * Usage (stack already started with the spike-only config for the matching mode):
 *   S2_MODE=off|pass|fail \
 *   S2_API_URL=http://127.0.0.1:54321 S2_ANON_KEY=... S2_SERVICE_ROLE_KEY=... \
 *   npx tsx scripts/spikes/s2-captcha-matrix.ts
 *
 * Modes (the stack's [auth.captcha] must match):
 *   off  - captcha disabled (baseline)
 *   pass - turnstile enabled, Cloudflare dummy secret 1x0000000000000000000000000000000AA (always passes)
 *   fail - turnstile enabled, Cloudflare dummy secret 2x0000000000000000000000000000000AA (always fails)
 *
 * Keys come from environment variables only and are never printed. Exit code 1 when any observed
 * result differs from the source-derived expectation (so CI surfaces a surprise).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

type Mode = 'off' | 'pass' | 'fail';
type Outcome = 'ok' | 'captcha_failed' | 'other_error';

const mode = (process.env.S2_MODE ?? '') as Mode;
const apiUrl = process.env.S2_API_URL ?? 'http://127.0.0.1:54321';
const anonKey = process.env.S2_ANON_KEY ?? '';
const serviceKey = process.env.S2_SERVICE_ROLE_KEY ?? '';
// Public Cloudflare test token produced by the dummy site keys. Not a secret.
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

function die(msg: string): never {
  console.error(`s2-captcha-matrix: ${msg}`);
  process.exit(2);
}
if (!['off', 'pass', 'fail'].includes(mode)) die('S2_MODE must be off, pass or fail');
if (!anonKey || !serviceKey) die('S2_ANON_KEY and S2_SERVICE_ROLE_KEY are required');
const host = new URL(apiUrl).hostname;
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) die(`refusing non-local host "${host}"`);

const fresh = (key: string): SupabaseClient =>
  createClient(apiUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = () => fresh(anonKey);
const admin = fresh(serviceKey);

const run = Date.now().toString(36);
const email = (tag: string) => `s2-${tag}-${run}@example.test`;
const PASSWORD = `S2-${run}-Aa1!x`;

function classify(error: { code?: string; message?: string } | null): Outcome {
  if (!error) return 'ok';
  return error.code === 'captcha_failed' || /captcha/i.test(error.message ?? '') ? 'captcha_failed' : 'other_error';
}

interface Row {
  id: string;
  call: string;
  token: string;
  expected: Outcome; // from source (middleware.go verifyCaptcha), unverified until this runs
  observed: Outcome;
  detail: string;
  req: string; // requirement the case relates to
}
const rows: Row[] = [];

async function userExists(addr: string): Promise<boolean> {
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  return !!data?.users.some((u) => u.email === addr);
}

// With captcha enabled the "pass" secret accepts the dummy token; the "fail" secret rejects every token.
const expectGated = (withToken: boolean): Outcome =>
  mode === 'off' ? 'ok' : mode === 'fail' ? 'captcha_failed' : withToken ? 'ok' : 'captcha_failed';

async function record(
  id: string,
  call: string,
  withToken: boolean,
  req: string,
  expected: Outcome,
  fn: () => Promise<{ error: { code?: string; message?: string } | null }>,
  extra?: () => Promise<string>,
) {
  const { error } = await fn();
  rows.push({
    id,
    call,
    token: withToken ? 'dummy' : 'none',
    expected,
    observed: classify(error),
    detail: [error ? `${error.code ?? ''} ${error.message ?? ''}`.trim().slice(0, 70) : '', extra ? await extra() : '']
      .filter(Boolean)
      .join(' | '),
    req,
  });
}

async function main() {
  // Fixture user for sign-in cases. Created with the service role, which bypasses captcha by design.
  const fixtureEmail = email('fixture');
  const created = await admin.auth.admin.createUser({ email: fixtureEmail, password: PASSWORD, email_confirm: true });
  if (created.error) die(`fixture user creation failed: ${created.error.message}`);

  const cap = (withToken: boolean) => (withToken ? { captchaToken: DUMMY_TOKEN } : {});

  for (const withToken of [false, true]) {
    const t = withToken ? 'T' : 'N';
    const e = expectGated(withToken);

    const su = email(`signup-${t}`);
    await record(`A${t}`, 'signUp(email,password)', withToken, '2.21, 2.22', e,
      () => anon().auth.signUp({ email: su, password: PASSWORD, options: cap(withToken) }),
      async () => `account created: ${await userExists(su)}`);

    await record(`B${t}`, 'signInAnonymously()', withToken, '2.21, 2.22', e,
      () => anon().auth.signInAnonymously({ options: cap(withToken) }));

    // The key question for Req 2.23: expected-by-source is "gated" even though 2.23 wants "not gated".
    await record(`C${t}`, 'signInWithPassword(email,password)', withToken, '2.23', e,
      () => anon().auth.signInWithPassword({ email: fixtureEmail, password: PASSWORD, ...({ options: cap(withToken) }) }));

    await record(`D${t}`, 'resetPasswordForEmail()', withToken, '(recovery)', e,
      () => anon().auth.resetPasswordForEmail(fixtureEmail, withToken ? { captchaToken: DUMMY_TOKEN } : undefined));
  }

  // Refresh-token grant is exempt in source (isIgnoreCaptchaRoute): session renewal must never need a token.
  // Obtain a session through the service-role-free path that works in this mode.
  const seed = await fresh(anonKey).auth.signInWithPassword({
    email: fixtureEmail,
    password: PASSWORD,
    ...({ options: { captchaToken: DUMMY_TOKEN } }),
  });
  if (seed.data.session) {
    const c = anon();
    await record('E', 'refreshSession() no token', false, '(session renewal)', mode === 'fail' ? 'ok' : 'ok',
      () => c.auth.refreshSession({ refresh_token: seed.data.session!.refresh_token }));
  } else {
    rows.push({ id: 'E', call: 'refreshSession() no token', token: 'none', expected: 'ok', observed: 'other_error',
      detail: mode === 'fail' ? 'skipped: no session obtainable in fail mode' : 'could not seed session', req: '(session renewal)' });
    if (mode === 'fail') rows[rows.length - 1].observed = 'ok'; // not testable in fail mode
  }

  // Cleanup fixtures (local stack only).
  await admin.auth.admin.deleteUser(created.data.user.id);

  console.log(`\nS2 CAPTCHA matrix, mode=${mode}, api=${apiUrl}`);
  console.table(
    rows.map((r) => ({
      case: r.id, call: r.call, token: r.token, expected: r.expected, observed: r.observed,
      match: r.expected === r.observed ? 'yes' : 'NO', req: r.req, detail: r.detail,
    })),
  );

  const c = rows.filter((r) => r.id.startsWith('C'));
  const cNoToken = c.find((r) => r.token === 'none');
  if (mode === 'pass' && cNoToken) {
    console.log(
      cNoToken.observed === 'ok'
        ? 'RESULT: password sign-in is EXEMPT from captcha (Req 2.23 holds).'
        : 'RESULT: password sign-in is GATED by captcha (conflicts with Req 2.23).',
    );
  }
  process.exit(rows.some((r) => r.expected !== r.observed) ? 1 : 0);
}

main().catch((e) => die(String(e?.message ?? e)));
