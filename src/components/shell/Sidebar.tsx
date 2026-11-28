// Expanded sidebar at 1024 px and up (Req 18.13): primary links (with Try the Demo directly below Home),
// secondary links and the theme control, in the same tokens and icon family. Server-rendered; hidden below lg.
import { cx } from '@/components/ui/cx';

import { NavLinks } from './NavLinks';
import { SECONDARY_NAV, SIDEBAR_PRIMARY_NAV } from './navItems';
import { ThemeToggle } from './ThemeToggle';

export function Sidebar({ className }: { className?: string }) {
  return (
    <aside
      data-shell="sidebar"
      className={cx(
        'fixed bottom-0 left-0 top-top-bar z-20 hidden w-64 flex-col gap-8 overflow-y-auto border-r border-border bg-bg px-4 py-6 safe-pb lg:flex',
        className,
      )}
    >
      <nav aria-label="Primary">
        <NavLinks items={SIDEBAR_PRIMARY_NAV} layout="rail" />
      </nav>
      <nav aria-label="Secondary" className="border-t border-border pt-6">
        <NavLinks items={SECONDARY_NAV} layout="rail" />
      </nav>
      <ThemeToggle className="mt-auto border-t border-border pt-6" />
    </aside>
  );
}
