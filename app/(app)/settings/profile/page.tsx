import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { ProfileForm } from '@/features/profile/ProfileForm';
import { getOwnProfile } from '@/features/profile/profileServer';

export const metadata: Metadata = { title: 'Profile settings' };

// Profile edit (Req 2.8 to 2.11). Reads the caller's own profile with the columns granted by migration 0005;
// writes go through update_profile (migration 0007). Per request, never cached.
export const dynamic = 'force-dynamic';

export default async function ProfileSettingsPage() {
  const result = await getOwnProfile();
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader eyebrow="Profile" title="How others see you." description="Your public handle, display name, bio and avatar." />
      {result.status === 'ok' ? (
        <Card as="section" aria-label="Edit profile">
          <ProfileForm profile={result.profile} avatarUrl={result.avatarUrl} />
        </Card>
      ) : (
        <Card as="section" aria-label="Profile unavailable">
          <Text>
            {result.status === 'none'
              ? 'This identity has no editable profile. Sign in with an account to edit a profile.'
              : 'Your profile could not be loaded. Reload the page to try again.'}
          </Text>
        </Card>
      )}
    </div>
  );
}
