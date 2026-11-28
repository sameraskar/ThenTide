import type { Metadata, Route } from 'next';
import { notFound } from 'next/navigation';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { PhotoCard } from '@/components/ui/PhotoCard';
import { Icon } from '@/components/ui/Icon';
import { requireSession } from '@/features/auth/requireSession';
import { eventSlugOrNotFound, uuidOrNotFound } from '@/features/routing/guards';
import { getEventMedia } from '@/features/demo/demoMedia';
import { createClient } from '@/lib/supabase/server';
import { formatLocal } from '@/domain/dates/formatting';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sandbox Event Room' };

interface SessionPayload {
  sandbox?: { id: string; clock_at: string; created_at: string; expires_at: string };
  events?: Array<{
    id: string;
    slug: string;
    title: string;
    starts_at: string;
    ends_at: string;
    status: string;
    phase: 'BEFORE' | 'DURING' | 'AFTER';
  }>;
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
}

interface EventRecordRow {
  id: string;
  author_id: string;
  kind: 'prediction' | 'live_experience' | 'event_reflection';
  prediction_subkind: string | null;
  body: string;
  created_at: string;
}

interface ProfileRow {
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

export default async function DemoSessionEventPage({ params }: PageProps<'/demo/session/[id]/events/[slug]'>) {
  await requireSession();
  const { id, slug } = await params;
  const sId = uuidOrNotFound(id);
  const eventSlug = eventSlugOrNotFound(slug);

  const supabase = await createClient();
  const [sessionRes, userRes] = await Promise.all([
    supabase.rpc('get_demo_session', { p_sandbox_id: sId }),
    supabase.auth.getUser(),
  ]);

  const sessionData = sessionRes.data as SessionPayload | null;
  if (sessionRes.error || !sessionData?.sandbox) {
    notFound();
  }

  const eventSummary = sessionData.events?.find((e) => e.slug === eventSlug);
  if (!eventSummary) {
    notFound();
  }

  const [evRes, recordsRes] = await Promise.all([
    supabase
      .from('events')
      .select('id, slug, title, category, starts_at, ends_at, prediction_cutoff_at, status, outcome_summary')
      .eq('id', eventSummary.id)
      .maybeSingle(),
    supabase
      .from('event_records')
      .select('id, author_id, kind, prediction_subkind, body, created_at')
      .eq('event_id', eventSummary.id)
      .order('created_at', { ascending: true }),
  ]);

  const event = evRes.data as EventRow | null;
  if (!event) {
    notFound();
  }

  const clockAt = sessionData.sandbox.clock_at;
  const phase = eventSummary.phase;
  const currentUserId = userRes.data?.user?.id ?? null;
  const records = (recordsRes.data ?? []) as EventRecordRow[];

  const authorIds = [...new Set(records.map((r) => r.author_id).filter(Boolean))];
  const authorsMap = new Map<string, ProfileRow>();
  if (authorIds.length > 0) {
    const { data: profilesData } = await supabase
      .from('public_profiles')
      .select('id, handle, display_name')
      .in('id', authorIds);
    for (const row of (profilesData ?? []) as ProfileRow[]) {
      authorsMap.set(row.id, row);
    }
  }

  const authorName = (authorId: string) => {
    if (currentUserId && authorId === currentUserId) return 'You (Sandbox Operator)';
    const prof = authorsMap.get(authorId);
    return prof ? `${prof.display_name} (@${prof.handle})` : 'Demo Participant';
  };

  const predictions = records.filter((r) => r.kind === 'prediction');
  const liveExperiences = records.filter((r) => r.kind === 'live_experience');
  const reflections = records.filter((r) => r.kind === 'event_reflection');

  const duringUnlocked = phase === 'DURING' || phase === 'AFTER';
  const afterUnlocked = phase === 'AFTER';
  const media = getEventMedia({ slug: event.slug, title: event.title });

  return (
    <main className="max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">Simulation Sandbox</Badge>
            <Badge tone={phase === 'AFTER' ? 'now' : 'neutral'}>Phase: {phase}</Badge>
            <Badge tone="neutral">{formatCategory(event.category)}</Badge>
          </div>
          <Heading as="h1" className="text-2xl sm:text-3xl font-bold tracking-tight">
            {event.title}
          </Heading>
          <Text tone="muted" className="text-xs font-mono">
            Demo Clock: {fmtUtc(clockAt)} • Slug: {event.slug}
          </Text>
        </div>

        <LinkButton href={`/demo/session/${sId}` as Route} variant="secondary" icon="chevron-left">
          Back to Session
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
          <span className="font-semibold text-text block mb-0.5">Contribution Cutoff</span>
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

      {afterUnlocked && event.outcome_summary && (
        <Card className="p-5 border-accent-text bg-surface flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <Heading as="h2" className="text-base font-semibold">
              What Actually Happened
            </Heading>
            <Badge tone="now">Event Concluded</Badge>
          </div>
          <Text className="text-sm">{event.outcome_summary}</Text>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Phase 1: BEFORE */}
        <Card className={`p-4 flex flex-col gap-3 bg-surface ${phase === 'BEFORE' ? 'border-accent-text' : 'border-border'}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-text-muted">1. Before Phase</span>
            <Badge tone={phase === 'BEFORE' ? 'accent' : 'neutral'}>
              {phase === 'BEFORE' ? 'Active' : 'Sealed'}
            </Badge>
          </div>
          <Heading as="h2" className="text-sm font-semibold">
            Early Reflections ({predictions.length})
          </Heading>
          {predictions.length === 0 ? (
            <Text tone="muted" className="text-xs">No early reflections recorded.</Text>
          ) : (
            predictions.map((rec) => (
              <div key={rec.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                <p className="italic text-text">&ldquo;{rec.body}&rdquo;</p>
                <span className="block text-[11px] font-medium text-text">
                  — {authorName(rec.author_id)}
                </span>
              </div>
            ))
          )}
        </Card>

        {/* Phase 2: DURING */}
        <Card className={`p-4 flex flex-col gap-3 bg-surface ${phase === 'DURING' ? 'border-accent-text' : 'border-border'}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-text-muted">2. During Phase</span>
            <Badge tone={phase === 'DURING' ? 'accent' : 'neutral'}>
              {phase === 'BEFORE' ? 'Locked' : phase === 'DURING' ? 'Active' : 'Completed'}
            </Badge>
          </div>
          <Heading as="h2" className="text-sm font-semibold">
            Live Experiences
          </Heading>
          {!duringUnlocked ? (
            <div className="p-3 bg-surface-alt rounded-control text-xs text-text flex items-start gap-2">
              <Icon name="lock" size="sm" className="shrink-0 mt-0.5 text-accent-text" />
              <span>
                Locked until {fmtUtc(event.starts_at)}. Fast-forward the Demo Clock in the top bar to enter the During phase.
              </span>
            </div>
          ) : liveExperiences.length === 0 ? (
            <Text tone="muted" className="text-xs">No live experiences recorded.</Text>
          ) : (
            liveExperiences.map((rec) => (
              <div key={rec.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                <p className="text-text">&ldquo;{rec.body}&rdquo;</p>
                <span className="block text-[11px] font-medium text-text">
                  — {authorName(rec.author_id)}
                </span>
              </div>
            ))
          )}
        </Card>

        {/* Phase 3: AFTER */}
        <Card className={`p-4 flex flex-col gap-3 bg-surface ${phase === 'AFTER' ? 'border-accent-text' : 'border-border'}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-text-muted">3. After Phase</span>
            <Badge tone={phase === 'AFTER' ? 'now' : 'neutral'}>
              {afterUnlocked ? 'Active' : 'Locked'}
            </Badge>
          </div>
          <Heading as="h2" className="text-sm font-semibold">
            Event Reflections
          </Heading>
          {!afterUnlocked ? (
            <div className="p-3 bg-surface-alt rounded-control text-xs text-text flex items-start gap-2">
              <Icon name="lock" size="sm" className="shrink-0 mt-0.5 text-accent-text" />
              <span>
                Locked until {fmtUtc(event.ends_at)}. Fast-forward past event end to unlock post-event reflections and what actually happened.
              </span>
            </div>
          ) : reflections.length === 0 ? (
            <Text tone="muted" className="text-xs">No reflections recorded.</Text>
          ) : (
            reflections.map((rec) => (
              <div key={rec.id} className="p-3 bg-surface-alt rounded-control text-xs space-y-2">
                <p className="text-text">&ldquo;{rec.body}&rdquo;</p>
                <span className="block text-[11px] font-medium text-text">
                  — {authorName(rec.author_id)}
                </span>
              </div>
            ))
          )}
        </Card>
      </div>
    </main>
  );
}
