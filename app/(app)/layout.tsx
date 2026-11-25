import type { ReactNode } from 'react';

import { AppShell } from '@/components/shell/AppShell';
import { requireSession } from '@/features/auth/requireSession';
import { getStoredTheme } from '@/features/profile/profileServer';
import { ThemePersistenceProvider } from '@/features/profile/ThemePersistenceProvider';

// Protected routes (Req 2.12, 2.20). Layer 2 of route protection: re-checks getClaims() on the server and
// redirects to /sign-in?next=<path> without a session (the root proxy is layer 1; RLS is layer 3).
// The stored Profile theme preference is bootstrapped once per tab session and persisted to the profile on user selection.
export default async function ProtectedLayout({ children }: { children: ReactNode }) {
  await requireSession();
  const stored = await getStoredTheme();
  return (
    <ThemePersistenceProvider userId={stored?.userId} initialTheme={stored?.theme}>
      <AppShell variant="app">
        {children}
      </AppShell>
    </ThemePersistenceProvider>
  );
}
