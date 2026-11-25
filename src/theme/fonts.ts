// Self-hosted fonts via next/font/local (Req 18.7, 18.8). Next.js copies the TTFs from assets/fonts into
// the build output and serves them from the app origin; no font CDN is contacted.
// next/font accepts only literal options, so the variable names and fallbacks repeat typography.ts
// (fontVariables, fontFallbacks); `pnpm check:theme-css` fails if they drift apart.
// Variable scheme (cycle-free): next/font sets --font-newsreader / --font-source-sans / --font-plex-mono on
// <html>; tokens.css defines --tt-font-* = var(--font-<file>, <fallback stack>); app/globals.css maps the
// Tailwind theme names --font-display / --font-sans / --font-mono to var(--tt-font-*).
// Task 3.8 puts `fontVariables` on <html> in app/layout.tsx (the classes must sit on <html>, where
// tokens.css resolves --tt-font-*).
import localFont from 'next/font/local';

export const newsreader = localFont({
  src: [
    { path: '../../assets/fonts/Newsreader/Newsreader72pt-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../../assets/fonts/Newsreader/Newsreader72pt-SemiBold.ttf', weight: '600', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-newsreader',
  fallback: ['Georgia', 'serif'],
  adjustFontFallback: 'Times New Roman',
});

export const sourceSans = localFont({
  src: [
    { path: '../../assets/fonts/SourceSans3/SourceSans3-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../../assets/fonts/SourceSans3/SourceSans3-Semibold.ttf', weight: '600', style: 'normal' },
    { path: '../../assets/fonts/SourceSans3/SourceSans3-Bold.ttf', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-source-sans',
  fallback: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
  adjustFontFallback: 'Arial',
});

export const plexMono = localFont({
  src: [
    { path: '../../assets/fonts/IBMPlexMono/IBMPlexMono-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../../assets/fonts/IBMPlexMono/IBMPlexMono-Medium.ttf', weight: '500', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-plex-mono',
  fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
  // No metric override: the only built-in targets (Arial, Times New Roman) are proportional faces.
  adjustFontFallback: false,
});

/** Class names that define the three font variables; task 3.8 puts this on <html>. */
export const fontVariables = [newsreader.variable, sourceSans.variable, plexMono.variable].join(' ');
