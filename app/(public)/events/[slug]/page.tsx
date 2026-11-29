import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { createClient } from '@/lib/supabase/server';
import { eventSlugOrNotFound } from '@/features/routing/guards';
import { isEventSlug } from '@/features/routing/params';
import { pageMetadata, titleParam } from '@/features/seo/metadata';
import { getEventRoom } from '@/features/events/eventApi';
import { EventRoomView } from '@/features/events/EventRoomView';

export async function generateMetadata({ params }: PageProps<'/events/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  const valid = isEventSlug(slug);
  return pageMetadata({
    title: valid ? `Event Room: ${titleParam(slug)}` : 'Event Room',
    description: 'A public Event Room: early thoughts before, live experiences during, and reflections after.',
    path: valid ? `/events/${slug}` : '/explore',
  });
}

export default async function EventRoomPage({ params }: PageProps<'/events/[slug]'>) {
  const slug = eventSlugOrNotFound((await params).slug);
  const supabase = await createClient();

  const res = await getEventRoom(slug, supabase);
  if (!res.ok || !res.value) {
    notFound();
  }

  return <EventRoomView initialData={res.value} />;
}
