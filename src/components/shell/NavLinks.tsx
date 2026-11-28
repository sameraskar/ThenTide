'use client';

// Active-state navigation links (design "Breakpoints and responsive shell"). The only client part of the
// shell: it reads usePathname() to set aria-current="page". The active item changes weight and shows a
// marker bar in addition to colour (Req 18.12). Both navs sit on bg-bg, where text-now-text is permitted
// (4.88:1 light, 4.75:1 dark); inactive items use text-text.
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cx } from '@/components/ui/cx';
import { Icon } from '@/components/ui/Icon';

import { isActivePath, type NavItem } from './navItems';

export interface NavLinksProps {
  items: readonly NavItem[];
  layout: 'bar' | 'rail';
}

const ITEM_BASE = 'relative flex min-h-target min-w-target items-center font-sans no-underline';

const LAYOUT_CLASSES = {
  bar: 'flex-1 flex-col justify-center gap-0.5 px-1 pt-1.5 text-meta',
  rail: 'gap-3 rounded-control px-3 py-2 text-label',
} as const;

/** Hover cue for inactive rail items only (the active now-text label must stay on bg-bg). */
const RAIL_HOVER = 'hover:bg-surface-alt';

/** Modest visual emphasis for the Try the Demo entry in rail navigation. */
const RAIL_FEATURED_INACTIVE = 'border border-border bg-surface font-semibold text-text hover:bg-surface-alt';

const MARKER_CLASSES = {
  bar: 'absolute inset-x-3 top-0 h-0.5 rounded-full bg-now',
  rail: 'absolute inset-y-2 left-0 w-0.5 rounded-full bg-now',
} as const;

export function NavLinks({ items, layout }: NavLinksProps) {
  const pathname = usePathname();
  return (
    <ul className={cx('flex', layout === 'bar' ? 'w-full flex-row' : 'flex-col gap-1')}>
      {items.map((item) => {
        const active = isActivePath(pathname, item.href);
        const featured = layout === 'rail' && item.variant === 'featured';
        return (
          <li key={item.href} className={cx('flex', layout === 'bar' && 'flex-1')}>
            <Link
              href={item.href}
              aria-current={active ? 'page' : undefined}
              data-active={active ? 'true' : undefined}
              className={cx(
                ITEM_BASE,
                LAYOUT_CLASSES[layout],
                'w-full',
                active
                  ? cx('font-bold text-now-text', featured && 'border border-border')
                  : featured
                    ? RAIL_FEATURED_INACTIVE
                    : cx('font-normal text-text', layout === 'rail' && RAIL_HOVER),
              )}
            >
              {active ? <span aria-hidden="true" className={MARKER_CLASSES[layout]} /> : null}
              <Icon
                name={item.icon}
                size="md"
                className={!active && featured ? 'text-accent-text' : undefined}
              />
              <span>{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
