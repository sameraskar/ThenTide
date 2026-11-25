import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { PhotoCard } from '@/components/ui/PhotoCard';
import { Icon } from '@/components/ui/Icon';
import { uuidOrNotFound } from '@/features/routing/guards';
import { isUuid } from '@/features/routing/params';
import { pageMetadata, titleParam } from '@/features/seo/metadata';
import { DemoBanner } from '@/features/demo/DemoBanner';
import { getCapsuleMedia } from '@/features/demo/demoMedia';
import { ThenVsNowPresentation } from '@/features/thenNow/ThenVsNowPresentation';
import type { PresentationData } from '@/features/thenNow/thenNowApi';
import { createClient } from '@/lib/supabase/server';
import { formatLocal } from '@/domain/dates/formatting';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: PageProps<'/demo/showcase/capsules/[id]'>): Promise<Metadata> {
  const { id } = await params;
  const valid = isUuid(id);
  return pageMetadata({
    title: valid ? `Showcase capsule ${titleParam(id, 9)}` : 'Showcase capsule',
    description: 'A read-only showcase capsule (demo data).',
    path: valid ? `/demo/showcase/capsules/${id}` : '/demo/showcase',
  });
}

interface CapsuleRow {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  status: string;
  visibility: string;
  filling_window: string;
  opening_horizon: string;
  filling_started_at: string | null;
  sealing_deadline: string | null;
  sealed_at: string | null;
  opens_at: string | null;
  opened_at: string | null;
  in_force_version: number;
  created_at: string;
  snapshot_label: string | null;
}

interface ContractRow {
  version_no: number;
  canonical_text: string;
  canonical_sha256: string;
  opening_horizon: string;
  visibility: string;
}

interface EarlyOpenRequestRow {
  id: string;
  proposed_open_at: string;
  status: string;
  created_at: string;
  expires_at: string;
}

interface EarlyOpenVoteRow {
  request_id: string;
  decision: string;
  voted_at: string;
}

interface PublicCapsuleResult {
  capsule: {
    id: string;
    title: string;
    description: string | null;
    kind: string;
    sealed_at: string | null;
    opens_at: string | null;
  };
  contributions: Array<{
    id: string;
    content_type: string;
    created_at: string;
    body_text: string | null;
    image_description: string | null;
    video_url: string | null;
    author: {
      handle: string | null;
      display_name: string | null;
      avatar_path: string | null;
    } | null;
  }>;
}

function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return 'Not set';
  return formatLocal(new Date(iso), 'UTC');
}

