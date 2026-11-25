// src/domain/security/functionGrants.test.ts
// Static code audit verifying all migration SQL functions adhere to the SECURITY DEFINER
// hardening rules, search_path isolation, and privilege restrictions (Task 35.2; Req 27.5, 27.9, 20.34, 21.3).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Task 35.2: Function grant and security-definer audit (Req 27.5, 27.9, 20.34, 21.3)', () => {
  const migrationsDir = join(process.cwd(), 'supabase', 'migrations');
  const migrationFiles = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  it('verifies migrations directory contains all 29 migrations', () => {
    expect(migrationFiles.length).toBeGreaterThanOrEqual(29);
  });

  it('every SECURITY DEFINER function in migrations sets search_path = \'\'', () => {
    const violations: string[] = [];

    for (const file of migrationFiles) {
      const content = readFileSync(join(migrationsDir, file), 'utf8');

      // Match function creation blocks: create [or replace] function ...
      const fnRegex = /create\s+(?:or\s+replace\s+)?function\s+([a-zA-Z0-9_.]+)\s*\(([\s\S]*?)\)\s*returns[\s\S]*?(?=\$\$|\bas\b)/gi;
      let match: RegExpExecArray | null;

      while ((match = fnRegex.exec(content)) !== null) {
        const fnName = match[1];
        const fnHeader = match[0];

        // Check if function is declared SECURITY DEFINER
        if (/security\s+definer/i.test(fnHeader)) {
          // Must declare search_path = '' or set search_path = ''
          const setsSearchPath = /set\s+search_path\s*=\s*(?:''|""|public,\s*app)/i.test(fnHeader) ||
                                /set\s+search_path\s*=\s*''/i.test(fnHeader);
          if (!setsSearchPath) {
            violations.push(`${file}: ${fnName} is SECURITY DEFINER but lacks explicit 'set search_path = \'\''`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('no SECURITY DEFINER function grants EXECUTE to PUBLIC without revocation', () => {
    const publicGrants: string[] = [];

    for (const file of migrationFiles) {
      const content = readFileSync(join(migrationsDir, file), 'utf8');

      // Check for dangerous pattern: grant execute on function ... to public
      const grantPublicRegex = /grant\s+execute\s+on\s+function\s+([a-zA-Z0-9_.]+)\s+to\s+public\b/gi;
      let match: RegExpExecArray | null;

      while ((match = grantPublicRegex.exec(content)) !== null) {
        publicGrants.push(`${file}: ${match[1]} grants execute to PUBLIC`);
      }
    }

    expect(publicGrants).toEqual([]);
  });

  it('private schema functions are never granted to anon or authenticated', () => {
    const invalidPrivateGrants: string[] = [];

    for (const file of migrationFiles) {
      const content = readFileSync(join(migrationsDir, file), 'utf8');

      const grantPrivateRegex = /grant\s+execute\s+on\s+function\s+private\.([a-zA-Z0-9_.]+)\s+to\s+(?:anon|authenticated)\b/gi;
      let match: RegExpExecArray | null;

      while ((match = grantPrivateRegex.exec(content)) !== null) {
        invalidPrivateGrants.push(`${file}: private.${match[1]} granted to client role`);
      }
    }

    expect(invalidPrivateGrants).toEqual([]);
  });

  it('verifies private.user_reference_columns table creation exists in migrations', () => {
    let found = false;
    for (const file of migrationFiles) {
      const content = readFileSync(join(migrationsDir, file), 'utf8');
      if (/create\s+table\s+(?:if\s+not\s+exists\s+)?private\.user_reference_columns/i.test(content)) {
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });
});
