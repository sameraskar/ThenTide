// scripts/check-secrets-in-bundle.ts
// Scans the production build output in .next/ (.next/static/** and .next/server/**)
// for secret patterns, service-role keys, worker/keepalive secrets, Turnstile secrets,
// AI provider keys, and service_role JWTs (task 35.3; Req 14.15, 11.7, 12.21, 24.8).
// Run: node scripts/check-secrets-in-bundle.ts [--selftest]

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

export interface SecretFinding {
  pattern: string;
  description: string;
  snippet: string;
}

/** Decodes a base64url or base64 string safely */
function decodeBase64(str: string): string {
  try {
    const padded = str.padEnd(str.length + ((4 - (str.length % 4)) % 4), '=');
    const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(base64, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

/** Detects if a token is a JWT with "role":"service_role" */
export function isServiceRoleJwt(text: string): boolean {
  const jwtRegex = /eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]*/g;
  let match: RegExpExecArray | null;
  while ((match = jwtRegex.exec(text)) !== null) {
    const token = match[0];
    const parts = token.split('.');
    if (parts.length >= 2 && parts[1]) {
      const payload = decodeBase64(parts[1]);
      if (payload.includes('"role":"service_role"') || payload.includes('"role": "service_role"')) {
        return true;
      }
    }
  }
  return false;
}

export const SECRET_PATTERNS: Array<{
  id: string;
  description: string;
  test: (content: string) => boolean;
}> = [
  {
    id: 'service-role-jwt',
    description: 'Supabase JWT with service_role claims',
    test: (content) => isServiceRoleJwt(content),
  },
  {
    id: 'supabase-pat',
    description: 'Supabase Personal Access Token (sbp_...)',
    test: (content) => /sbp_[a-zA-Z0-9]{40}/.test(content),
  },
  {
    id: 'gemini-api-key',
    description: 'Google Gemini / Google Cloud API Key (AIzaSy...)',
    test: (content) => /AIzaSy[A-Za-z0-9_-]{33}/.test(content),
  },
  {
    id: 'turnstile-secret-key',
    description: 'Cloudflare Turnstile secret key (0x4[A-Za-z0-9_-]{20,})',
    test: (content) => /0x4[A-Za-z0-9_-]{20,}/.test(content),
  },
  {
    id: 'worker-secret-assignment',
    description: 'Hardcoded WORKER_SECRET or KEEPALIVE_SECRET assignment',
    test: (content) => /(?:WORKER_SECRET|KEEPALIVE_SECRET)\s*=\s*['"][a-zA-Z0-9_-]{16,}['"]/.test(content),
  },
];

export function findSecretsInText(content: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const p of SECRET_PATTERNS) {
    if (p.test(content)) {
      findings.push({
        pattern: p.id,
        description: p.description,
        snippet: `Triggered ${p.id}`,
      });
    }
  }
  return findings;
}

export function scanDirectory(dir: string, baseDir: string = dir): Record<string, SecretFinding[]> {
  const results: Record<string, SecretFinding[]> = {};
  if (!existsSync(dir)) return results;

  const entries = readdirSync(dir);
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      const nested = scanDirectory(fullPath, baseDir);
      Object.assign(results, nested);
    } else if (stat.isFile()) {
      // Only scan source, bundle, json, and html files
      if (/\.(js|mjs|cjs|json|html|map|css)$/i.test(entry)) {
        try {
          const content = readFileSync(fullPath, 'utf8');
          const findings = findSecretsInText(content);
          if (findings.length > 0) {
            const rel = relative(baseDir, fullPath).replace(/\\/g, '/');
            results[rel] = findings;
          }
        } catch {
          // Ignore unreadable binary or permission issues
        }
      }
    }
  }
  return results;
}

