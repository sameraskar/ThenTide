// src/domain/worker/workerSecurityStatic.test.ts
// Static security and invariant tests for M8 Due_Worker, keepalive, and cleanup catalogues.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

describe('M8 Security Reconciliation: Static Invariant Verification', () => {
  const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');
  const migration17Path = path.join(migrationsDir, '0017_early_opening_rpcs.sql');
  const migration18Path = path.join(migrationsDir, '0018_due_worker_transitions.sql');
  const migration19Path = path.join(migrationsDir, '0019_cleanup_catalogues.sql');
  const dueWorkerPath = path.resolve(process.cwd(), 'supabase/functions/due-worker/index.ts');
  const keepalivePath = path.resolve(process.cwd(), 'supabase/functions/keepalive/index.ts');

  it('Invariable 1: No migration uses GUC-based bypass (thentide.sandbox_purge or arbitrary set_config)', () => {
    const migrationFiles = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));

    for (const file of migrationFiles) {
      const content = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      expect(content).not.toContain('thentide.sandbox_purge');
      expect(content).not.toMatch(/set_config\s*\(\s*['"](thentide\.|app\.sandbox_purge)/i);
    }
  });

  it('Invariable 2: Sandbox cleanup uses transaction-scoped exception token mechanism', () => {
    const m19 = fs.readFileSync(migration19Path, 'utf-8');
    expect(m19).toContain("private.enable_exception('sandbox_purge', v_sb.id)");
    expect(m19).toContain("private.disable_exception('sandbox_purge', v_sb.id)");
    // Must also guarantee token cleanup in exception handler block
    expect(m19).toMatch(/exception\s+when\s+others\s+then[\s\S]*?private\.disable_exception\('sandbox_purge'/i);
  });

  it('Invariable 3: User reference columns catalogue contains all 12 canonical user reference columns', () => {
    const m19 = fs.readFileSync(migration19Path, 'utf-8');
    const expectedColumns = [
      "('public', 'capsules', 'owner_id')",
      "('public', 'capsule_contract_versions', 'proposed_by')",
      "('public', 'capsule_members', 'user_id')",
      "('public', 'capsule_contributions', 'author_id')",
      "('public', 'contribution_reflections', 'author_id')",
      "('public', 'invitations', 'inviter_id')",
      "('public', 'invitations', 'invitee_id')",
      "('public', 'contract_acceptances', 'user_id')",
      "('public', 'capsule_roster_snapshots', 'user_id')",
      "('public', 'early_open_requests', 'requested_by')",
      "('public', 'early_open_votes', 'voter_id')",
      "('public', 'notifications', 'recipient_id')",
    ];

    for (const col of expectedColumns) {
      expect(m19).toContain(col);
    }
  });

  it('Invariable 4: Anonymous user candidate query strictly enforces is_anonymous = true', () => {
    const m19 = fs.readFileSync(migration19Path, 'utf-8');
    expect(m19).toContain('where u.is_anonymous is true');
    // Does not allow loose non-anonymous operator bypass
    expect(m19).not.toContain("or p.kind = 'demo_operator'");
  });

  it('Invariable 5: Orphan media cleanup does NOT target demo-media bucket', () => {
    const m19 = fs.readFileSync(migration19Path, 'utf-8');
    // Must strictly match capsule-media and never delete demo-media templates
    expect(m19).toContain("o.bucket_id = 'capsule-media'");
    expect(m19).not.toMatch(/o\.bucket_id\s+in\s*\([^)]*demo-media/);
  });

  it('Invariable 6: Anonymous user deletion queues and audit logging RPC exists', () => {
    const m19 = fs.readFileSync(migration19Path, 'utf-8');
    expect(m19).toContain('function private.record_anonymous_user_deleted(p_user_id uuid)');
    expect(m19).toContain("app.audit(\n      'user.anonymous_deleted'");

    const dueWorker = fs.readFileSync(dueWorkerPath, 'utf-8');
    // 0030: the Edge Function calls the public service-role wrapper (PostgREST resolves public only); the wrapper calls the private function.
    expect(dueWorker).toContain("supabase.rpc('worker_record_anonymous_user_deleted'");
    // Does not attempt direct REST delete on private schema table
    expect(dueWorker).not.toContain("supabase.from('sandbox_cleanup_queue')");
  });

  it('Invariable 7: Edge functions reject non-POST methods and validate secret timing-safely', () => {
    const dueWorker = fs.readFileSync(dueWorkerPath, 'utf-8');
    const keepalive = fs.readFileSync(keepalivePath, 'utf-8');

    expect(dueWorker).toContain("if (req.method !== 'POST')");
    expect(keepalive).toContain("if (req.method !== 'POST')");

    expect(dueWorker).toContain('await timingSafeEqual(providedSecret, expectedSecret)');
    expect(keepalive).toContain('await timingSafeEqual(providedSecret, expectedSecret)');
  });

  it('Invariable 8: Public feed contribution count in 0017 excludes private group contributions', () => {
    const m17 = fs.readFileSync(migration17Path, 'utf-8');
    // The count now goes through app.contribution_in_public_output (0005), which carries the group consent, content check and moderation rules.
    expect(m17).toContain('and app.contribution_in_public_output(cc)');
    const m05 = fs.readFileSync(path.join(migrationsDir, '0005_read_helpers_rls.sql'), 'utf-8');
    expect(m05).toContain("and (cap.kind <> 'group'::app.capsule_kind or c.publish_publicly)");
    expect(m05).toContain("and c.content_check_status = 'passed'::app.content_check");
    expect(m05).toContain("and c.moderation_state = 'visible'::app.moderation_state");
  });
});
