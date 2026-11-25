// app/(app)/capsules/[id]/opening/page.tsx
import type { Metadata } from 'next';
import { uuidOrNotFound } from '@/features/routing/guards';
import { OpeningPresentationView } from '@/features/thenNow/OpeningPresentationView';

export const metadata: Metadata = { title: 'Then vs Now - Personal Capsule' };

export default async function PersonalOpeningPage({ params }: PageProps<'/capsules/[id]/opening'>) {
  const id = uuidOrNotFound((await params).id);
  return <OpeningPresentationView capsuleId={id} isGroup={false} />;
}
