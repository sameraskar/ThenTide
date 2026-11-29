import type { Metadata } from 'next';

import { createClient } from '@/lib/supabase/server';
import { getArchivePulseSection } from '@/features/home/homeApi';
import { HomeDashboard } from '@/features/home/HomeDashboard';
import type {
  FillingCapsuleItem,
  FollowedEventItem,
  GroupActivityItem,
  RecentPublicCapsuleItem,
  UpcomingOpeningItem,
} from '@/features/home/types';
import { listUserInvitations } from '@/features/invitations/invitationApi';

export const metadata: Metadata = {
  title: 'Home',
  description: 'Your archive pulse: filling capsules, upcoming openings, group activity, followed events, and recently opened public records.',
};

/**
 * Home screen and Archive Pulse (Req 15.1 to 15.11, Task 33.1).
 * Preloads sections on the server with the request-bound session so reloads render consistently.
 */
export default async function HomePage() {
  const supabase = await createClient();
  const [filling, upcoming, groupActivity, invitations, followedEvents, recentPublic] =
    await Promise.all([
      getArchivePulseSection<FillingCapsuleItem>('filling_capsules', null, 20, supabase),
      getArchivePulseSection<UpcomingOpeningItem>('upcoming_openings', null, 20, supabase),
      getArchivePulseSection<GroupActivityItem>('group_activity', null, 20, supabase),
      listUserInvitations(supabase),
      getArchivePulseSection<FollowedEventItem>('followed_events', null, 20, supabase),
      getArchivePulseSection<RecentPublicCapsuleItem>('recent_public_capsules', null, 20, supabase),
    ]);

  return (
    <HomeDashboard
      initialData={{
        filling,
        upcoming,
        groupActivity,
        invitations,
        followedEvents,
        recentPublic,
      }}
      renderedAtIso={new Date().toISOString()}
    />
  );
}
