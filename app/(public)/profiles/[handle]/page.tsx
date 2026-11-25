import type { Metadata } from 'next';

import { StubPage } from '@/components/page/StubPage';
import { profileHandleOrNotFound } from '@/features/routing/guards';
import { isProfileHandle } from '@/features/routing/params';
import { pageMetadata } from '@/features/seo/metadata';

export async function generateMetadata({ params }: PageProps<'/profiles/[handle]'>): Promise<Metadata> {
  const { handle } = await params;
  const valid = isProfileHandle(handle);
  return pageMetadata({
    title: valid ? `@${handle.toLowerCase()}` : 'Profile',
    description: 'A public profile and the public output of its opened capsules.',
    path: valid ? `/profiles/${handle.toLowerCase()}` : '/explore',
  });
}

export default async function PublicProfilePage({ params }: PageProps<'/profiles/[handle]'>) {
  const handle = profileHandleOrNotFound((await params).handle).toLowerCase();
  return (
    <StubPage
      eyebrow="Profile"
      title={`@${handle}`}
      description="A public profile shows only what its owner has made public: the display name, bio and the public output of opened capsules."
      planned={['Display name, avatar and bio', 'Opened public capsules', 'Public Event Room records']}
    />
  );
}
