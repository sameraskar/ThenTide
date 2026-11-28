// Primary navigation (Req 18.12, 18.13): defined once, rendered by BottomNav (below 1024 px) and Sidebar
// (1024 px and up). Order is part of the requirement: Home, Timeline, Explore, Groups, Create.
// Pure data plus a pure matcher; no React or Next.js runtime imports.
import type { Route } from 'next';

import type { IconName } from '@/components/ui/Icon';

export interface NavItem {
  readonly href: Route;
  readonly label: string;
  readonly icon: IconName;
  readonly variant?: 'featured';
}

export const DEMO_NAV_ITEM: NavItem = Object.freeze({
  href: '/demo',
  label: 'Try the Demo',
  icon: 'play-circle',
  variant: 'featured',
});

export const PRIMARY_NAV: readonly NavItem[] = Object.freeze([
  { href: '/home', label: 'Home', icon: 'home' },
  { href: '/timeline', label: 'Timeline', icon: 'timeline' },
  { href: '/explore', label: 'Explore', icon: 'search' },
  { href: '/groups', label: 'Groups', icon: 'users' },
  { href: '/create', label: 'Create', icon: 'square-plus' },
] as const satisfies readonly NavItem[]);

/** Primary sidebar rail order: places Try the Demo directly below Home. */
export const SIDEBAR_PRIMARY_NAV: readonly NavItem[] = Object.freeze([
  PRIMARY_NAV[0]!,
  DEMO_NAV_ITEM,
  ...PRIMARY_NAV.slice(1),
] as const satisfies readonly NavItem[]);

/** Secondary links shown in the sidebar below the primary rail. */
export const SECONDARY_NAV: readonly NavItem[] = Object.freeze([
  { href: '/notifications', label: 'Notifications', icon: 'bell' },
  { href: '/settings', label: 'Settings', icon: 'settings' },
] as const satisfies readonly NavItem[]);

/** Mobile secondary rail shown in the footer (below 1024 px): places Try the Demo first for easy discovery. */
export const MOBILE_SECONDARY_NAV: readonly NavItem[] = Object.freeze([
  DEMO_NAV_ITEM,
  ...SECONDARY_NAV,
] as const satisfies readonly NavItem[]);

/** True when `pathname` is the item's route or a route below it (`/create/personal` activates Create). */
export function isActivePath(pathname: string | null | undefined, href: string): boolean {
  if (!pathname) return false;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return path === href || path.startsWith(`${href}/`);
}
