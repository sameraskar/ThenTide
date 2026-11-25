'use client';

// Theme preference provider (design "Theme preference"; Req 18.4). next-themes writes the resolved theme to
// `data-theme` on <html> with an inline script before hydration, so there is no flash of the wrong theme
// (<html suppressHydrationWarning> in app/layout.tsx). tokens.css switches every colour on that attribute.
// Default theme is `light` so first-time visitors see the warm ivory palette regardless of OS dark mode.
// The stored Profile preference (profiles.theme_preference) is applied once per tab session by
// ThemePersistenceProvider (src/features/profile, mounted in the layouts); next-themes' local storage
// holds the first-paint value.
import { ThemeProvider as NextThemesProvider } from 'next-themes';
import type { ReactNode } from 'react';

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/** Concrete themes; `system` resolves to one of these. */
const THEMES = ['light', 'dark'];

export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider attribute="data-theme" defaultTheme="light" enableSystem disableTransitionOnChange themes={THEMES}>
      {children}
    </NextThemesProvider>
  );
}
