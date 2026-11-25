import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathname = vi.hoisted(() => ({ value: '/timeline' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.value }));

import { AppShell } from './AppShell';
import { BottomNav } from './BottomNav';
import { Sidebar } from './Sidebar';

const ORDER = ['Home', 'Timeline', 'Explore', 'Groups', 'Create'];

function primaryLinks(container: HTMLElement) {
  return within(container).getAllByRole('link');
}

describe('BottomNav (Req 18.12)', () => {
  beforeEach(() => {
    pathname.value = '/timeline';
  });

  it('renders the five primary links in order inside a Primary nav landmark', () => {
    render(<BottomNav />);
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(primaryLinks(nav).map((a) => a.textContent)).toEqual(ORDER);
    expect(nav.className).toContain('lg:hidden');
    expect(nav.className).toContain('safe-pb');
  });

  it('marks only the active item with aria-current="page"', () => {
    pathname.value = '/create/personal';
    render(<BottomNav />);
    const links = primaryLinks(screen.getByRole('navigation', { name: 'Primary' }));
    const current = links.filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current.map((a) => a.textContent)).toEqual(['Create']);
    expect(current[0]).toHaveAttribute('href', '/create');
  });

  it('marks nothing on a page outside the five sections', () => {
    pathname.value = '/';
    render(<BottomNav />);
    const links = primaryLinks(screen.getByRole('navigation', { name: 'Primary' }));
    expect(links.some((a) => a.hasAttribute('aria-current'))).toBe(false);
  });
});

describe('Sidebar (Req 18.13)', () => {
  it('renders the same five primary links in order with the active one marked', () => {
    pathname.value = '/explore';
    render(<Sidebar />);
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const links = primaryLinks(nav);
    expect(links.map((a) => a.textContent)).toEqual(ORDER);
    expect(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual(['Explore']);
    expect(screen.getByRole('complementary').className).toContain('lg:flex');
  });
});

describe('AppShell', () => {
  it('has a skip link to the main landmark, a banner and both navigations', () => {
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
  });

  it('offers Sign in in the public variant only', () => {
    pathname.value = '/';
    const { unmount } = render(<AppShell variant="public">x</AppShell>);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
    unmount();
    render(<AppShell variant="app">x</AppShell>);
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
  });
});
