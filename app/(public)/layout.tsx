import type { ReactNode } from 'react';

import { AppShell } from '@/components/shell/AppShell';
import { fullUserIdFromClaims, getStoredThemeForUser } from '@/features/profile/profileServer';
import { ThemePersistenceProvider } from '@/features/profile/ThemePersistenceProvider';
import { createClient } from '@/lib/supabase/server';

// Public routes (Req 2.20): served to Anonymous_Visitors and authenticated users alike, inside the same responsive shell.
// Shell eligibility comes from verified request claims; profile/theme availability only affects the optional theme bootstrap.
export default async function PublicLayout({ children }: { children: ReactNode }) {
  let userId: string | null = null;
  let stored: Awaited<ReturnType<typeof getStoredThemeForUser>> = null;

  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    userId = fullUserIdFromClaims(data?.claims);
    if (userId) stored = await getStoredThemeForUser(supabase, userId);
  } catch {
    // A missing session or unavailable theme source falls back safely to the public shell/default theme.
  }

  return (
    <ThemePersistenceProvider userId={stored?.userId} initialTheme={stored?.theme}>
      <AppShell variant={userId ? 'app' : 'public'}>{children}</AppShell>
    </ThemePersistenceProvider>
  );
}
