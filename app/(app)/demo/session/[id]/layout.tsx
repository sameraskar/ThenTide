import { requireSession } from '@/features/auth/requireSession';
import { uuidOrNotFound } from '@/features/routing/guards';
import { createClient } from '@/lib/supabase/server';
import { Card } from '@/components/ui/Card';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { DemoSessionNav } from '@/features/demo/DemoSessionNav';

// Demo_Sandbox routes (Req 2.20): owning Demo_Session_Identity only.
// Ownership is decided by the database (RLS on demo_sandboxes returns no row for anyone else, Req 20.9).
export default async function DemoSessionLayout({ children, params }: LayoutProps<'/demo/session/[id]'>) {
  await requireSession();
  const id = uuidOrNotFound((await params).id);

  let sandboxRecord: { id: string; clock_at: string; expires_at: string } | null = null;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('demo_sandboxes')
      .select('id, clock_at, expires_at')
      .eq('id', id)
      .single();

    if (!error && data) {
      sandboxRecord = data;
    }
  } catch {
    sandboxRecord = null;
  }

  // If the sandbox does not exist, belongs to another identity, or expired and was denied by RLS:
  if (!sandboxRecord) {
    return (
      <div className="max-w-2xl mx-auto w-full px-4 py-16 flex flex-col items-center">
        <Card className="p-8 w-full flex flex-col items-center text-center gap-4 border-border bg-surface">
          <span className="text-3xl">🔒</span>
          <Heading as="h1" className="text-2xl font-bold">
            Access Denied
          </Heading>
          <Text tone="muted" className="text-sm max-w-md">
            This demo sandbox either does not exist, has expired after 24 hours, or belongs to another identity.
          </Text>
          <div className="pt-2">
            <LinkButton href="/demo" variant="primary" icon="chevron-left">
              Return to Demo Hub
            </LinkButton>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen">
      <DemoSessionNav sandboxId={id} initialClockAt={sandboxRecord.clock_at} />
      <div className="flex-1 w-full">{children}</div>
    </div>
  );
}
