import type { ReactNode } from 'react';

import { requireSession } from '@/features/auth/requireSession';

// Admin routes (design route map: Protected + Admin, server-checked). Layer 2 re-check of the session only.
// The Admin role is not in the JWT claims and the only SQL check (`app.is_admin()`) is in schema `app`, which
// is not exposed to supabase-js, so no safe UI-side check exists yet. The Admin role is decided by the admin
// RPCs and RLS (TT_FORBIDDEN renders the access-denied state, task 27.x); this layout is navigation control.
export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireSession();
  return children;
}
