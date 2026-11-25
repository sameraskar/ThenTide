import type { Metadata } from 'next';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { eventSlugOrNotFound } from '@/features/routing/guards';
import { isEventSlug } from '@/features/routing/params';
import { pageMetadata, titleParam } from '@/features/seo/metadata';
import { DemoBanner } from '@/features/demo/DemoBanner';

export async function generateMetadata({ params }: PageProps<'/demo/showcase/events/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  const valid = isEventSlug(slug);
  return pageMetadata({
    title: valid ? `Showcase event: ${titleParam(slug)}` : 'Showcase event',
    description: 'A read-only showcase Event Room (demo data).',
    path: valid ? `/demo/showcase/events/${slug}` : '/demo/showcase',
  });
}

export default async function ShowcaseEventPage({ params }: PageProps<'/demo/showcase/events/[slug]'>) {
  const slug = eventSlugOrNotFound((await params).slug);

  return (
    <div className="flex flex-col min-h-screen">
      <DemoBanner mode="demo" snapshotLabel="After opening" />

      <main className="flex-1 max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Badge tone="neutral">
                Showcase Event Room
              </Badge>
              <Badge tone="now">
                Phase: AFTER
              </Badge>
            </div>
            <Heading as="h1" className="text-2xl sm:text-3xl font-bold tracking-tight">
              {titleParam(slug)}
            </Heading>
            <Text tone="muted" className="text-xs font-mono">
              Event Slug: {slug}
            </Text>
          </div>

          <LinkButton href="/demo/showcase" variant="secondary" icon="chevron-left">
            Back to Showcase
          </LinkButton>
        </div>

        {/* Event Lifecycle Phases Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Phase 1: Predictions (Before) */}
          <Card className="p-4 flex flex-col gap-3 border-border bg-surface">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted">1. Before Phase</span>
              <Badge tone="neutral">Frozen</Badge>
            </div>
            <Heading as="h3" className="text-sm font-semibold">
              Predictions
            </Heading>
            <div className="p-3 bg-surface-alt rounded-control text-xs italic space-y-2">
              <p>"Decentralized grid protocol will pass third-party formal audit on stage."</p>
              <span className="block text-[10px] not-italic text-text-muted">— Submitted May 10, 2026</span>
            </div>
          </Card>

          {/* Phase 2: Live Experiences (During) */}
          <Card className="p-4 flex flex-col gap-3 border-border bg-surface">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted">2. During Phase</span>
              <Badge tone="neutral">Completed</Badge>
            </div>
            <Heading as="h3" className="text-sm font-semibold">
              Live Experiences
            </Heading>
            <div className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
              <p>"Keynote speaker demonstrated sub-second failover across 4 simulated microgrids live."</p>
              <span className="block text-[10px] text-text-muted">— Recorded May 14, 2026</span>
            </div>
          </Card>

          {/* Phase 3: Reflections (After) */}
          <Card className="p-4 flex flex-col gap-3 border-border bg-surface">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-now-text">3. After Phase</span>
              <Badge tone="now">Active</Badge>
            </div>
            <Heading as="h3" className="text-sm font-semibold">
              Event Reflections
            </Heading>
            <div className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
              <p>"The audit passed with minor caveats. Implementation teams agreed on a unified schema."</p>
              <span className="block text-[10px] text-text-muted">— Reflected May 21, 2026</span>
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}