export function runSelftest(): void {
  console.log('check-secrets-in-bundle: running selftests...');

  // 1. Clean content should have 0 findings
  const cleanContent = `
    const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const pubKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    console.log("Ready", publicUrl, pubKey, siteKey);
  `;
  const cleanFindings = findSecretsInText(cleanContent);
  if (cleanFindings.length !== 0) {
    throw new Error(`Selftest failed: clean content triggered findings: ${JSON.stringify(cleanFindings)}`);
  }

  // 2. Synthetic service_role JWT
  // Header: {"alg":"HS256","typ":"JWT"} -> eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9
  // Payload: {"role":"service_role","exp":1999999999} -> eyJyb2xlIjoic2VydmljZV9yb2xlIiwiZXhwIjoxOTk5OTk5OTk5fQ
  // Sig: fake_signature
  const fakeServiceRoleJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIiwiZXhwIjoxOTk5OTk5OTk5fQ.mock_sig_12345';
  const jwtFindings = findSecretsInText(`const token = "${fakeServiceRoleJwt}";`);
  if (!jwtFindings.some((f) => f.pattern === 'service-role-jwt')) {
    throw new Error('Selftest failed: service-role JWT was not detected');
  }

  // 3. Synthetic Gemini API key
  const fakeGeminiKey = 'AIzaSy' + 'A'.repeat(33);
  const geminiFindings = findSecretsInText(`const key = "${fakeGeminiKey}";`);
  if (!geminiFindings.some((f) => f.pattern === 'gemini-api-key')) {
    throw new Error('Selftest failed: Gemini API key pattern was not detected');
  }

  // 4. Synthetic Supabase PAT
  const fakePat = 'sbp_' + 'a'.repeat(40);
  const patFindings = findSecretsInText(`const pat = "${fakePat}";`);
  if (!patFindings.some((f) => f.pattern === 'supabase-pat')) {
    throw new Error('Selftest failed: Supabase PAT was not detected');
  }

  // 5. Synthetic Turnstile secret key
  const fakeTurnstileSecret = '0x4AAAAAAAAAAAAAA_sample_secret_key_123';
  const turnstileFindings = findSecretsInText(`const secret = "${fakeTurnstileSecret}";`);
  if (!turnstileFindings.some((f) => f.pattern === 'turnstile-secret-key')) {
    throw new Error('Selftest failed: Turnstile secret key pattern was not detected');
  }

  // 6. Directory scan selftest
  const tmp = mkdtempSync(join(tmpdir(), 'thentide-bundle-scan-'));
  try {
    writeFileSync(join(tmp, 'clean.js'), 'console.log("hello world");');
    writeFileSync(join(tmp, 'dirty.js'), `export const k = "${fakeGeminiKey}";`);
    const results = scanDirectory(tmp);
    if (!results['dirty.js'] || results['clean.js']) {
      throw new Error(`Selftest failed: directory scan mismatch: ${JSON.stringify(results)}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  console.log('check-secrets-in-bundle: all selftests passed.');
}

// Main execution
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.argv.includes('--selftest')) {
    runSelftest();
    process.exit(0);
  }

  const root = process.cwd();
  const nextDir = join(root, '.next');

  if (!existsSync(nextDir)) {
    console.log('check-secrets-in-bundle: .next/ directory not found (production build has not run yet). Skipping scan.');
    process.exit(0);
  }

  const staticDir = join(nextDir, 'static');
  const serverDir = join(nextDir, 'server');

  console.log('check-secrets-in-bundle: scanning .next/static and .next/server for secret leaks...');
  const staticResults = scanDirectory(staticDir, nextDir);
  const serverResults = scanDirectory(serverDir, nextDir);
  const allResults = { ...staticResults, ...serverResults };

  const fileCount = Object.keys(allResults).length;
  if (fileCount > 0) {
    console.error(`\n[CRITICAL] check-secrets-in-bundle: found potential secret leaks in ${fileCount} build artifact(s):`);
    for (const [file, findings] of Object.entries(allResults)) {
      console.error(`  - ${file}:`);
      for (const f of findings) {
        console.error(`      ${f.description} (${f.pattern})`);
      }
    }
    process.exit(1);
  }

  console.log('check-secrets-in-bundle: OK (no secrets detected in .next/ build bundle).');
  process.exit(0);
}
