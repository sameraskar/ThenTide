// Brand header (concept: wordmark in Newsreader, bell and profile on the right). Sticky, on the page
// background, padded for the notch / status bar inset (Req 18.19). Notifications and Profile are labelled
// icon links to their (protected) routes; the public variant adds a Sign in link.
import Link from 'next/link';

import { BRAND } from '@/config/brand';
import { Icon } from '@/components/ui/Icon';
import { NotificationBadge } from '@/features/notifications/NotificationBadge';

export type ShellVariant = 'public' | 'app';

const ICON_LINK =
  'inline-flex min-h-target min-w-target items-center justify-center rounded-control text-text hover:bg-surface-alt';

export function TopBar({ variant }: { variant: ShellVariant }) {
  return (
    <header data-shell="top-bar" className="sticky top-0 z-30 border-b border-border bg-bg safe-pt safe-px">
      <div className="flex h-top-bar w-full items-center justify-between gap-2 px-gutter-sm md:px-gutter-md">
        <Link
          href={variant === 'app' ? '/home' : '/'}
          className="inline-flex min-h-target items-center font-display text-heading text-text no-underline"
        >
          {BRAND.productName}
        </Link>
        <div className="flex items-center gap-1">
          {variant === 'public' ? (
            <Link
              href="/sign-in"
              className="inline-flex min-h-target items-center rounded-control px-3 font-sans text-label text-accent-text underline-offset-4 hover:underline"
            >
              Sign in
            </Link>
          ) : null}
          <Link href="/notifications" aria-label="Notifications" className={ICON_LINK}>
            <span className="relative inline-flex items-center justify-center">
              <Icon name="bell" />
              {variant === 'app' ? <NotificationBadge /> : null}
            </span>
          </Link>
          <Link href="/settings/profile" aria-label="Profile" className={ICON_LINK}>
            <Icon name="user" size="lg" />
          </Link>
        </div>
      </div>
    </header>
  );
}
