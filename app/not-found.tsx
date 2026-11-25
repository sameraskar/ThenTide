import type { Metadata } from 'next';
import Link from 'next/link';

import { NotFoundContent } from '@/components/page/NotFoundContent';
import { BRAND } from '@/config/brand';

export const metadata: Metadata = { title: 'Page not found' };

// Global not-found page for unmatched URLs (rendered inside the root layout only, without the navigation
// shell). notFound() calls from pages use the route-group not-found pages, which keep the shell.
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text safe-pt safe-pb safe-px">
      <header className="flex h-top-bar items-center border-b border-border px-gutter-sm md:px-gutter-md">
        <Link href="/" className="inline-flex min-h-target items-center font-display text-heading text-text no-underline">
          {BRAND.productName}
        </Link>
      </header>
      <main id="main" className="mx-auto flex w-full min-w-0 max-w-column flex-1 flex-col justify-center px-gutter-sm py-6 md:px-gutter-md">
        <NotFoundContent />
      </main>
    </div>
  );
}
