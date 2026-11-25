import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { pageMetadata } from '@/features/seo/metadata';
import { PublicFeedSection } from '@/features/earlyOpen/PublicFeedSection';
import { ExploreEventsSection } from '@/features/explore/ExploreEventsSection';

export function generateMetadata(): Metadata {
  return pageMetadata({
    title: 'Explore',
    description: 'Opened public capsules and Event Rooms: what people thought at the time, beside what happened.',
    path: '/explore',
  });
}

export default function ExplorePage() {
  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-12">
      <PageHeader
        eyebrow="Explore"
        title="Public Records, After They Open"
        description="Explore shows only public output: capsules that have opened with public consent and shared canonical Event Rooms. Nothing sealed appears here."
      />

      {/* Canonical Event Rooms Section (Milestone 9, Req 8.15) */}
      <ExploreEventsSection />

      {/* Live Public Feed Section (Milestone 7 & 9, Req 8.16) */}
      <PublicFeedSection />
    </div>
  );
}
