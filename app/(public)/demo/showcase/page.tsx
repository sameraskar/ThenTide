import type { Metadata, Route } from 'next';
import Link from 'next/link';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { PhotoCard } from '@/components/ui/PhotoCard';
import { BRAND } from '@/config/brand';
import { pageMetadata } from '@/features/seo/metadata';
import { DemoBanner } from '@/features/demo/DemoBanner';
import { getCapsuleMedia, getEventMedia, getShowcaseSectionMedia } from '@/features/demo/demoMedia';
import { createClient } from '@/lib/supabase/server';
import { formatLocal } from '@/domain/dates/formatting';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return pageMetadata({
    title: 'Showcase Demo',
    description: 'A read-only example archive with opened capsules, Event Rooms and an Annual Record, labelled as demo data.',
    path: '/demo/showcase',
  });
}

interface ShowcaseCapsuleRow {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  status: string;
  visibility: string;
  sealing_deadline: string | null;
  sealed_at: string | null;
  opens_at: string | null;
  opened_at: string | null;
  snapshot_label: string | null;
  created_at: string;
}

interface ShowcaseEventRow {
  id: string;
  slug: string;
  title: string;
  category: string;
  starts_at: string;
  ends_at: string;
  status: string;
  outcome_summary: string | null;
  snapshot_phase: string | null;
  snapshot_label: string | null;
}

interface ShowcasePersonaRow {
  id: string;
  handle: string;
  display_name: string;
  bio: string | null;
}

interface AnnualRecordPayload {
  id: string;
  year: number;
  title: string;
  editorial_summary: string | null;
  capsule_id: string | null;
  items: Array<{
    id: string;
    capsule_id: string;
    content_type: string;
    body_text: string | null;
    author: { handle?: string; display_name?: string } | null;
  }>;
}

