// Per-route metadata for public pages (design "Rendering, SEO and hosting"). The product name comes from
// BRAND through the root title template; og:url is resolved against metadataBase (NEXT_PUBLIC_SITE_URL)
// set in app/layout.tsx. No data fetching here: dynamic routes pass only their (already checked) param.
import type { Metadata } from 'next';

import { BRAND } from '@/config/brand';

export interface PageMetadataInput {
  /** Page title without the product name (the root template appends it). */
  title: string;
  description: string;
  /** Canonical path of this page, e.g. `/events/cup-final-2026`. */
  path: string;
}

export function pageMetadata({ title, description, path }: PageMetadataInput): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title: `${title} · ${BRAND.productName}`,
      description,
      url: path,
      siteName: BRAND.productName,
      type: 'website',
    },
  };
}

/** Shortens a route parameter for use in a title (React and the Metadata API escape it). */
export function titleParam(value: string, max = 60): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}
