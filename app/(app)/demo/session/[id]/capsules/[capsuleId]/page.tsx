import type { Metadata, Route } from 'next';
import { notFound } from 'next/navigation';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { PhotoCard } from '@/components/ui/PhotoCard';
import { Icon } from '@/components/ui/Icon';
import { requireSession } from '@/features/auth/requireSession';
import { uuidOrNotFound } from '@/features/routing/guards';
import { getCapsuleMedia } from '@/features/demo/demoMedia';
import { ThenVsNowPresentation } from '@/features/thenNow/ThenVsNowPresentation';
import type { PresentationData } from '@/features/thenNow/thenNowApi';
import { createClient } from '@/lib/supabase/server';
import { formatCountdown, formatLocal } from '@/domain/dates/formatting';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sandbox Capsule' };

interface SessionPayload {
  sandbox?: { id: string; clock_at: string; created_at: string; expires_at: string };
  capsules?: Array<{
    id: string;
    kind: string;
    title: string;
    status: string;
    sealing_deadline: string | null;
    opens_at: string | null;
  }>;
  invitations?: Array<{
    id: string;
    capsule_id: string;
    invitee_id: string;
    invitee_name?: string | null;
    status: string;
  }>;
  early_open_requests?: Array<{
    id: string;
    capsule_id: string;
    proposed_open_at: string;
    status: string;
    pending_persona_voter_ids?: string[] | null;
  }>;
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
}

interface ContractRow {
  version_no: number;
  canonical_text: string;
  canonical_sha256: string;
}

interface MemberRow {
  user_id: string;
  accepted_version: number;
  accepted_at: string;
  is_creator: boolean;
}

interface ProfileRow {
  id: string;
  handle: string;
  display_name: string;
}

interface ContributionRow {
  id: string;
  author_id: string | null;
  content_type: string;
  created_at: string;
}

interface PayloadRow {
  contribution_id: string;
  body_text: string | null;
  video_url: string | null;
  updated_at: string | null;
}

function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return 'Not set';
  return formatLocal(new Date(iso), 'UTC');
}

