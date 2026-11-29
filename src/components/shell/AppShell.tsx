// Responsive shell (design "Breakpoints and responsive shell"; Req 18.12 to 18.19). Server component:
// both navigations are in the HTML, CSS media queries (md 600 px, lg 1024 px) decide which one shows, so the
// layout is correct before hydration. Landmarks: skip link -> <header> -> <main id="main"> -> <footer>.
// Page column: centred, max 720 px, gutters 16 px (sm) / 20 px (md+), min-w-0 so long content cannot widen
// the page (no overflow-x masking, Req 18.15).
import type { ReactNode } from 'react';

import { BRAND } from '@/config/brand';

import { BottomNav } from './BottomNav';
import { NavLinks } from './NavLinks';
import { MOBILE_SECONDARY_NAV } from './navItems';
import { Sidebar } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { TopBar, type ShellVariant } from './TopBar';

export const MAIN_ID = 'main';

export interface AppShellProps {
  variant: ShellVariant;
  children: ReactNode;
}

export function AppShell({ variant, children }: AppShellProps) {
  return (
    <div data-shell="app-shell" className="min-h-dvh bg-bg text-text">
      <a
        href={`#${MAIN_ID}`}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-target focus:items-center focus:rounded-control focus:border focus:border-border focus:bg-surface focus:px-4 focus:font-sans focus:text-label focus:text-text"
      >
        Skip to content
      </a>
      <TopBar variant={variant} />
      <Sidebar />
      <div className="pb-bottom-nav lg:pb-0 lg:pl-64">
        <main
          id={MAIN_ID}
          tabIndex={-1}
          className="mx-auto w-full min-w-0 max-w-column px-gutter-sm pb-10 pt-6 focus:outline-none md:px-gutter-md md:pt-8 lg:pb-16"
        >
          {children}
        </main>
        <footer className="mx-auto flex w-full min-w-0 max-w-column flex-col gap-6 border-t border-border px-gutter-sm py-6 md:px-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-3 font-sans text-meta text-text-muted">
            <nav aria-label="Legal" className="flex items-center gap-4">
              <a href="/privacy" className="hover:text-text hover:underline">
                Privacy
              </a>
              <a href="/terms" className="hover:text-text hover:underline">
                Terms
              </a>
            </nav>
            <span>© 2026 {BRAND.productName}</span>
          </div>
          <div className="flex flex-col gap-6 lg:hidden">
            <nav aria-label="Secondary">
              <NavLinks items={MOBILE_SECONDARY_NAV} layout="rail" />
            </nav>
            <ThemeToggle />
          </div>
        </footer>
      </div>
      <BottomNav />
    </div>
  );
}
