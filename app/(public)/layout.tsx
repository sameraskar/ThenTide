import type { ReactNode } from 'react';

import { AppShell } from '@/components/shell/AppShell';
import { getStoredTheme } from '@/features/profile/profileServer';
import { ThemePersistenceProvider } from '@/features/profile/ThemePersistenceProvider';

// Public routes (Req 2.20): served to Anonymous_Visitors and authenticated users alike, inside the same responsive shell.
// Authenticated full users (demo_scope = 'none') have their theme preference persisted when interacting with public-shell theme controls.
// Anonymous visitors and demo sandbox operators receive stored = null, keeping theme selections strictly local.
export default async function PublicLayout({ children }: { children: ReactNode }) {
  const stored = await getStoredTheme();
  return (
    <ThemePersistenceProvider userId={stored?.userId} initialTheme={stored?.theme}>
      <AppShell variant="public">{children}</AppShell>
    </ThemePersistenceProvider>
  );
}
