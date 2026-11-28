import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { PhotoCard } from '@/components/ui/PhotoCard';
import { eventSlugOrNotFound } from '@/features/routing/guards';
import { isEventSlug } from '@/features/routing/params';
import { pageMetadata, titleParam } from '@/features/seo/metadata';
import { DemoBanner } from '@/features/demo/DemoBanner';
import { getEventMedia } from '@/features/demo/demoMedia';
import { createClient } from '@/lib/supabase/server';
import { formatLocal } from '@/domain/dates/formatting';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: PageProps<'/demo/showcase/events/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  const valid = isEventSlug(slug);
  return pageMetadata({
    title: valid ? `Showcase event: ${titleParam(slug)}` : 'Showcase event',
    description: 'A read-only showcase Event Room (demo data).',
    path: valid ? `/demo/showcase/events/${slug}` : '/demo/showcase',
  });
}

interface EventRow {
  id: string;
  slug: string;
  title: string;
  category: string;
  starts_at: string;
  ends_at: string;
  prediction_cutoff_at: string;
  status: string;
  outcome_summary: string | null;
  snapshot_phase: string | null;
  snapshot_label: string | null;
}

interface EventRecordRow {
  id: string;
  author_id: string;
  kind: 'prediction' | 'live_experience' | 'event_reflection';
  prediction_subkind: string | null;
  body: string;
  snapshot_phase: string | null;
  snapshot_label: string | null;
  created_at: string;
}

interface AuthorRow {
  id: string;
  handle: string;
  display_name: string;
}

function fmtUtc(iso: string): string {
  return formatLocal(new Date(iso), 'UTC');
}

