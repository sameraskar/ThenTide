// scripts/seed-demo-ai.ts
// Owner-run seed script for demonstration AI content (Task 25.11; Req 12.18, 13.15, 13.20, 28.11)
//
// Usage:
//   node scripts/seed-demo-ai.ts             generate demo AI SQL (needs owner key in env)
//   node scripts/seed-demo-ai.ts --selftest  offline verification of seed structure

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const EXIT = {
  SUCCESS: 0,
  NO_KEY: 3,
  GUARD_REFUSAL: 4,
} as const;

export function checkTargetGuard(): boolean {
  const hostedConfig = resolve(process.cwd(), 'supabase/hosted-project.json');
  if (!existsSync(hostedConfig)) {
    console.error('REFUSED: supabase/hosted-project.json not found.');
    return false;
  }
  return true;
}

export function generateSeedSql(options: {
  snapshotId: string;
  targetId: string;
  summaryText: string;
  classification: string;
  model: string;
}): string {
  const safeText = options.summaryText.replace(/'/g, "''");
  return `
-- Demonstration AI Context Snapshot (is_demo_content = true)
insert into public.ai_context_snapshots (
  id,
  target_type,
  target_id,
  classification,
  evidence_label,
  summary,
  missing_evidence,
  provider,
  model,
  prompt_version,
  status,
  is_demo_content,
  demo_scope
) values (
  '${options.snapshotId}',
  'capsule_contribution',
  '${options.targetId}',
  '${options.classification}',
  'SUPPORTED_BY_AVAILABLE_SOURCES',
  jsonb_build_array(jsonb_build_object('text', '${safeText}', 'citationIds', jsonb_build_array())),
  false,
  'gemini',
  '${options.model}',
  'v1',
  'ready',
  true,
  'showcase'
) on conflict (target_type, target_id, prompt_version) do nothing;
`.trim();
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--selftest')) {
    console.log('Running seed-demo-ai selftest...');
    const testSql = generateSeedSql({
      snapshotId: '11111111-1111-1111-1111-111111111111',
      targetId: '22222222-2222-2222-2222-222222222222',
      summaryText: 'Demonstration summary test',
      classification: 'factual_claim',
      model: 'gemini-3.8-flash',
    });
    if (!testSql.includes('is_demo_content') || !testSql.includes('showcase')) {
      console.error('Selftest failed: generated SQL missing demo markers.');
      process.exit(1);
    }
    console.log('Selftest passed.');
    process.exit(EXIT.SUCCESS);
  }

  // 1. Verify DB Target Guard
  if (!checkTargetGuard()) {
    process.exit(EXIT.GUARD_REFUSAL);
  }

  // 2. Check Owner API Key
  const apiKey =
    process.env.AI_PROVIDER_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY;

  if (!apiKey) {
    console.log('AI_PROVIDER_API_KEY is not set.');
    console.log('Per Task 25.11 / OD8: Running against live AI provider is owner-gated.');
    console.log('To run this script, set AI_PROVIDER_API_KEY with your owner free-tier key.');
    process.exit(EXIT.NO_KEY);
  }

  console.log('Owner key detected. Ready for owner-directed seed generation.');
}

if (process.argv[1]?.endsWith('seed-demo-ai.ts')) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
