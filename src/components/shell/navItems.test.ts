import { describe, expect, it } from 'vitest';

import {
  DEMO_NAV_ITEM,
  isActivePath,
  MOBILE_SECONDARY_NAV,
  PRIMARY_NAV,
  SECONDARY_NAV,
  SIDEBAR_PRIMARY_NAV,
} from './navItems';

describe('PRIMARY_NAV (Req 18.12, 18.13)', () => {
  it('has exactly Home, Timeline, Explore, Groups, Create in that order', () => {
    expect(PRIMARY_NAV.map((i) => i.label)).toEqual(['Home', 'Timeline', 'Explore', 'Groups', 'Create']);
    expect(PRIMARY_NAV.map((i) => i.href)).toEqual(['/home', '/timeline', '/explore', '/groups', '/create']);
  });

  it('gives every item an icon', () => {
    for (const item of PRIMARY_NAV) expect(item.icon).toBeTruthy();
  });
});

describe('Try the Demo navigation placement', () => {
  it('places Try the Demo directly below Home in SIDEBAR_PRIMARY_NAV with play-circle icon and featured emphasis', () => {
    expect(DEMO_NAV_ITEM).toEqual({
      href: '/demo',
      label: 'Try the Demo',
      icon: 'play-circle',
      variant: 'featured',
    });
    expect(SIDEBAR_PRIMARY_NAV.map((i) => i.label)).toEqual([
      'Home',
      'Try the Demo',
      'Timeline',
      'Explore',
      'Groups',
      'Create',
    ]);
    expect(SIDEBAR_PRIMARY_NAV.map((i) => i.href)).toEqual([
      '/home',
      '/demo',
      '/timeline',
      '/explore',
      '/groups',
      '/create',
    ]);
  });

  it('removes Demo from SECONDARY_NAV and surfaces Try the Demo first in MOBILE_SECONDARY_NAV', () => {
    expect(SECONDARY_NAV.map((i) => i.label)).toEqual(['Notifications', 'Settings']);
    expect(SECONDARY_NAV.map((i) => i.href)).toEqual(['/notifications', '/settings']);
    expect(MOBILE_SECONDARY_NAV.map((i) => i.label)).toEqual(['Try the Demo', 'Notifications', 'Settings']);
  });
});

describe('isActivePath', () => {
  it('matches the route itself and routes below it', () => {
    expect(isActivePath('/create', '/create')).toBe(true);
    expect(isActivePath('/create/personal', '/create')).toBe(true);
    expect(isActivePath('/groups/', '/groups')).toBe(true);
    expect(isActivePath('/demo', '/demo')).toBe(true);
    expect(isActivePath('/demo/showcase', '/demo')).toBe(true);
  });

  it('does not match siblings with a shared prefix, the root or a missing pathname', () => {
    expect(isActivePath('/homework', '/home')).toBe(false);
    expect(isActivePath('/', '/home')).toBe(false);
    expect(isActivePath(null, '/home')).toBe(false);
  });
});
