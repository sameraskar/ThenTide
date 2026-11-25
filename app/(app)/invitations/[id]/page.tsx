'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { Heading, Text } from '@/components/ui/Text';
import {
  acceptInvitation,
  declineInvitation,
  getInvitationCapsuleOverview,
} from '@/features/invitations/invitationApi';
import type { GroupCapsuleOverview } from '@/features/groups/groupApi';
import type { ContractVersion } from '@/domain/contract/types';
import { printContract } from '@/domain/contract/printer';
import { formatLocal } from '@/domain/dates/formatting';
import { getGroupErrorMessage } from '@/features/groups/errors';
import { messageFor } from '@/lib/errors';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function InvitationDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const router = useRouter();

  const [capsule, setCapsule] = useState<GroupCapsuleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function loadData() {
    setLoading(true);
    setErrorMsg(null);
    const res = await getInvitationCapsuleOverview(id);
    if (!res.ok) {
      setErrorMsg('Failed to load invitation.');
    } else if (!res.value) {
      setErrorMsg('Invitation not found or has expired.');
    } else {
      setCapsule(res.value);
    }
    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, [id]);

  async function handleAccept() {
    if (!capsule?.in_force_contract) return;
    setSubmitting(true);
    setErrorMsg(null);

    const res = await acceptInvitation(id, capsule.in_force_contract.version);
    if (!res.ok) {
      setSubmitting(false);
      setErrorMsg(getGroupErrorMessage(res.error.code, messageFor(res.error.code)));
      await loadData();
      return;
    }

    setSuccessMsg('Invitation accepted! You are now an accepted member.');
    router.push(`/groups/${res.value.capsuleId}`);
  }

  async function handleDecline() {
    if (!confirm('Are you sure you want to decline this invitation?')) return;
    setSubmitting(true);
    setErrorMsg(null);

    const res = await declineInvitation(id);
    if (!res.ok) {
      setSubmitting(false);
      setErrorMsg(getGroupErrorMessage(res.error.code, messageFor(res.error.code)));
      return;
    }

    router.push('/groups');
  }

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Loading invitation...</Text>
      </div>
    );
  }

  if (!capsule) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <Heading as="h2">Invitation Unavailable</Heading>
        <Text tone="muted">{errorMsg ?? 'This invitation is no longer open.'}</Text>
        <div>
          <Link href="/groups" className="text-[var(--color-teal)] hover:underline">
            Back to Groups
          </Link>
        </div>
      </div>
    );
  }

  const inForceContract = capsule.in_force_contract;
  let printedContract = null;

  if (inForceContract) {
    const contractVersion: ContractVersion = {
      schema: 'tt-contract/1',
      version: inForceContract.version,
      fillingPeriod: inForceContract.filling_period,
      sealingDeadline: inForceContract.sealing_deadline,
      openingHorizon: inForceContract.opening_horizon,
      visibility: inForceContract.visibility,
      allowedTypes: inForceContract.allowed_types,
      linkedEventId: inForceContract.linked_event_id,
      earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
    };

    printedContract = printContract(contractVersion, {});
  }

  const invitation = capsule.invitation;

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
      <div>
        <Link
          href="/groups"
          className="text-sm text-[var(--color-secondary-text)] hover:text-[var(--color-teal)] transition-colors inline-block mb-3"
        >
          ← Back to groups
        </Link>
        <PageHeader
          eyebrow="Invitation"
          title="Review the Contract"
          description="Read the complete binding contract before deciding to join."
        />
      </div>

      {errorMsg && (
        <Card className="border-danger">
          <Text className="text-danger">{errorMsg}</Text>
        </Card>
      )}

      {successMsg && (
        <Card className="border-success">
          <Text className="text-success">{successMsg}</Text>
        </Card>
      )}

      {/* Invitation Info */}
      <Card padding="md" className="space-y-3">
        <div className="flex justify-between items-start">
          <div>
            <Heading as="h3">{capsule.title}</Heading>
            {invitation && (
              <Text tone="muted" className="text-sm">
                Invited by @{invitation.inviter_handle} • Expires{' '}
                {formatLocal(new Date(invitation.expires_at))}
              </Text>
            )}
          </div>
          <StatusLabel kind="pending" label="Pending Your Response" />
        </div>
        <Text tone="muted">
          Accepted members: {capsule.member_count} member(s).
        </Text>
      </Card>

      {/* Full Contract Display before Accept/Decline (Req 6.5) */}
      {printedContract && (
        <div className="space-y-4">
          <Heading as="h2">Full Contract Terms (Version {inForceContract?.version})</Heading>
          {printedContract.sections.map((section, idx) => (
            <Card key={idx} padding="md" className="space-y-2">
              <Heading as="h3">{section.title}</Heading>
              <ul className="space-y-1">
                {section.lines.map((line, lIdx) => (
                  <li key={lIdx} className="text-sm text-[var(--color-ink)]">
                    {line}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex justify-between items-center pt-4 border-t border-[var(--color-border)]">
        <Button
          type="button"
          variant="secondary"
          onClick={handleDecline}
          disabled={submitting}
        >
          Decline Invitation
        </Button>
        <Button
          type="button"
          variant="primary"
          onClick={handleAccept}
          loading={submitting}
        >
          Accept Contract & Join
        </Button>
      </div>
    </div>
  );
}
