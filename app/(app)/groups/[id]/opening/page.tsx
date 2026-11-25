// app/(app)/groups/[id]/opening/page.tsx
import type { Metadata } from 'next';
import { uuidOrNotFound } from '@/features/routing/guards';
import { OpeningPresentationView } from '@/features/thenNow/OpeningPresentationView';

export const metadata: Metadata = { title: 'Then vs Now - Group Capsule' };

export default async function GroupOpeningPage({ params }: PageProps<'/groups/[id]/opening'>) {
  const id = uuidOrNotFound((await params).id);
  return <OpeningPresentationView capsuleId={id} isGroup={true} />;
}
