// src/domain/security/finalRemediation.static.test.ts
// Static regression checks for the final remediation findings A, D, E, F, G (2026-11-23). Reads files only (no database). SQL comments are stripped before matching.
// Requirements: 13.18, 13.20, 14.4 to 14.7, 15.5, 19.7, 19.15, 26.9, 27.21, 23.50.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8');
const stripSqlComments = (sql: string) => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const migration = (prefix: string) => {
  const dir = path.join(root, 'supabase/migrations');
  const file = fs.readdirSync(dir).find((f) => f.startsWith(prefix) && f.endsWith('.sql'));
  if (!file) throw new Error(`migration ${prefix} not found`);
  return stripSqlComments(fs.readFileSync(path.join(dir, file), 'utf-8'));
};

/** Text of one function definition (from its create statement to the closing dollar quote). */
function functionText(sql: string, qualifiedName: string): string {
  const re = new RegExp(`create\\s+or\\s+replace\\s+function\\s+${qualifiedName.replace(/\./g, '\\.')}\\s*\\([\\s\\S]*?\\n(?:end\\s*;?\\s*)?\\$\\$;`, 'i');
  const m = re.exec(sql);
  if (!m) throw new Error(`function ${qualifiedName} not found`);
  return m[0];
}

describe('A: pgTAP plan counts of the edited files equal their assertion counts', () => {
  const assertion = /^select\s+(?:has_|hasnt_|row_security_active|table_privs_are|throws_|lives_|is\(|ok\()/gim;
  it.each(['supabase/tests/database/0024_moderation_reports.test.sql', 'supabase/tests/database/0033_final_static.test.sql'])('%s', (rel) => {
    const sql = read(rel);
    const planned = Number(/select\s+plan\((\d+)\)/i.exec(sql)?.[1]);
    expect((sql.match(assertion) ?? []).length).toBe(planned);
  });
});

describe('D: admin_moderate applies the state change to reflections only through moderation_state', () => {
  const body = functionText(migration('0027'), 'public.admin_moderate');
  it('has a reflection branch that updates contribution_reflections.moderation_state and nothing else', () => {
    expect(body).toMatch(/elsif\s+r\.target_type\s*=\s*'reflection'\s+then/i);
    const updates = body.match(/update\s+public\.contribution_reflections\s+set\s+([^;]*);/gi) ?? [];
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatch(/set\s+moderation_state\s*=\s*v_new_state\s+where\s+id\s*=\s*r\.target_id;/i);
  });
  it('keeps Admin authorization and the audit row, and reads no payload', () => {
    expect(body).toMatch(/if\s+not\s+app\.is_admin\(\)/i);
    expect(body).toMatch(/app\.audit\(\s*'admin_moderate'/i);
    expect(body).not.toMatch(/contribution_payloads|media_assets/i);
  });
});

describe('E: the public feed list and detail share one eligibility helper', () => {
  const m17 = migration('0017');
  it('defines app.capsule_in_public_output once, internal, with every Public_Output rule', () => {
    expect((m17.match(/create\s+or\s+replace\s+function\s+app\.capsule_in_public_output\s*\(/gi) ?? []).length).toBe(1);
    const helper = functionText(m17, 'app.capsule_in_public_output');
    expect(helper).toMatch(/c\.visibility\s*=\s*'PUBLIC_ON_OPENING'/i);
    expect(helper).toMatch(/c\.public_release_checked_at\s+is\s+not\s+null/i);
    expect(helper).toMatch(/c\.demo_scope\s+in\s*\(\s*'none'::app\.demo_scope,\s*'showcase'::app\.demo_scope\s*\)/i);
    expect(helper).toMatch(/\(app\.capsule_state\(c\)\)\.status\s*=\s*'OPENED'/i);
    expect(helper).toMatch(/app\.contribution_in_public_output\(cc\)/i);
    expect(m17).toMatch(/revoke\s+all\s+on\s+function\s+app\.capsule_in_public_output\(public\.capsules\)\s+from\s+public,\s*anon,\s*authenticated/i);
  });
  it('list_recent_public_capsules and get_public_capsule both call the helper and neither reads the stored status', () => {
    const list = functionText(m17, 'public.list_recent_public_capsules');
    const detail = functionText(m17, 'public.get_public_capsule');
    expect(list).toMatch(/app\.capsule_in_public_output\(c\)/i);
    expect(detail).toMatch(/app\.capsule_in_public_output\(v_cap\)/i);
    expect(list).not.toMatch(/c\.status\s*=\s*'OPENED'/i);
    expect(list).toMatch(/order\s+by\s+c\.opens_at\s+desc,\s*c\.id\s+desc/i); // keyset ordering preserved
    expect(list).toMatch(/c\.opens_at\s*=\s*v_cursor_time\s+and\s+c\.id\s*<\s*v_cursor_id/i);
  });
});

describe('F: no follower count anywhere (Requirement 26.9, 15.10)', () => {
  const files = [
    'src/features/events/eventApi.ts',
    'src/features/events/EventRoomView.tsx',
    'src/features/explore/exploreApi.ts',
    'src/features/explore/ExploreEventsSection.tsx',
  ];
  it.each(files)('%s has no follow_count and no event_follows count query', (rel) => {
    const src = read(rel);
    expect(src).not.toMatch(/follow_count/);
    expect(src).not.toMatch(/follower/i);
    expect(src).not.toMatch(/count:\s*'exact'/);
  });
  it('list_explore_events returns no follower count', () => {
    expect(migration('0023')).not.toMatch(/follow_count|count\(\*\)\s+from\s+public\.event_follows/i);
  });
  it('the own follow state is still read', () => {
    expect(read('src/features/events/eventApi.ts')).toMatch(/from\('event_follows'\)[\s\S]*eq\('user_id', user\.id\)/);
  });
});

describe('G: get_presentation returns the stored known_then, labelled as generated and apart from the original', () => {
  const m26 = migration('0026');
  const body = functionText(m26, 'public.get_presentation');
  it('falls back to then_now_presentations.known_then when no ready snapshot exists', () => {
    expect(body).toMatch(/app\.normalize_presentation_section\(v_presentation\.known_then\)/i);
    expect(body).toMatch(/coalesce\(v_known_then\s*->>\s*'status',\s*''\)\s*<>\s*'ready'/i);
    expect(body).toMatch(/'source',\s*'presentation'/i);
  });
  it('keeps the original payload under then and the generated sections separate', () => {
    expect(body).toMatch(/'then',\s*jsonb_build_object\(/i);
    expect(body).toMatch(/'known_then',\s*v_known_then/i);
    expect(body).toMatch(/'text_content',\s*v_payload\.body_text/i);
  });
  it('the section normaliser is internal and pure', () => {
    expect(m26).toMatch(/revoke\s+all\s+on\s+function\s+app\.normalize_presentation_section\(jsonb\)\s+from\s+public,\s*anon,\s*authenticated/i);
    expect(functionText(m26, 'app.normalize_presentation_section')).not.toMatch(/\bpublic\.|\bprivate\./i);
  });
  it('the client renders known_then under the AI-generated label', () => {
    const ui = read('src/features/thenNow/ThenVsNowPresentation.tsx');
    const section = ui.slice(ui.indexOf('2. What was known then') - 400, ui.indexOf('3. What happened later'));
    expect(section).toMatch(/AI-generated/);
    expect(section).toMatch(/known_then\.summary/);
  });
});

describe('H: get_capsule_overview shows a public viewer no roster (Requirement 27.21, 14.4 to 14.7; RLS matrix capsule_members is audience-only)', () => {
  const body = functionText(migration('0015'), 'public.get_capsule_overview');
  it('builds the roster, invitations and pending contract only for Members', () => {
    expect(body).toMatch(/if\s+v_cap\.kind\s*=\s*'group'\s+and\s+v_is_member\s+then[\s\S]*?v_members/i);
    expect(body).toMatch(/'member_count',\s*case\s+when\s+v_is_member\s+then\s+v_member_count\s+else\s+null\s+end/i);
  });
  it('loads the in-force contract for Members and Invitees only and keeps the grants', () => {
    expect(body).toMatch(/in_force_version\s+is\s+not\s+null\s+and\s+\(v_is_member\s+or\s+v_is_invitee\)\s+then/i);
    const sql = migration('0015');
    expect(sql).toMatch(/revoke all on function public\.get_capsule_overview\(uuid\) from public, anon, authenticated;\s*grant execute on function public\.get_capsule_overview\(uuid\) to authenticated;/i);
  });
  it('the invitee view carries only the count, never the roster', () => {
    const invitee = body.slice(body.indexOf('if v_is_invitee then'), body.indexOf('select count(*) into v_contrib_count'));
    expect(invitee).toMatch(/'member_count'/);
    expect(invitee).not.toMatch(/'members'|v_members/);
  });
});

describe('Seeded perspectives use the canonical shape { sourceRef, text, citationIds } (design.md; client reads sourceRef)', () => {
  it.each(['supabase/seed/showcase.sql', 'supabase/seed/template.sql'])('%s', (rel) => {
    const sql = stripSqlComments(read(rel));
    expect(sql).not.toMatch(/'stance'/);
    expect((sql.match(/'sourceRef',\s*jsonb_build_object\('type',\s*'contribution',\s*'id',\s*v_contrib\w+\)/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