function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return 'Unscheduled';
  return formatLocal(new Date(iso), 'UTC', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatCategory(cat: string): string {
  return cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default async function ShowcasePage() {
  let capsules: ShowcaseCapsuleRow[] = [];
  let events: ShowcaseEventRow[] = [];
  let personas: ShowcasePersonaRow[] = [];
  let annualRecord: AnnualRecordPayload | null = null;

  try {
    const supabase = await createClient();
    const [capsRes, evRes, profRes, annualRes] = await Promise.all([
      supabase
        .from('capsules')
        .select('id, kind, title, description, status, visibility, sealing_deadline, sealed_at, opens_at, opened_at, snapshot_label, created_at')
        .eq('demo_scope', 'showcase')
        .order('created_at', { ascending: true }),
      supabase
        .from('events')
        .select('id, slug, title, category, starts_at, ends_at, status, outcome_summary, snapshot_phase, snapshot_label')
        .eq('demo_scope', 'showcase')
        .order('starts_at', { ascending: true }),
      supabase
        .from('public_profiles')
        .select('id, handle, display_name, bio')
        .eq('demo_scope', 'showcase')
        .order('handle', { ascending: true }),
      supabase.rpc('get_annual_record', { p_year: 2026 }),
    ]);

    capsules = (capsRes.data ?? []) as ShowcaseCapsuleRow[];
    events = (evRes.data ?? []) as ShowcaseEventRow[];
    personas = (profRes.data ?? []) as ShowcasePersonaRow[];
    if (annualRes.data && typeof annualRes.data === 'object') {
      annualRecord = annualRes.data as AnnualRecordPayload;
    }
  } catch {
    // Render graceful empty states if Supabase environment is unavailable.
  }

  const nonAnnualCapsules = capsules.filter((c) => c.kind !== 'annual');
  const titleCounts = new Map<string, number>();
  for (const c of nonAnnualCapsules) {
    titleCounts.set(c.title, (titleCounts.get(c.title) ?? 0) + 1);
  }
  const pairedCapsules = nonAnnualCapsules.filter((c) => (titleCounts.get(c.title) ?? 0) >= 2);
  const additionalCapsules = nonAnnualCapsules.filter((c) => (titleCounts.get(c.title) ?? 0) < 2);

  const heroMedia = getShowcaseSectionMedia('showcase_hero');
  const annualMedia = getShowcaseSectionMedia('annual_record');

  return (
    <div className="flex flex-col min-h-screen">
      <DemoBanner mode="demo" />

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-8 flex flex-col gap-10">
        {/* Hero Header */}
        <section className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          <div className="md:col-span-7 flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Badge tone="neutral">Read-Only Demonstration</Badge>
              <Badge tone="accent">Seeded Live Data</Badge>
            </div>
            <Heading as="h1" className="text-3xl font-bold tracking-tight">
              Showcase Demo Archive
            </Heading>
            <Text tone="muted" className="text-sm max-w-2xl">
              Explore live seeded demonstrations illustrating {BRAND.productName} across every stage: sealed and opened group capsules, personal reflections, three-phase Event Rooms, and the 2026 Annual Record. Nothing here can be modified.
            </Text>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <LinkButton href="/demo" variant="secondary" icon="chevron-left">
                Back to Demo Hub
              </LinkButton>
              <LinkButton href="/demo" variant="primary" icon="clock">
                Start Interactive Sandbox
              </LinkButton>
            </div>
          </div>

          <div className="md:col-span-5">
            <PhotoCard
              src={heroMedia.src}
              alt={heroMedia.alt}
              aspect="16/9"
              meta={`Photo: ${heroMedia.credit}`}
            />
          </div>
        </section>

        {/* Section 1: Paired Lifecycle Snapshots */}
        <section className="flex flex-col gap-4">
          <div>
            <Heading as="h2" className="text-xl font-semibold">
              Group Capsule Lifecycle Snapshots
            </Heading>
            <Text tone="muted" className="text-sm">
              The same group capsule captured at two pivotal moments: locked before opening and revealed after opening.
            </Text>
          </div>

          {pairedCapsules.length === 0 ? (
            <Card className="p-6 border-border bg-surface">
              <Text tone="muted" className="text-sm">
                No paired showcase snapshots are currently loaded.
              </Text>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {pairedCapsules.map((capsule) => {
                const isOpened = capsule.status === 'OPENED';
                const media = getCapsuleMedia({ id: capsule.id, title: capsule.title, kind: capsule.kind });
                return (
                  <PhotoCard
                    key={capsule.id}
                    src={media.src}
                    alt={media.alt}
                    aspect="16/9"
                    title={capsule.title}
                    caption={capsule.description ?? undefined}
                    meta={`Photo: ${media.credit}`}
                    className="flex flex-col justify-between"
                  >
                    <div className="flex flex-col gap-4 pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone={isOpened ? 'now' : 'accent'}>
                          Snapshot: {capsule.snapshot_label ?? (isOpened ? 'After opening' : 'Before opening')}
                        </Badge>
                        <span className="text-xs font-mono uppercase px-2 py-0.5 rounded-chip bg-surface-alt text-text font-medium">
                          {capsule.status}
                        </span>
                      </div>

                      <div className="p-3 bg-surface-alt rounded-control text-xs space-y-1">
                        <div className="flex justify-between gap-2">
                          <span className="text-text">Visibility:</span>
                          <span className="font-medium text-text">{capsule.visibility}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-text">{isOpened ? 'Opened:' : 'Opens:'}</span>
                          <span className="font-medium text-text">{fmtUtc(capsule.opened_at ?? capsule.opens_at)}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-text">Payloads:</span>
                          <span className="font-medium text-accent-text">
                            {isOpened ? 'Revealed + Then vs Now' : 'Locked (Sealed barrier active)'}
                          </span>
                        </div>
                      </div>

                      <div>
                        <Link
                          href={`/demo/showcase/capsules/${capsule.id}` as Route}
                          className="text-sm font-medium text-accent-text hover:underline inline-flex items-center gap-1"
                        >
                          Inspect &ldquo;{capsule.snapshot_label ?? capsule.status}&rdquo; snapshot →
                        </Link>
                      </div>
                    </div>
                  </PhotoCard>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 2: Additional Showcase Capsules */}
        {additionalCapsules.length > 0 && (
          <section className="flex flex-col gap-4">
            <div>
              <Heading as="h2" className="text-xl font-semibold">
                Additional Community &amp; Personal Capsules
              </Heading>
              <Text tone="muted" className="text-sm">
                Field pacts and personal expectations demonstrating ecological and infrastructure archives.
              </Text>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {additionalCapsules.map((capsule) => {
                const isOpened = capsule.status === 'OPENED';
                const media = getCapsuleMedia({ id: capsule.id, title: capsule.title, kind: capsule.kind });
                return (
                  <PhotoCard
                    key={capsule.id}
                    src={media.src}
                    alt={media.alt}
                    aspect="16/9"
                    title={capsule.title}
                    caption={capsule.description ?? undefined}
                    meta={`Photo: ${media.credit}`}
                  >
                    <div className="flex flex-col gap-3 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge tone={isOpened ? 'now' : 'neutral'}>
                          {capsule.kind === 'personal' ? 'Personal Capsule' : 'Group Capsule'}
                        </Badge>
                        <span className="text-xs font-mono uppercase px-2 py-0.5 rounded-chip bg-surface-alt text-text font-medium">
                          {capsule.status}
                        </span>
                      </div>
                      <Text tone="muted" className="text-xs">
                        {isOpened
                          ? `Opened ${fmtUtc(capsule.opened_at ?? capsule.opens_at)} with full Then-vs-Now presentation.`
                          : `Sealed ${fmtUtc(capsule.sealed_at)}; scheduled to unlock ${fmtUtc(capsule.opens_at)}.`}
                      </Text>
                      <div>
                        <Link
                          href={`/demo/showcase/capsules/${capsule.id}` as Route}
                          className="text-sm font-medium text-accent-text hover:underline inline-flex items-center gap-1"
                        >
                          Inspect capsule →
                        </Link>
                      </div>
                    </div>
                  </PhotoCard>
                );
              })}
            </div>
          </section>
        )}

        {/* Section 3: Showcase Event Rooms */}
        <section className="flex flex-col gap-4">
          <div>
            <Heading as="h2" className="text-xl font-semibold">
              Showcase Event Rooms
            </Heading>
            <Text tone="muted" className="text-sm">
              Shared events captured in all three time-bounded stages: Before expectations, During live experiences, and After reflections.
            </Text>
          </div>

          {events.length === 0 ? (
            <Card className="p-6 border-border bg-surface">
              <Text tone="muted" className="text-sm">
                No showcase Event Rooms available.
              </Text>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {events.map((event) => {
                const media = getEventMedia({ slug: event.slug, title: event.title });
                const phase = event.snapshot_phase ?? 'DURING';
                return (
                  <PhotoCard
                    key={event.id}
                    src={media.src}
                    alt={media.alt}
                    aspect="16/9"
                    title={event.title}
                    caption={event.outcome_summary ?? `${fmtUtc(event.starts_at)} – ${fmtUtc(event.ends_at)}`}
                    meta={`Photo: ${media.credit}`}
                  >
                    <div className="flex flex-col gap-3 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge tone={phase === 'AFTER' ? 'now' : 'accent'}>
                          Phase: {phase}
                        </Badge>
                        <span className="text-xs font-mono px-2 py-0.5 rounded-chip bg-surface-alt text-text">
                          {formatCategory(event.category)}
                        </span>
                      </div>
                      <LinkButton
                        href={`/demo/showcase/events/${event.slug}` as Route}
                        variant="secondary"
                        fullWidth
                      >
                        View Event Room
                      </LinkButton>
                    </div>
                  </PhotoCard>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 4: Featured Demo Personas */}
        {personas.length > 0 && (
          <section className="flex flex-col gap-4">
            <div>
              <Heading as="h2" className="text-xl font-semibold">
                Featured Demo Personas
              </Heading>
              <Text tone="muted" className="text-sm">
                Six fictional contributors across aerospace, marine ecology, and community energy whose records appear in the Showcase and Interactive Sandbox.
              </Text>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {personas.map((persona) => (
                <Card key={persona.id} className="p-4 flex flex-col gap-2 border-border bg-surface">
                  <div className="flex items-center justify-between gap-2">
                    <Heading as="h3" className="text-base font-semibold">
                      {persona.display_name}
                    </Heading>
                    <Badge tone="neutral">Demo Persona</Badge>
                  </div>
                  <Text tone="muted" variant="meta" className="text-xs">
                    @{persona.handle}
                  </Text>
                  {persona.bio && (
                    <Text tone="muted" className="text-xs">
                      {persona.bio}
                    </Text>
                  )}
                </Card>
              ))}
            </div>
          </section>
        )}

        {/* Section 5: 2026 Annual Record */}
        {annualRecord && (
          <section className="flex flex-col gap-4">
            <div>
              <Heading as="h2" className="text-xl font-semibold">
                Annual Archive Highlight
              </Heading>
              <Text tone="muted" className="text-sm">
                Eligible public contributions curated into the yearly public record.
              </Text>
            </div>

            <Card className="p-6 border-border bg-surface grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-5">
                <PhotoCard
                  src={annualMedia.src}
                  alt={annualMedia.alt}
                  aspect="16/9"
                  meta={`Photo: ${annualMedia.credit}`}
                />
              </div>
              <div className="md:col-span-7 flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <Badge tone="now">{annualRecord.year} Annual Record</Badge>
                  <Badge tone="accent">{annualRecord.items?.length ?? 0} Public Contributions</Badge>
                </div>
                <Heading as="h3" className="text-xl font-semibold">
                  {annualRecord.title}
                </Heading>
                {annualRecord.editorial_summary && (
                  <Text tone="muted" className="text-sm">
                    {annualRecord.editorial_summary}
                  </Text>
                )}
                <div className="flex flex-wrap gap-3 pt-1">
                  <LinkButton href={`/annual/${annualRecord.year}` as Route} variant="primary" icon="archive">
                    Open {annualRecord.year} Annual Record
                  </LinkButton>
                  {annualRecord.capsule_id && (
                    <LinkButton
                      href={`/demo/showcase/capsules/${annualRecord.capsule_id}` as Route}
                      variant="secondary"
                    >
                      Inspect Archive Capsule
                    </LinkButton>
                  )}
                </div>
              </div>
            </Card>
          </section>
        )}
      </main>
    </div>
  );
}