export default async function ShowcaseCapsulePage({ params }: PageProps<'/demo/showcase/capsules/[id]'>) {
  const id = uuidOrNotFound((await params).id);
  const supabase = await createClient();

  const { data: capData, error: capError } = await supabase
    .from('capsules')
    .select(
      'id, kind, title, description, status, visibility, filling_window, opening_horizon, filling_started_at, sealing_deadline, sealed_at, opens_at, opened_at, in_force_version, created_at, snapshot_label',
    )
    .eq('id', id)
    .eq('demo_scope', 'showcase')
    .maybeSingle();

  if (capError || !capData) {
    notFound();
  }

  const capsule = capData as CapsuleRow;
  const isOpened = capsule.status === 'OPENED';
  const snapshotLabel = capsule.snapshot_label ?? (isOpened ? 'After opening' : 'Before opening');

  const [peerRes, contractRes, membersRes, rosterRes] = await Promise.all([
    supabase
      .from('capsules')
      .select('id, status, snapshot_label')
      .eq('demo_scope', 'showcase')
      .eq('title', capsule.title)
      .neq('id', capsule.id)
      .limit(1)
      .maybeSingle(),
    supabase
      .from('capsule_contract_versions')
      .select('version_no, canonical_text, canonical_sha256, opening_horizon, visibility')
      .eq('capsule_id', capsule.id)
      .order('version_no', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('capsule_members')
      .select('capsule_id, accepted_version, accepted_at, is_creator')
      .eq('capsule_id', capsule.id),
    supabase
      .from('capsule_roster_snapshots')
      .select('capsule_id, frozen_at')
      .eq('capsule_id', capsule.id),
  ]);

  const peer = peerRes.data as { id: string; status: string; snapshot_label: string | null } | null;
  const contract = contractRes.data as ContractRow | null;
  const memberCount = membersRes.data?.length ?? 0;
  const rosterCount = rosterRes.data?.length ?? 0;
  const media = getCapsuleMedia({ id: capsule.id, title: capsule.title, kind: capsule.kind });

  // Strict Sealed Barrier:
  // If SEALED, NEVER call get_public_capsule, get_presentation, contribution_payloads, or contribution_reflections.
  let earlyOpenReq: EarlyOpenRequestRow | null = null;
  let earlyOpenVotes: EarlyOpenVoteRow[] = [];
  let publicCapsule: PublicCapsuleResult | null = null;
  let presentations: PresentationData[] = [];

  if (!isOpened) {
    const { data: eorData } = await supabase
      .from('early_open_requests')
      .select('id, proposed_open_at, status, created_at, expires_at')
      .eq('capsule_id', capsule.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (eorData) {
      earlyOpenReq = eorData as EarlyOpenRequestRow;
      const { data: votesData } = await supabase
        .from('early_open_votes')
        .select('request_id, decision, voted_at')
        .eq('request_id', earlyOpenReq.id);
      earlyOpenVotes = (votesData ?? []) as EarlyOpenVoteRow[];
    }
  } else {
    const { data: pubData } = await supabase.rpc('get_public_capsule', { p_capsule_id: capsule.id });
    if (pubData && typeof pubData === 'object') {
      publicCapsule = pubData as PublicCapsuleResult;
      const contribs = publicCapsule.contributions ?? [];
      if (contribs.length > 0) {
        const presResults = await Promise.all(
          contribs.map((c) => supabase.rpc('get_presentation', { p_contribution_id: c.id })),
        );
        for (const r of presResults) {
          if (r.data && typeof r.data === 'object') {
            const candidate = r.data as PresentationData;
            if (
              candidate.known_then?.status === 'ready' ||
              candidate.happened_later?.status === 'ready' ||
              (candidate.different_perspectives?.length ?? 0) > 0 ||
              (candidate.now?.length ?? 0) > 0
            ) {
              presentations.push(candidate);
            }
          }
        }
        // Fallback: if none had generated/seeded presentation sections yet, display the first revealed contribution via ThenVsNowPresentation
        if (presentations.length === 0 && presResults[0]?.data && typeof presResults[0].data === 'object') {
          presentations = [presResults[0].data as PresentationData];
        }
      }
    }
  }

  const presentedIds = new Set(presentations.map((p) => p.contribution_id));
  const extraContributions = (publicCapsule?.contributions ?? []).filter((c) => !presentedIds.has(c.id));

  return (
    <div className="flex flex-col min-h-screen">
      <DemoBanner mode="demo" snapshotLabel={snapshotLabel} />

      <main className="flex-1 max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">Showcase Snapshot</Badge>
              <Badge tone={isOpened ? 'now' : 'accent'}>{capsule.status}</Badge>
              <Badge tone="neutral">{capsule.kind}</Badge>
            </div>
            <Heading as="h1" className="text-2xl sm:text-3xl font-bold tracking-tight">
              {capsule.title}
            </Heading>
            {capsule.description && (
              <Text tone="muted" className="text-sm max-w-2xl">
                {capsule.description}
              </Text>
            )}
            <Text tone="muted" className="text-xs font-mono">
              Capsule ID: {capsule.id}
            </Text>
          </div>

          <LinkButton href="/demo/showcase" variant="secondary" icon="chevron-left">
            Back to Showcase
          </LinkButton>
        </div>

        {/* Cover Photography */}
        <PhotoCard
          src={media.src}
          alt={media.alt}
          aspect="16/9"
          meta={`Photo: ${media.credit}`}
        />

        {/* Contract & Roster Overview */}
        <Card className="p-5 flex flex-col gap-4 border-border bg-surface">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <Heading as="h2" className="text-base font-semibold">
                {capsule.kind === 'group' ? 'Capsule Contract & Roster' : 'Capsule Metadata'}
              </Heading>
              <Text tone="muted" className="text-xs">
                {contract
                  ? `Contract Version ${contract.version_no} (Frozen at sealing)`
                  : `Visibility: ${capsule.visibility} • Opening Horizon: ${capsule.opening_horizon}`}
              </Text>
            </div>
            {rosterCount > 0 && (
              <span className="text-xs font-mono px-2 py-0.5 rounded-chip bg-surface-alt text-text">
                ROSTER FROZEN ({rosterCount})
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-surface-alt rounded-control">
              <span className="text-text font-semibold block mb-0.5">Visibility &amp; Horizon</span>
              <span className="text-text">{capsule.visibility} ({capsule.opening_horizon})</span>
            </div>
            <div className="p-3 bg-surface-alt rounded-control">
              <span className="text-text font-semibold block mb-0.5">
                {capsule.kind === 'group' ? 'Accepted Members' : 'Sealed At'}
              </span>
              <span className="text-text">
                {capsule.kind === 'group' ? `${memberCount} Demo Personas` : fmtUtc(capsule.sealed_at)}
              </span>
            </div>
            <div className="p-3 bg-surface-alt rounded-control">
              <span className="text-text font-semibold block mb-0.5">
                {isOpened ? 'Opened Timestamp' : 'Scheduled Opening'}
              </span>
              <span className="text-text">{fmtUtc(capsule.opened_at ?? capsule.opens_at)}</span>
            </div>
          </div>

          {contract && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-accent-text hover:underline">
                View canonical frozen contract digest (SHA-256: {contract.canonical_sha256.slice(0, 12)}…)
              </summary>
              <pre className="mt-2 p-3 bg-surface-alt rounded-control text-text whitespace-pre-wrap font-mono text-[11px] overflow-x-auto">
                {contract.canonical_text}
              </pre>
            </details>
          )}
        </Card>

        {!isOpened ? (
          /* STRICT SEALED BARRIER VIEW */
          <div className="flex flex-col gap-6">
            <Card className="p-6 border-border bg-surface flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <Icon name="lock" className="text-accent-text" size="sm" />
                <Heading as="h2" className="text-base font-semibold">
                  Sealed Contribution Protection
                </Heading>
              </div>
              <Text tone="muted" className="text-sm">
                This capsule is currently sealed until {fmtUtc(capsule.opens_at)}. Under archive integrity rules, contribution payloads, media descriptions, and reflections remain strictly confidential and are never queried or exposed before opening.
              </Text>
              <div className="p-3 bg-surface-alt rounded-control border border-border text-xs font-mono text-text">
                Sealed barrier verified: contribution payloads withheld while status is {capsule.status}.
              </div>
            </Card>

            {earlyOpenReq && (
              <Card className="p-5 flex flex-col gap-3 border-border bg-surface">
                <div className="flex items-center justify-between gap-2">
                  <Heading as="h3" className="text-sm font-semibold">
                    Early Opening Request
                  </Heading>
                  <Badge tone="accent">{earlyOpenReq.status}</Badge>
                </div>
                <Text tone="muted" className="text-xs">
                  Unanimous approval across all frozen roster members is required to advance opening before the scheduled timestamp.
                </Text>
                <div className="text-xs space-y-1 p-3 bg-surface-alt rounded-control text-text">
                  <div className="flex justify-between">
                    <span>Proposed Opening Date:</span>
                    <span className="font-semibold">{fmtUtc(earlyOpenReq.proposed_open_at)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Votes Recorded:</span>
                    <span className="font-semibold">
                      {earlyOpenVotes.length} of {memberCount || 3} (Requires unanimous {memberCount || 3}/{memberCount || 3})
                    </span>
                  </div>
                </div>
              </Card>
            )}

            {peer && (
              <div className="text-center pt-2">
                <Link
                  href={`/demo/showcase/capsules/${peer.id}` as Route}
                  className="text-sm text-accent-text font-medium hover:underline"
                >
                  View the &ldquo;{peer.snapshot_label ?? peer.status}&rdquo; snapshot of this capsule →
                </Link>
              </div>
            )}
          </div>
        ) : (
          /* OPENED STATE VIEW: Then-vs-Now + Revealed Public Contributions */
          <div className="flex flex-col gap-6">
            {presentations.map((pres) => (
              <Card key={pres.contribution_id} className="border-border bg-surface overflow-hidden">
                <ThenVsNowPresentation
                  presentation={pres}
                  readOnly
                  readOnlyNote="Showcase mode is read-only. Start an Interactive Sandbox from the Demo Hub to simulate voting and fast-forward workflows."
                />
              </Card>
            ))}

            {extraContributions.length > 0 && (
              <Card className="p-6 border-border bg-surface flex flex-col gap-4">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <Heading as="h2" className="text-base font-semibold">
                    Revealed Capsule Contributions ({extraContributions.length})
                  </Heading>
                  <Badge tone="neutral">Demo Data</Badge>
                </div>

                <div className="space-y-3">
                  {extraContributions.map((c) => (
                    <div key={c.id} className="p-4 bg-surface-alt rounded-control border border-border flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-text">
                          {c.author?.display_name ?? 'Demo Contributor'}
                          {c.author?.handle ? ` (@${c.author.handle})` : ''}
                        </span>
                        <span className="font-mono text-text">
                          {c.content_type} • {fmtUtc(c.created_at)}
                        </span>
                      </div>
                      {c.body_text && (
                        <p className="text-sm text-text whitespace-pre-wrap">{c.body_text}</p>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {peer && (
              <div className="text-center pt-2">
                <Link
                  href={`/demo/showcase/capsules/${peer.id}` as Route}
                  className="text-sm text-accent-text font-medium hover:underline"
                >
                  ← View the &ldquo;{peer.snapshot_label ?? peer.status}&rdquo; snapshot of this capsule
                </Link>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
