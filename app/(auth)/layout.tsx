import Link from 'next/link';
import type { ReactNode } from 'react';

import { BRAND } from '@/config/brand';

// Authentication screens: a minimal centred layout without the navigation shell (design route map).
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text safe-pt safe-pb safe-px">
      <header className="flex h-top-bar items-center justify-center border-b border-border px-gutter-sm">
        <Link href="/" className="inline-flex min-h-target items-center font-display text-heading text-text no-underline">
          {BRAND.productName}
        </Link>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto flex w-full min-w-0 max-w-md flex-1 flex-col gap-8 px-gutter-sm py-10 focus:outline-none md:px-gutter-md">
        {children}
      </main>
    </div>
  );
}