export default async function DemoSessionCapsulePage({
  params,
}: PageProps<'/demo/session/[id]/capsules/[capsuleId]'>) {
  await requireSession();
  const { id, capsuleId } = await params;
  const sId = uuidOrNotFound(id);
  const capId = uuidOrNotFound(capsuleId);

  const supabase = await createClient();
  const [sessionRes, userRes] = await Promise.all([
    supabase.rpc('get_demo_session', { p_sandbox_id: sId }),
    supabase.auth.getUser(),
  ]);

  const sessionData = sessionRes.data as SessionPayload | null;
  if (sessionRes.error || !sessionData?.sandbox) {
    notFound();
  }

  const capSummary = sessionData.capsules?.find((c) => c.id === capId);
  if (!capSummary) {
    notFound();
  }

  const currentUser = userRes.data?.user;
  const isFullUser = Boolean(currentUser && currentUser.is_anonymous === false);
  const clockAt = sessionData.sandbox.clock_at;
  const effectiveStatus = capSummary.status;
  const effectiveOpensAt = capSummary.opens_at;

  const [capRes, contractRes, membersRes, eorVotesRes] = await Promise.all([
    supabase
      .from('capsules')
      .select(
        'id, kind, title, description, status, visibility, filling_window, opening_horizon, filling_started_at, sealing_deadline, sealed_at, opens_at, opened_at, in_force_version, created_at',
      )
      .eq('id', capId)
      .maybeSingle(),
    supabase
      .from('capsule_contract_versions')
      .select('version_no, canonical_text, canonical_sha256')
      .eq('capsule_id', capId)
      .order('version_no', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('capsule_members')
      .select('user_id, accepted_version, accepted_at, is_creator')
      .eq('capsule_id', capId),
    supabase
      .from('early_open_votes')
      .select('request_id, voter_id, decision, voted_at')
      .eq('capsule_id', capId),
  ]);

  const capsule = capRes.data as CapsuleRow | null;
  if (!capsule) {
    notFound();
  }

  const contract = contractRes.data as ContractRow | null;
  const members = (membersRes.data ?? []) as MemberRow[];
  const capsuleInvitations = (sessionData.invitations ?? []).filter((inv) => inv.capsule_id === capId);
  const capsuleRequests = (sessionData.early_open_requests ?? []).filter((req) => req.capsule_id === capId);
  const votes = (eorVotesRes.data ?? []) as Array<{ request_id: string; voter_id: string; decision: string; voted_at: string }>;

  const memberIds = members.map((m) => m.user_id).filter(Boolean);
  const profileMap = new Map<string, ProfileRow>();

  // STRICT SEALED BARRIER:
  // If effectiveStatus === 'SEALED', NEVER query contribution_payloads, get_presentation, or reflections.
  let contributions: ContributionRow[] = [];
  const payloadMap = new Map<string, PayloadRow>();
  let presentations: PresentationData[] = [];

  if (effectiveStatus === 'FILLING' || effectiveStatus === 'OPENED') {
    const { data: contribData } = await supabase
      .from('capsule_contributions')
      .select('id, author_id, content_type, created_at')
      .eq('capsule_id', capId)
      .order('created_at', { ascending: true });

    contributions = (contribData ?? []) as ContributionRow[];
    const contribIds = contributions.map((c) => c.id);

    if (contribIds.length > 0) {
      const { data: payloadsData } = await supabase
        .from('contribution_payloads')
        .select('contribution_id, body_text, video_url, updated_at')
        .in('contribution_id', contribIds);

      for (const p of (payloadsData ?? []) as PayloadRow[]) {
        payloadMap.set(p.contribution_id, p);
      }

      if (effectiveStatus === 'OPENED') {
        const presResults = await Promise.all(
          contribIds.map((cId) => supabase.rpc('get_presentation', { p_contribution_id: cId })),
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
        if (presentations.length === 0 && presResults[0]?.data && typeof presResults[0].data === 'object') {
          presentations = [presResults[0].data as PresentationData];
        }
      }
    }
  }

  const allProfileIds = [
    ...new Set([
      ...memberIds,
      ...contributions.map((c) => c.author_id).filter((x): x is string => Boolean(x)),
    ]),
  ];

  if (allProfileIds.length > 0) {
    const { data: profilesData } = await supabase
      .from('public_profiles')
      .select('id, handle, display_name')
      .in('id', allProfileIds);
    for (const p of (profilesData ?? []) as ProfileRow[]) {
      profileMap.set(p.id, p);
    }
  }

  const labelForMember = (userId: string) => {
    if (currentUser?.id && userId === currentUser.id) return 'You (Sandbox Operator)';
    const prof = profileMap.get(userId);
    return prof ? `${prof.display_name} (@${prof.handle})` : 'Demo Participant';
  };

  const media = getCapsuleMedia({ id: capsule.id, title: capsule.title, kind: capsule.kind });
  const presentedIds = new Set(presentations.map((p) => p.contribution_id));
  const extraOpenedContributions = contributions.filter((c) => !presentedIds.has(c.id));

  return (
    <main className="max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">Simulation Sandbox</Badge>
            <Badge tone={effectiveStatus === 'OPENED' ? 'now' : 'neutral'}>{effectiveStatus}</Badge>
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

      {/* Sandbox Capsule Contract & Rules */}
      <Card className="p-5 flex flex-col gap-4 border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <Heading as="h2" className="text-sm font-semibold">
              Sandbox Capsule Contract &amp; Rules
            </Heading>
            <Text tone="muted" className="text-xs">
              Evaluated against your Sandbox Demo Clock ({fmtUtc(clockAt)})
            </Text>
          </div>
          <span className="text-xs font-mono text-text">
            {capsule.visibility} • {capsule.opening_horizon}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold text-text block mb-0.5">
              {effectiveStatus === 'FILLING' ? 'Sealing Deadline' : 'Opening Timestamp'}
            </span>
            <span className="text-text">
              {effectiveStatus === 'FILLING' ? fmtUtc(capsule.sealing_deadline) : fmtUtc(effectiveOpensAt)}
            </span>
          </div>
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold text-text block mb-0.5">Time Remaining (Demo Clock)</span>
            <span className="text-text">
              {effectiveStatus === 'SEALED' && effectiveOpensAt
                ? formatCountdown(new Date(effectiveOpensAt), new Date(clockAt))
                : effectiveStatus === 'FILLING' && capsule.sealing_deadline
                  ? formatCountdown(new Date(capsule.sealing_deadline), new Date(clockAt))
                  : 'Opened'}
            </span>
          </div>
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="font-semibold text-text block mb-0.5">Media Upload Policy</span>
            <span className="font-semibold text-accent-text">Uploads disabled in demo</span>
          </div>
        </div>

        {members.length > 0 && (
          <div className="flex flex-col gap-1.5 text-xs">
            <span className="font-semibold text-text">Members ({members.length}):</span>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => (
                <span key={m.user_id} className="px-2 py-1 rounded-chip bg-surface-alt text-text">
                  {labelForMember(m.user_id)}
                  {m.is_creator ? ' • Creator' : ''}
                </span>
              ))}
            </div>
          </div>
        )}

        {contract && (
          <details className="text-xs">
            <summary className="cursor-pointer font-medium text-accent-text hover:underline">
              View contract version {contract.version_no} (SHA-256: {contract.canonical_sha256.slice(0, 12)}…)
            </summary>
            <pre className="mt-2 p-3 bg-surface-alt rounded-control text-text whitespace-pre-wrap font-mono text-[11px] overflow-x-auto">
              {contract.canonical_text}
            </pre>
          </details>
        )}
      </Card>

      {/* STATE 1: SEALED (Strict Sealed Barrier) */}
      {effectiveStatus === 'SEALED' && (
        <div className="flex flex-col gap-6">
          <Card className="p-6 border-border bg-surface flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Icon name="lock" className="text-accent-text" size="sm" />
              <Heading as="h2" className="text-base font-semibold">
                Sealed Until Opening Timestamp
              </Heading>
            </div>
            <Text tone="muted" className="text-sm">
              Payloads inside this sandbox capsule remain strictly sealed while the Demo Clock is before {fmtUtc(effectiveOpensAt)}. Use the Fast-Forward controls in the top bar (or approve an early-open vote from the session workspace) to unlock the Then-vs-Now presentation.
            </Text>
            <div className="p-3 bg-surface-alt rounded-control border border-border text-xs font-mono text-text">
              Sealed barrier enforced on Demo Clock: zero payloads read prior to opening.
            </div>
          </Card>

          {capsuleRequests.map((req) => (
            <Card key={req.id} className="p-5 border-border bg-surface flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <Heading as="h3" className="text-sm font-semibold">
                  Pending Early Opening Request
                </Heading>
                <Badge tone="accent">{req.status}</Badge>
              </div>
              <Text tone="muted" className="text-xs">
                Proposed early opening date: <strong className="text-text">{fmtUtc(req.proposed_open_at)}</strong>. Unanimous approval across {members.length} members is required ({votes.length} vote{votes.length === 1 ? '' : 's'} recorded so far). Simulate the remaining persona vote on the session dashboard.
              </Text>
              <div>
                <LinkButton href={`/demo/session/${sId}` as Route} variant="secondary" icon="chevron-left">
                  Return to Session to Simulate Votes
                </LinkButton>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* STATE 2: FILLING */}
      {effectiveStatus === 'FILLING' && (
        <div className="flex flex-col gap-6">
          <Card className="p-6 border-border bg-surface flex flex-col gap-4">
            <Heading as="h2" className="text-base font-semibold">
              Filling Phase Contributions ({contributions.length})
            </Heading>
            <Text tone="muted" className="text-sm">
              Members can review current drafts until sealing at {fmtUtc(capsule.sealing_deadline)}. Media uploads are disabled in demo mode.
            </Text>

            {contributions.length === 0 ? (
              <Text tone="muted" className="text-xs">No contributions recorded yet.</Text>
            ) : (
              <div className="space-y-3">
                {contributions.map((c) => {
                  const payload = payloadMap.get(c.id);
                  return (
                    <div key={c.id} className="p-4 bg-surface-alt rounded-control border border-border flex flex-col gap-2">
                      <div className="flex items-center justify-between text-xs text-text">
                        <span className="font-semibold">
                          {c.author_id ? labelForMember(c.author_id) : 'Participant'}
                        </span>
                        <span className="font-mono">
                          {c.content_type} • {fmtUtc(c.created_at)}
                        </span>
                      </div>
                      {payload?.body_text && (
                        <p className="text-sm text-text whitespace-pre-wrap">{payload.body_text}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {capsuleInvitations.length > 0 && (
              <div className="pt-3 border-t border-border flex flex-col gap-2">
                <Text className="text-xs font-semibold">
                  Pending Invitations ({capsuleInvitations.length})
                </Text>
                <div className="flex flex-wrap gap-2">
                  {capsuleInvitations.map((inv) => (
                    <Badge key={inv.id} tone="neutral">
                      {inv.invitee_name ?? 'Demo Persona'} ({inv.status})
                    </Badge>
                  ))}
                </div>
                <Text tone="muted" className="text-xs">
                  Return to the Sandbox Workspace to simulate persona invitation acceptances.
                </Text>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* STATE 3: OPENED */}
      {effectiveStatus === 'OPENED' && (
        <div className="flex flex-col gap-6">
          {presentations.map((pres) => (
            <Card key={pres.contribution_id} className="border-border bg-surface overflow-hidden">
              <ThenVsNowPresentation
                presentation={pres}
                readOnly={!isFullUser}
                readOnlyNote="Trial guest sessions inspect sandbox presentations in read-only mode. Sign in with a registered account to post reflections."
              />
            </Card>
          ))}

          {extraOpenedContributions.length > 0 && (
            <Card className="p-6 border-border bg-surface flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <Heading as="h2" className="text-base font-semibold">
                  Revealed Capsule Contributions ({extraOpenedContributions.length})
                </Heading>
                <Badge tone="now">Opened</Badge>
              </div>
              <div className="space-y-3">
                {extraOpenedContributions.map((c) => {
                  const payload = payloadMap.get(c.id);
                  return (
                    <div key={c.id} className="p-4 bg-surface-alt rounded-control border border-border flex flex-col gap-2">
                      <div className="flex items-center justify-between text-xs text-text">
                        <span className="font-semibold">
                          {c.author_id ? labelForMember(c.author_id) : 'Participant'}
                        </span>
                        <span className="font-mono">
                          {c.content_type} • {fmtUtc(c.created_at)}
                        </span>
                      </div>
                      {payload?.body_text && (
                        <p className="text-sm text-text whitespace-pre-wrap">{payload.body_text}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      )}
    </main>
  );
}
