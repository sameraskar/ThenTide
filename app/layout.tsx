import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import { ConfigError } from '@/components/ConfigError';
import { BRAND } from '@/config/brand';
import { getEnvResult, isHttpUrl } from '@/config/env';
import { fontVariables } from '@/theme/fonts';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { dark, light } from '@/theme/tokens';

import './globals.css';

// Every page is rendered per request (design "Rendering, SEO and hosting"): the configuration gate below
// reads the runtime environment, authenticated pages read cookies, and nothing is statically generated.
export const dynamic = 'force-dynamic';

// Safe areas and on-screen keyboard (design "Focus, targets, keyboard, safe areas"; Req 18.19).
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: light.background },
    { media: '(prefers-color-scheme: dark)', color: dark.background },
  ],
};

export function generateMetadata(): Metadata {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  return {
    ...(siteUrl && isHttpUrl(siteUrl) ? { metadataBase: new URL(siteUrl) } : {}),
    applicationName: BRAND.productName,
    title: { default: BRAND.productName, template: `%s · ${BRAND.productName}` },
    description: BRAND.shortDescription,
    openGraph: { siteName: BRAND.productName, type: 'website', locale: 'en' },
  };
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  // Startup configuration gate (Req 1.11): when it fails, render only the ConfigError page (no providers,
  // no shell, no Supabase client). The font variables stay on <html> so the error page uses the brand fonts.
  const env = getEnvResult();
  return (
    <html lang="en" suppressHydrationWarning className={fontVariables}>
      <body>
        {env.ok ? (
          <ThemeProvider>{children}</ThemeProvider>
        ) : (
          <ConfigError missing={env.missing} invalid={env.invalid} />
        )}
      </body>
    </html>
  );
}
