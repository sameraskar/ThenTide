import { describe, expect, it } from 'vitest';

import { isActivePath, PRIMARY_NAV } from './navItems';

describe('PRIMARY_NAV (Req 18.12, 18.13)', () => {
  it('has exactly Home, Timeline, Explore, Groups, Create in that order', () => {
    expect(PRIMARY_NAV.map((i) => i.label)).toEqual(['Home', 'Timeline', 'Explore', 'Groups', 'Create']);
    expect(PRIMARY_NAV.map((i) => i.href)).toEqual(['/home', '/timeline', '/explore', '/groups', '/create']);
  });

  it('gives every item an icon', () => {
    for (const item of PRIMARY_NAV) expect(item.icon).toBeTruthy();
  });
});

describe('isActivePath', () => {
  it('matches the route itself and routes below it', () => {
    expect(isActivePath('/create', '/create')).toBe(true);
    expect(isActivePath('/create/personal', '/create')).toBe(true);
    expect(isActivePath('/groups/', '/groups')).toBe(true);
  });

  it('does not match siblings with a shared prefix, the root or a missing pathname', () => {
    expect(isActivePath('/homework', '/home')).toBe(false);
    expect(isActivePath('/', '/home')).toBe(false);
    expect(isActivePath(null, '/home')).toBe(false);
  });
});
