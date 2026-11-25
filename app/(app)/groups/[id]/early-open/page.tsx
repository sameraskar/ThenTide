'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { LinkButton } from '@/components/ui/LinkButton';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { Heading, Text } from '@/components/ui/Text';
import {
  getGroupCapsuleOverview,
  type GroupCapsuleOverview,
} from '@/features/groups/groupApi';
import {
  createEarlyOpenRequest,
  voteEarlyOpenRequest,
  getEarlyOpenStatus,
  type EarlyOpenStatusData,
} from '@/features/earlyOpen/earlyOpenApi';
import { formatLocal, formatCountdown } from '@/domain/dates/formatting';
import { getEarlyOpenErrorMessage } from '@/features/earlyOpen/errors';
import { messageFor } from '@/lib/errors';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function GroupEarlyOpenPage({ params }: PageProps) {
  const { id } = use(params);

  const [capsule, setCapsule] = useState<GroupCapsuleOverview | null>(null);
  const [statusData, setStatusData] = useState<EarlyOpenStatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  // New Request Form State
  const [proposedDateTime, setProposedDateTime] = useState('');
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Voting State
  const [votingAction, setVotingAction] = useState<'accept' | 'reject' | null>(null);

  async function loadData() {
    setErrorMsg(null);
    const [capRes, statRes] = await Promise.all([
      getGroupCapsuleOverview(id),
      getEarlyOpenStatus(id),
    ]);

    if (!capRes.ok) {
      setErrorMsg('Failed to load group capsule.');
    } else {
      setCapsule(capRes.value);
    }

    if (statRes.ok) {
      setStatusData(statRes.value);
    }
    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, [id]);

  async function handleCreateRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!proposedDateTime) {
      setFormError('Please select a proposed opening date and time.');
      return;
    }

    const proposedDate = new Date(proposedDateTime);
    if (isNaN(proposedDate.getTime())) {
      setFormError('Please enter a valid date and time.');
      return;
    }

    if (proposedDate <= new Date()) {
      setFormError('The proposed opening date must be in the future.');
      return;
    }

    if (capsule?.opens_at && proposedDate >= new Date(capsule.opens_at)) {
      setFormError('The proposed date must be earlier than the current scheduled opening date.');
      return;
    }

    setSubmittingRequest(true);
    setFormError(null);
    setActionSuccessMsg(null);

    const res = await createEarlyOpenRequest(id, proposedDate.toISOString());
    if (!res.ok) {
      const code = res.error.code;
      setFormError(getEarlyOpenErrorMessage(code, messageFor(code)));
    } else {
      setActionSuccessMsg('Early-opening request created successfully. All members may now vote.');
      setProposedDateTime('');
      await loadData();
    }
    setSubmittingRequest(false);
  }

  async function handleVote(decision: 'accept' | 'reject') {
    if (!statusData?.request?.id) return;

    setVotingAction(decision);
    setErrorMsg(null);
    setActionSuccessMsg(null);

    const res = await voteEarlyOpenRequest(statusData.request.id, decision);
    if (!res.ok) {
      const code = res.error.code;
      setErrorMsg(getEarlyOpenErrorMessage(code, messageFor(code)));
    } else {
      setActionSuccessMsg(`Your vote (${decision.toUpperCase()}) has been recorded.`);
      await loadData();
    }
    setVotingAction(null);
  }

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Loading early-opening status...</Text>
      </div>
    );
  }

  if (!capsule) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <Heading as="h2">Capsule Not Found</Heading>
        <Text tone="muted">{errorMsg ?? 'You do not have access to this capsule.'}</Text>
        <div>
          <LinkButton href="/groups" variant="secondary">
            Back to Groups
          </LinkButton>
        </div>
      </div>
    );
  }

  const activeRequest = statusData?.request;
  const isPending = activeRequest?.status === 'PENDING';
  const hasVoted = Boolean(statusData?.user_vote);
  const now = new Date();

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
      {/* Header and Back Link */}
      <div className="space-y-4">
        <div>
          <Link
            href={`/groups/${id}`}
            className="text-sm font-medium text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] transition-colors"
          >
            &larr; Back to {capsule.title}
          </Link>
        </div>
        <PageHeader
          eyebrow="Early Opening"
          title="Open Sooner, Only if Everyone Agrees"
          description={`Coordinate an early unlock for "${capsule.title}". Unanimous consent is required.`}
        />
      </div>

      {/* Prominent Unanimity Notice (Req 7.8) */}
      <Card padding="md" className="border-warning bg-[var(--color-surface-alt)] space-y-2">
        <Heading as="h3">Unanimous Agreement Required</Heading>
        <Text tone="muted">
          Early opening requires the unanimous agreement of all accepted members on the frozen
          Member Roster. A single reject vote or expiry without unanimous acceptance cancels the
          request and retains the original Unlock Day.
        </Text>
      </Card>

      {/* Notification Banner */}
      {actionSuccessMsg && (
        <Card padding="md" className="border-success bg-surface space-y-1">
          <Text className="text-success font-medium">{actionSuccessMsg}</Text>
        </Card>
      )}
      {errorMsg && (
        <Card padding="md" className="border-danger bg-surface space-y-1">
          <Text className="text-danger font-medium">{errorMsg}</Text>
        </Card>
      )}

      {/* Capsule State Check */}
      {capsule.status !== 'SEALED' ? (
        <Card padding="md" className="space-y-3">
          <Heading as="h3">Capsule Not Sealed</Heading>
          <Text tone="muted">
            Early-opening requests can only be initiated and voted upon while a capsule is sealed.
            This capsule is currently in status{' '}
            <strong className="text-[var(--color-ink)]">{capsule.status}</strong>.
          </Text>
        </Card>
      ) : activeRequest ? (
        /* Active or Resolved Request Card */
        <div className="space-y-6">
          <Card padding="md" className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Text tone="muted" className="text-sm">
                  Request Status:
                </Text>
                <StatusLabel
                  kind={
                    activeRequest.status === 'PENDING'
                      ? 'pending'
                      : activeRequest.status === 'APPROVED'
                      ? 'success'
                      : activeRequest.status === 'REJECTED'
                      ? 'danger'
                      : 'unavailable'
                  }
                  label={activeRequest.status}
                />
              </div>
              {isPending && (
                <div className="text-sm">
                  <Text tone="muted">
                    Time Remaining:{' '}
                    <span className="font-semibold text-[var(--color-ink)]">
                      {formatCountdown(new Date(activeRequest.expires_at), now)}
                    </span>
                  </Text>
                </div>
              )}
            </div>

            {/* Date Comparison (Req 7.27, 7.29) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-md bg-[var(--color-surface-alt)]">
              <div className="space-y-1">
                <Text tone="muted" className="text-xs uppercase font-medium">
                  Current Scheduled Unlock Day
                </Text>
                <Text className="font-semibold text-base">
                  {capsule.opens_at ? formatLocal(new Date(capsule.opens_at)) : 'Scheduled date'}
                </Text>
              </div>
              <div className="space-y-1">
                <Text tone="muted" className="text-xs uppercase font-medium">
                  Proposed Early Unlock Day
                </Text>
                <Text className="font-semibold text-base text-[var(--color-accent)]">
                  {formatLocal(new Date(activeRequest.proposed_open_at))}
                </Text>
              </div>
            </div>

            {/* Request Meta */}
            <div className="space-y-1 text-sm">
              <Text tone="muted">
                Initiated by{' '}
                <span className="font-medium text-[var(--color-ink)]">
                  {activeRequest.requested_by_name || `@${activeRequest.requested_by_handle}`}
                </span>{' '}
                on {formatLocal(new Date(activeRequest.created_at))}.
              </Text>
              {activeRequest.expires_at && (
                <Text tone="muted">
                  Deadline for all votes: {formatLocal(new Date(activeRequest.expires_at))}.
                </Text>
              )}
            </div>

            {/* Coordination Progress (Req 7.21, 7.22 - Vote choices hidden prior to resolution) */}
            {statusData?.votes_summary && (
              <div className="p-3 rounded-md border border-[var(--color-border)] space-y-1">
                <div className="flex justify-between text-sm">
                  <Text tone="muted">Roster Participation</Text>
                  {isPending ? (
                    <Text className="font-medium">
                      {statusData.votes_summary.unvoted_count ?? statusData.unvoted_members?.length ?? 0} of{' '}
                      {statusData.votes_summary.total_roster} vote(s) outstanding
                    </Text>
                  ) : (
                    <Text className="font-medium">
                      Voting Concluded ({statusData.votes_summary.total_roster} roster members)
                    </Text>
                  )}
                </div>
                {isPending && (
                  <Text tone="muted" className="text-xs">
                    Individual accept and reject decisions remain private until voting concludes.
                  </Text>
                )}
              </div>
            )}

            {/* Voting Actions Section (Req 7.23, 7.24, 7.25) */}
            {isPending && (
              <div className="pt-2 border-t border-[var(--color-border)] space-y-4">
                <Heading as="h3">Your Vote</Heading>
                {hasVoted ? (
                  /* Req 7.25: Replace voting buttons with confirmation */
                  <div className="p-4 rounded-md bg-[var(--color-surface-alt)] flex items-center justify-between">
                    <Text className="font-medium">
                      Your vote has been recorded:{' '}
                      <strong className="uppercase">
                        {statusData?.user_vote}
                      </strong>
                    </Text>
                    <StatusLabel kind="success" label="Recorded" />
                  </div>
                ) : capsule.is_member ? (
                  <div className="space-y-2">
                    <Text tone="muted" className="text-sm">
                      Cast your decision below. Note: if you initiated this request, you still must
                      explicitly vote Accept.
                    </Text>
                    <div className="flex flex-wrap gap-3">
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => handleVote('accept')}
                        loading={votingAction === 'accept'}
                        disabled={votingAction !== null}
                      >
                        Accept Early Opening
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => handleVote('reject')}
                        loading={votingAction === 'reject'}
                        disabled={votingAction !== null}
                      >
                        Reject Early Opening
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Text tone="muted" className="text-sm">
                    Only accepted members on the frozen roster are eligible to vote.
                  </Text>
                )}
              </div>
            )}

            {/* Resolved Status Details */}
            {activeRequest.status === 'APPROVED' && (
              <div className="p-4 rounded-md bg-[var(--color-surface-alt)] border border-success space-y-1">
                <Heading as="h3">Request Unanimously Approved</Heading>
                <Text tone="muted">
                  All accepted members agreed! The capsule opening date has been advanced to{' '}
                  <strong className="text-[var(--color-ink)]">
                    {formatLocal(new Date(activeRequest.proposed_open_at))}
                  </strong>
                  .
                </Text>
              </div>
            )}

            {activeRequest.status === 'REJECTED' && (
              <div className="p-4 rounded-md bg-[var(--color-surface-alt)] border border-danger space-y-1">
                <Heading as="h3">Request Rejected</Heading>
                <Text tone="muted">
                  The early-opening request was rejected. The capsule remains scheduled to open on{' '}
                  <strong className="text-[var(--color-ink)]">
                    {capsule.opens_at ? formatLocal(new Date(capsule.opens_at)) : 'Scheduled date'}
                  </strong>
                  .
                </Text>
              </div>
            )}

            {activeRequest.status === 'EXPIRED' && (
              <div className="p-4 rounded-md bg-[var(--color-surface-alt)] space-y-1">
                <Heading as="h3">Request Expired</Heading>
                <Text tone="muted">
                  The voting period expired before reaching unanimous agreement. The capsule
                  retains its original scheduled opening date.
                </Text>
              </div>
            )}
          </Card>

          {/* Unvoted Members List (Req 7.21, 7.22) */}
          {isPending && statusData?.unvoted_members && statusData.unvoted_members.length > 0 && (
            <Card padding="md" className="space-y-4">
              <Heading as="h3">Awaiting Votes ({statusData.unvoted_members.length})</Heading>
              <Text tone="muted" className="text-sm">
                The following members have not yet cast their vote. Individual choices remain private
                until voting concludes.
              </Text>
              <ul className="divide-y divide-[var(--color-border)]">
                {statusData.unvoted_members.map((member) => (
                  <li key={member.user_id} className="py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-medium text-sm text-[var(--color-ink)]">
                        {member.display_name}
                      </span>
                      <span className="ms-2 text-xs text-[var(--color-ink-muted)]">
                        @{member.handle}
                      </span>
                    </div>
                    <StatusLabel kind="pending" label="Awaiting vote" />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Allow submitting a new request if the previous one is closed/resolved */}
          {!isPending && capsule.is_member && (
            <Card padding="md" className="space-y-4">
              <Heading as="h3">Propose a New Early-Opening Date</Heading>
              <Text tone="muted" className="text-sm">
                The previous request is closed. As a roster member, you may propose a new early
                opening date.
              </Text>
              <form onSubmit={handleCreateRequest} className="space-y-4">
                <Field
                  label="Proposed Opening Date & Time"
                  type="datetime-local"
                  required
                  value={proposedDateTime}
                  onChange={(e) => setProposedDateTime(e.target.value)}
                  hint="Must be in the future and earlier than the scheduled Unlock Day."
                  error={formError}
                />
                <div>
                  <Button type="submit" variant="primary" loading={submittingRequest}>
                    Submit New Request
                  </Button>
                </div>
              </form>
            </Card>
          )}
        </div>
      ) : (
        /* No Request Currently Exists - Form to Propose One */
        <Card padding="md" className="space-y-6">
          <div className="space-y-2">
            <Heading as="h3">Propose Early Opening</Heading>
            <Text tone="muted" className="text-sm">
              Currently, this capsule will open on{' '}
              <strong className="text-[var(--color-ink)]">
                {capsule.opens_at ? formatLocal(new Date(capsule.opens_at)) : 'the scheduled date'}
              </strong>
              . You may propose an earlier date for all members to vote on.
            </Text>
          </div>

          {capsule.is_member ? (
            <form onSubmit={handleCreateRequest} className="space-y-4">
              <Field
                label="Proposed Opening Date & Time"
                type="datetime-local"
                required
                value={proposedDateTime}
                onChange={(e) => setProposedDateTime(e.target.value)}
                hint="Must be in the future and earlier than the scheduled Unlock Day."
                error={formError}
              />
              <div>
                <Button type="submit" variant="primary" loading={submittingRequest}>
                  Propose Early Opening
                </Button>
              </div>
            </form>
          ) : (
            <Text tone="muted" className="text-sm">
              Only accepted members on the frozen roster may propose early opening.
            </Text>
          )}
        </Card>
      )}
    </div>
  );
}
