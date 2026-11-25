import type { Metadata } from 'next';

import { uuidOrNotFound } from '@/features/routing/guards';
import { createClient } from '@/lib/supabase/server';
import { DemoSessionDashboard } from '@/features/demo/DemoSessionDashboard';

export const metadata: Metadata = { title: 'Demo Sandbox Workspace' };

export default async function DemoSessionPage({ params }: PageProps<'/demo/session/[id]'>) {
  const id = uuidOrNotFound((await params).id);

  // The dashboard loads everything from public.get_demo_session. The granted clock_at is only passed as a change signal, so a fast-forward
  // (router.refresh in the layout) makes the dashboard reload. No fallback date: without it the dashboard still loads by itself.
  let clockAt: string | undefined;
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from('demo_sandboxes')
      .select('clock_at')
      .eq('id', id)
      .single();

    if (data?.clock_at) {
      clockAt = data.clock_at;
    }
  } catch {
    // The dashboard reports its own load error.
  }

  return <DemoSessionDashboard sandboxId={id} clockAt={clockAt} />;
}
