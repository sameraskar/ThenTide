// Bottom navigation below 1024 px (Req 18.12): exactly Home, Timeline, Explore, Groups, Create, each with an
// icon and a text label, 44 x 44 px minimum targets, fixed to the bottom edge above the home-indicator
// inset (Req 18.19). Rendered on the server; CSS hides it at lg, where the Sidebar takes over.
import { cx } from '@/components/ui/cx';

import { NavLinks } from './NavLinks';
import { PRIMARY_NAV } from './navItems';

export function BottomNav({ className }: { className?: string }) {
  return (
    <nav
      aria-label="Primary"
      data-shell="bottom-nav"
      className={cx('fixed inset-x-0 bottom-0 z-30 border-t border-border bg-bg safe-pb safe-px lg:hidden', className)}
    >
      <div className="mx-auto flex h-bottom-nav w-full max-w-column items-stretch">
        <NavLinks items={PRIMARY_NAV} layout="bar" />
      </div>
    </nav>
  );
}
