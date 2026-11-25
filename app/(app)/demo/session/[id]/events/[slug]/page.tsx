import type { Metadata } from 'next';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { eventSlugOrNotFound, uuidOrNotFound } from '@/features/routing/guards';
import { titleParam } from '@/features/seo/metadata';

export const metadata: Metadata = { title: 'Sandbox Event Room' };

export default async function DemoSessionEventPage({ params }: PageProps<'/demo/session/[id]/events/[slug]'>) {
  const { id, slug } = await params;
  const sId = uuidOrNotFound(id);
  const eventSlug = eventSlugOrNotFound(slug);

  return (
    <main className="max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Badge tone="accent">
              Simulation Sandbox
            </Badge>
            <Badge tone="neutral">
              Demo Event Room
            </Badge>
          </div>
          <Heading as="h1" className="text-2xl sm:text-3xl font-bold tracking-tight">
            {titleParam(eventSlug)}
          </Heading>
          <Text tone="muted" className="text-xs font-mono">
            Slug: {eventSlug}
          </Text>
        </div>

        <LinkButton href={`/demo/session/${sId}`} variant="secondary" icon="chevron-left">
          Back to Session
        </LinkButton>
      </div>

      <Card className="p-5 flex flex-col gap-4 border-border bg-surface">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <Heading as="h2" className="text-sm font-semibold">
            Time-Bounded Event Room
          </Heading>
          <span className="text-xs font-mono text-text-muted">Clock: Sandbox Demo Clock</span>
        </div>

        <Text tone="muted" className="text-sm">
          This event room moves through three distinct phases as the sandbox clock advances:
        </Text>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold block mb-1">1. Before (Jun 1 - Jun 2)</span>
            <p className="text-text-muted text-[11px]">
              Predictions are accepted. Sealing occurs at event start timestamp.
            </p>
          </div>
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold block mb-1">2. During (Jun 2 - Jun 4)</span>
            <p className="text-text-muted text-[11px]">
              Live Experiences are recorded by attendees while the event is ongoing.
            </p>
          </div>
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold block mb-1">3. After (Past Jun 4)</span>
            <p className="text-text-muted text-[11px]">
              Predictions and experiences unseal, and post-event Reflections open.
            </p>
          </div>
        </div>
      </Card>
    </main>
  );
}
