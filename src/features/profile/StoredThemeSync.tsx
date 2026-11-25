'use client';

// Backwards-compatible alias and re-exports for ThemePersistenceProvider (task 7.6 / Pass 2).
import type { ReactNode } from 'react';

import type { ThemePreference } from '@/domain/validation';
import { ThemePersistenceProvider } from './ThemePersistenceProvider';

export {
  ThemePersistenceContext,
  ThemePersistenceProvider,
  useThemePersistence,
  type ThemePersistenceContextValue,
  type ThemePersistenceProviderProps,
} from './ThemePersistenceProvider';

export function StoredThemeSync({
  userId,
  theme,
  children,
}: {
  userId?: string;
  theme?: ThemePreference;
  children?: ReactNode;
}) {
  return (
    <ThemePersistenceProvider userId={userId} initialTheme={theme}>
      {children}
    </ThemePersistenceProvider>
  );
}
