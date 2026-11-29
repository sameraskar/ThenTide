import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathname = vi.hoisted(() => ({ value: '/timeline' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.value }));

import { AppShell } from './AppShell';
import { BottomNav } from './BottomNav';
import { Sidebar } from './Sidebar';

const BOTTOM_ORDER = ['Home', 'Timeline', 'Explore', 'Groups', 'Create'];
const SIDEBAR_PRIMARY_ORDER = ['Home', 'Try the Demo', 'Timeline', 'Explore', 'Groups', 'Create'];

function navLinks(container: HTMLElement) {
  return within(container).getAllByRole('link');
}

describe('BottomNav (Req 18.12)', () => {
  beforeEach(() => {
    pathname.value = '/timeline';
  });

  it('renders the five primary links in order inside a Primary nav landmark', () => {
    render(<BottomNav />);
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(navLinks(nav).map((a) => a.textContent)).toEqual(BOTTOM_ORDER);
    expect(nav.className).toContain('lg:hidden');
    expect(nav.className).toContain('safe-pb');
  });

  it('marks only the active item with aria-current="page"', () => {
    pathname.value = '/create/personal';
    render(<BottomNav />);
    const links = navLinks(screen.getByRole('navigation', { name: 'Primary' }));
    const current = links.filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current.map((a) => a.textContent)).toEqual(['Create']);
    expect(current[0]).toHaveAttribute('href', '/create');
  });

  it('marks nothing on a page outside the five sections', () => {
    pathname.value = '/';
    render(<BottomNav />);
    const links = navLinks(screen.getByRole('navigation', { name: 'Primary' }));
    expect(links.some((a) => a.hasAttribute('aria-current'))).toBe(false);
  });
});

describe('Sidebar (Req 18.13)', () => {
  it('places Try the Demo directly below Home with modest emphasis and removes Demo from Secondary', () => {
    pathname.value = '/explore';
    render(<Sidebar />);
    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    const primary = navLinks(primaryNav);
    expect(primary.map((a) => a.textContent)).toEqual(SIDEBAR_PRIMARY_ORDER);
    expect(primary.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual(['Explore']);

    const demoLink = within(primaryNav).getByRole('link', { name: 'Try the Demo' });
    expect(demoLink).toHaveAttribute('href', '/demo');
    expect(demoLink.className).toContain('bg-surface');
    expect(demoLink.className).toContain('font-semibold');
    expect(demoLink.querySelector('[data-icon="play-circle"]')).not.toBeNull();

    const secondaryNav = screen.getByRole('navigation', { name: 'Secondary' });
    expect(navLinks(secondaryNav).map((a) => a.textContent)).toEqual(['Notifications', 'Settings']);
    expect(screen.getAllByRole('link', { name: 'Try the Demo' })).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Demo' })).toBeNull();
    expect(screen.getByRole('complementary').className).toContain('lg:flex');
  });

  it('marks Try the Demo as active when visiting /demo routes', () => {
    pathname.value = '/demo/showcase';
    render(<Sidebar />);
    const demoLink = screen.getByRole('link', { name: 'Try the Demo' });
    expect(demoLink).toHaveAttribute('aria-current', 'page');
    expect(demoLink).toHaveAttribute('data-active', 'true');
  });
});

describe('AppShell', () => {
  it('has a skip link to the main landmark, a banner, and Try the Demo discoverable on both desktop and mobile', () => {
    pathname.value = '/home';
    render(
      <AppShell variant="app">
        <h1>Page</h1>
      </AppShell>,
    );
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    const main = screen.getByRole('main');
    expect(skip).toHaveAttribute('href', `#${main.id}`);
    expect(main).toHaveAttribute('id', 'main');
    expect(within(main).getByRole('heading', { name: 'Page' })).toBeInTheDocument();
    const banner = screen.getByRole('banner');
    expect(screen.getAllByRole('navigation', { name: 'Primary' })).toHaveLength(2);
    expect(within(banner).getByRole('link', { name: 'Notifications' })).toHaveAttribute('href', '/notifications');
    expect(within(banner).getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/settings/profile');

    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(footer).toHaveTextContent('© 2026 ThenTide');

    // Mobile-only secondary navigation keeps Try the Demo first; desktop uses the Sidebar.
    const secondary = within(footer).getByRole('navigation', { name: 'Secondary' });
    expect(navLinks(secondary).map((a) => a.textContent)).toEqual(['Try the Demo', 'Notifications', 'Settings']);
  });

  it('offers Sign in and Try the Demo in the public variant for anonymous visitors', () => {
    pathname.value = '/';
    const { unmount } = render(<AppShell variant="public">x</AppShell>);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
    expect(screen.getAllByRole('link', { name: 'Try the Demo' })).toHaveLength(2);
    unmount();
    render(<AppShell variant="app">x</AppShell>);
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Try the Demo' })).toHaveLength(2);
  });
});
