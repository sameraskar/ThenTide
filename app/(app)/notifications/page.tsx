import type { Metadata } from 'next';

import { createClient } from '@/lib/supabase/server';
import { NotificationsList } from '@/features/notifications/NotificationsList';
import { Heading, Text } from '@/components/ui/Text';

export const metadata: Metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? '';

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-1">
        <Text as="p" variant="label" tone="default" className="uppercase tracking-wide">
          Activity
        </Text>
        <Heading as="h1" variant="display">
          Notifications
        </Heading>
        <Text tone="muted">
          Invitations, early-opening requests, seals, and activity on your capsules and followed Event Rooms.
        </Text>
      </header>

      <NotificationsList userId={userId} />
    </div>
  );
}