function formatCategory(cat: string): string {
  return cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default async function ShowcaseEventPage({ params }: PageProps<'/demo/showcase/events/[slug]'>) {
  const slug = eventSlugOrNotFound((await params).slug);
  const supabase = await createClient();

  const { data: evData, error: evError } = await supabase
    .from('events')
    .select('id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, outcome_summary, snapshot_phase, snapshot_label')
    .eq('slug', slug)
    .eq('demo_scope', 'showcase')
    .maybeSingle();

  if (evError || !evData) {
    notFound();
  }

  const event = evData as EventRow;
  const { data: recordsData } = await supabase
    .from('event_records')
    .select('id, author_id, kind, prediction_subkind, body, snapshot_phase, snapshot_label, created_at')
    .eq('event_id', event.id)
    .order('created_at', { ascending: true });

  const records = (recordsData ?? []) as EventRecordRow[];
  const authorIds = [...new Set(records.map((r) => r.author_id).filter(Boolean))];
  const authorsMap = new Map<string, AuthorRow>();

  if (authorIds.length > 0) {
    const { data: profilesData } = await supabase
      .from('public_profiles')
      .select('id, handle, display_name')
      .in('id', authorIds);
    for (const row of (profilesData ?? []) as AuthorRow[]) {
      authorsMap.set(row.id, row);
    }
  }

  const predictions = records.filter((r) => r.kind === 'prediction');
  const liveExperiences = records.filter((r) => r.kind === 'live_experience');
  const reflections = records.filter((r) => r.kind === 'event_reflection');

  const phase = event.snapshot_phase ?? 'DURING';
  const snapshotLabel = event.snapshot_label ?? 'Showcase';
  const media = getEventMedia({ slug: event.slug, title: event.title });

  return (
    <div className="flex flex-col min-h-screen">
      <DemoBanner mode="demo" snapshotLabel={snapshotLabel} />

      <main className="flex-1 max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">Showcase Event Room</Badge>
              <Badge tone={phase === 'AFTER' ? 'now' : 'accent'}>Phase: {phase}</Badge>
              <Badge tone="neutral">{formatCategory(event.category)}</Badge>
            </div>
            <Heading as="h1" className="text-2xl sm:text-3xl font-bold tracking-tight">
              {event.title}
            </Heading>
            <Text tone="muted" className="text-xs font-mono">
              Event Slug: {event.slug}
            </Text>
          </div>

          <LinkButton href="/demo/showcase" variant="secondary" icon="chevron-left">
            Back to Showcase
          </LinkButton>
        </div>

        <PhotoCard
          src={media.src}
          alt={media.alt}
          aspect="16/9"
          meta={`Photo: ${media.credit}`}
        />

        <Card className="p-5 border-border bg-surface grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold text-text block mb-0.5">Contributions Seal</span>
            <span className="text-text">{fmtUtc(event.prediction_cutoff_at)}</span>
          </div>
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold text-text block mb-0.5">Live Window Starts</span>
            <span className="text-text">{fmtUtc(event.starts_at)}</span>
          </div>
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold text-text block mb-0.5">Event Ends</span>
            <span className="text-text">{fmtUtc(event.ends_at)}</span>
          </div>
        </Card>

        {event.outcome_summary && (
          <Card className="p-5 border-accent-text bg-surface flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Heading as="h2" className="text-base font-semibold">
                What Actually Happened
              </Heading>
              <Badge tone="now">Verified Record</Badge>
            </div>
            <Text className="text-sm">{event.outcome_summary}</Text>
          </Card>
        )}

        {/* Event Lifecycle Phases Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Phase 1: Early Reflections (Before) */}
          <Card className="p-4 flex flex-col gap-3 border-border bg-surface">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted">1. Before Phase</span>
              <Badge tone={phase === 'BEFORE' ? 'accent' : 'neutral'}>
                {phase === 'BEFORE' ? 'Active' : 'Sealed'}
              </Badge>
            </div>
            <Heading as="h3" className="text-sm font-semibold">
              Early Reflections ({predictions.length})
            </Heading>
            {predictions.length === 0 ? (
              <Text tone="muted" className="text-xs">No showcase early reflections seeded.</Text>
            ) : (
              predictions.map((rec) => {
                const author = authorsMap.get(rec.author_id);
                return (
                  <div key={rec.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                    <p className="italic text-text">&ldquo;{rec.body}&rdquo;</p>
                    <span className="block text-[11px] text-text font-medium">
                      — {author ? `${author.display_name} (@${author.handle})` : 'Demo Persona'}
                    </span>
                  </div>
                );
              })
            )}
          </Card>

          {/* Phase 2: Live Experiences (During) */}
          <Card className="p-4 flex flex-col gap-3 border-border bg-surface">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted">2. During Phase</span>
              <Badge tone={phase === 'DURING' ? 'accent' : 'neutral'}>
                {phase === 'BEFORE' ? 'Preview' : phase === 'DURING' ? 'Active' : 'Completed'}
              </Badge>
            </div>
            <Heading as="h3" className="text-sm font-semibold">
              Live Experiences ({liveExperiences.length})
            </Heading>
            {liveExperiences.length === 0 ? (
              <Text tone="muted" className="text-xs">No live experiences recorded.</Text>
            ) : (
              liveExperiences.map((rec) => {
                const author = authorsMap.get(rec.author_id);
                return (
                  <div key={rec.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                    <p className="text-text">&ldquo;{rec.body}&rdquo;</p>
                    <span className="block text-[11px] text-text font-medium">
                      — {author ? `${author.display_name} (@${author.handle})` : 'Demo Persona'}
                    </span>
                  </div>
                );
              })
            )}
          </Card>

          {/* Phase 3: Reflections (After) */}
          <Card className="p-4 flex flex-col gap-3 border-border bg-surface">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted">3. After Phase</span>
              <Badge tone={phase === 'AFTER' ? 'now' : 'neutral'}>
                {phase === 'AFTER' ? 'Active' : 'Example Preview'}
              </Badge>
            </div>
            <Heading as="h3" className="text-sm font-semibold">
              Event Reflections ({reflections.length})
            </Heading>
            {reflections.length === 0 ? (
              <Text tone="muted" className="text-xs">No reflections recorded.</Text>
            ) : (
              reflections.map((rec) => {
                const author = authorsMap.get(rec.author_id);
                return (
                  <div key={rec.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                    <p className="text-text">&ldquo;{rec.body}&rdquo;</p>
                    <span className="block text-[11px] text-text font-medium">
                      — {author ? `${author.display_name} (@${author.handle})` : 'Demo Persona'}
                    </span>
                  </div>
                );
              })
            )}
          </Card>
        </div>
      </main>
    </div>
  );
}
