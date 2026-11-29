// Consistency between the App Router file tree and the route access table (design "App Router route map";
// Req 1.13, 2.20): every page under app/(public) and app/(auth) is public, every page under app/(app) needs a
// session (admin under /admin, owner-only under /demo/session/[id], protected otherwise), and the set of
// route patterns is exactly the approved list.
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { routeAccess } from './routeAccess';

const APP_DIR = fileURLToPath(new URL('../../../app/', import.meta.url));

const EXAMPLE_PARAMS: Record<string, string> = {
  id: '2f1c6b1e-6d4a-4b8e-9a51-0c1d2e3f4a5b',
  capsuleId: '7a0b5c3d-1e2f-4a6b-8c9d-0e1f2a3b4c5d',
  slug: 'cup-final-2026',
  handle: 'nour',
  year: '2025',
};

interface RoutePage {
  group: string;
  pattern: string;
  example: string;
}

function findPages(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...findPages(full));
    else if (name === 'page.tsx') out.push(full);
  }
  return out;
}

function toRoute(file: string): RoutePage {
  const segments = relative(APP_DIR, file).split(sep).slice(0, -1);
  const group = segments[0]?.match(/^\((.+)\)$/)?.[1] ?? '';
  const urlSegments = segments.filter((s) => !/^\(.+\)$/.test(s));
  const pattern = `/${urlSegments.join('/')}`;
  const example = `/${urlSegments
    .map((s) => {
      const param = s.match(/^\[(.+)\]$/)?.[1];
      if (!param) return s;
      const value = EXAMPLE_PARAMS[param];
      if (!value) throw new Error(`No example value for route parameter [${param}] in ${file}`);
      return value;
    })
    .join('/')}`;
  return { group, pattern, example };
}

const PAGES = findPages(APP_DIR).map(toRoute);

describe('route stubs and routeAccess', () => {
  it('puts every page inside a route group', () => {
    expect(PAGES.filter((p) => !['public', 'auth', 'app'].includes(p.group))).toEqual([]);
  });

  it('classifies every (public) and (auth) page as public', () => {
    for (const page of PAGES.filter((p) => p.group === 'public' || p.group === 'auth')) {
      expect([page.example, routeAccess(page.example)]).toEqual([page.example, 'public']);
    }
  });

  it('classifies every (app) page as protected, admin or owner-only', () => {
    for (const page of PAGES.filter((p) => p.group === 'app')) {
      const expected = page.pattern.startsWith('/admin')
        ? 'admin'
        : page.pattern.startsWith('/demo/session/')
          ? 'owner-only'
          : 'protected';
      expect([page.example, routeAccess(page.example)]).toEqual([page.example, expected]);
    }
  });

  it('provides exactly the approved routes', () => {
    expect(PAGES.map((p) => p.pattern).sort()).toEqual(
      [
        '/',
        '/sign-in',
        '/sign-up',
        '/verify-email',
        '/explore',
        '/privacy',
        '/terms',
        '/explore/capsules/[id]',
        '/events/[slug]',
        '/profiles/[handle]',
        '/annual-record/[year]',
        '/demo',
        '/demo/showcase',
        '/demo/showcase/capsules/[id]',
        '/demo/showcase/events/[slug]',
        '/home',
        '/timeline',
        '/groups',
        '/groups/[id]',
        '/groups/[id]/members',
        '/groups/[id]/contract',
        '/groups/[id]/contents',
        '/groups/[id]/early-open',
        '/groups/[id]/opening',
        '/create',
        '/create/personal',
        '/create/group',
        '/capsules/[id]',
        '/capsules/[id]/contents',
        '/capsules/[id]/opening',
        '/invitations/[id]',
        '/notifications',
        '/settings',
        '/settings/profile',
        '/settings/appearance',
        '/settings/privacy',
        '/admin/reports',
        '/admin/reports/[id]',
        '/demo/session/[id]',
        '/demo/session/[id]/capsules/[capsuleId]',
        '/demo/session/[id]/events/[slug]',
      ].sort(),
    );
  });
});
