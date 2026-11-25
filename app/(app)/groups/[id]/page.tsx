'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LinkButton } from '@/components/ui/LinkButton';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { Heading, Text } from '@/components/ui/Text';
import {
  getGroupCapsuleOverview,
  type GroupCapsuleOverview,
} from '@/features/groups/groupApi';
import { cancelCapsule } from '@/features/capsules/capsuleApi';
import { formatLocal } from '@/domain/dates/formatting';
import { getGroupErrorMessage } from '@/features/groups/errors';
import { messageFor } from '@/lib/errors';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function GroupDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const router = useRouter();

  const [capsule, setCapsule] = useState<GroupCapsuleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setErrorMsg(null);
      const res = await getGroupCapsuleOverview(id);
      if (!res.ok) {
        setErrorMsg('Failed to load group capsule.');
      } else if (!res.value) {
        setErrorMsg('Group capsule not found or access denied.');
      } else {
        setCapsule(res.value);
      }
      setLoading(false);
    }
    load();
  }, [id]);

  async function handleCancel() {
    if (!confirm('Are you sure you want to cancel this group capsule? This action cannot be undone.')) {
      return;
    }

    setCancelling(true);
    setErrorMsg(null);
    const res = await cancelCapsule(id);
    if (!res.ok) {
      setCancelling(false);
      setErrorMsg(getGroupErrorMessage(res.error.code, messageFor(res.error.code)));
      return;
    }
    router.refresh();
    const updated = await getGroupCapsuleOverview(id);
    if (updated.ok && updated.value) setCapsule(updated.value);
    setCancelling(false);
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Loading group capsule details...</Text>
      </div>
    );
  }

  if (!capsule) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center space-y-4">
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

  const isCreator = capsule.is_owner;
  const canCancel = isCreator && (capsule.status === 'DRAFT' || capsule.status === 'FILLING');

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-8">
      {/* Header */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusLabel
            kind={
              capsule.status === 'SEALED'
                ? 'sealed'
                : capsule.status === 'OPENED'
                ? 'opened'
                : capsule.status === 'FILLING'
                ? 'filling'
                : capsule.status === 'CANCELLED'
                ? 'danger'
                : 'pending'
            }
            label={capsule.status}
          />
          {canCancel && (
            <Button
              type="button"
              variant="secondary"
              onClick={handleCancel}
              loading={cancelling}
            >
              Cancel Capsule
            </Button>
          )}
        </div>

        <PageHeader
          eyebrow="Group Capsule"
          title={capsule.title}
          description={capsule.description || 'A capsule kept together by its members.'}
        />
      </div>

      {errorMsg && (
        <Card className="border-danger">
          <Text className="text-danger">{errorMsg}</Text>
        </Card>
      )}

      {/* Status Notice */}
      {capsule.status === 'SEALED' && (
        <Card padding="md" className="bg-[var(--color-muted-surface)] space-y-3">
          <Heading as="h3">Capsule Sealed</Heading>
          <Text tone="muted">
            This capsule sealed at{' '}
            {capsule.sealed_at ? formatLocal(new Date(capsule.sealed_at)) : 'the deadline'}.
            Contents are locked and unreadable until the opening date:{' '}
            <strong className="text-[var(--color-ink)]">
              {capsule.opens_at ? formatLocal(new Date(capsule.opens_at)) : 'Scheduled date'}
            </strong>
            .
          </Text>
          <div className="pt-2">
            <LinkButton href={`/groups/${id}/early-open`} variant="secondary">
              Early-Opening Request & Voting
            </LinkButton>
          </div>
        </Card>
      )}

      {capsule.status === 'CANCELLED' && (
        <Card className="border-danger space-y-2">
          <Heading as="h3">Capsule Cancelled</Heading>
          <Text tone="muted">
            This capsule was cancelled. Existing contributions are preserved read-only for their authors.
          </Text>
        </Card>
      )}

      {/* Grid of sections */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Contract Card */}
        <Card padding="md" className="space-y-4">
          <Heading as="h3">Contract</Heading>
          <div className="space-y-2 text-sm">
            <div>
              <Text tone="muted">In-force Version:</Text>
              <Text className="font-medium">Version {capsule.in_force_version ?? 1}</Text>
            </div>
            <div>
              <Text tone="muted">Sealing Deadline:</Text>
              <Text className="font-medium">
                {capsule.status === 'CANCELLED'
                  ? 'Cancelled'
                  : capsule.sealing_deadline
                  ? formatLocal(new Date(capsule.sealing_deadline))
                  : 'Pending confirmation'}
              </Text>
            </div>
            <div>
              <Text tone="muted">Visibility:</Text>
              <Text className="font-medium">{capsule.visibility}</Text>
            </div>
          </div>
          <div className="pt-2">
            <LinkButton href={`/groups/${id}/contract`} variant="secondary" fullWidth>
              View Full Contract
            </LinkButton>
          </div>
        </Card>

        {/* Members Card */}
        <Card padding="md" className="space-y-4">
          <Heading as="h3">Roster</Heading>
          <div className="space-y-2 text-sm">
            <div>
              <Text tone="muted">Accepted Members:</Text>
              <Text className="font-medium">{capsule.member_count} member(s)</Text>
            </div>
            <Text tone="muted" className="text-sm">
              {capsule.status === 'FILLING'
                ? 'Requires at least 2 members at the deadline to seal.'
                : 'Roster is frozen.'}
            </Text>
          </div>
          <div className="pt-2">
            <LinkButton href={`/groups/${id}/members`} variant="secondary" fullWidth>
              View Roster & Invites
            </LinkButton>
          </div>
        </Card>

        {/* Contents Card */}
        <Card padding="md" className="space-y-4">
          <Heading as="h3">Contributions</Heading>
          <div className="space-y-2 text-sm">
            <div>
              <Text tone="muted">Entries preserved:</Text>
              <Text className="font-medium">{capsule.contribution_count} items</Text>
            </div>
            <div>
              <Text tone="muted">Photos attached:</Text>
              <Text className="font-medium">{capsule.photo_count} photos</Text>
            </div>
          </div>
          <div className="pt-2">
            <LinkButton href={`/groups/${id}/contents`} variant="secondary" fullWidth>
              {capsule.status === 'FILLING' ? 'View & Add Content' : 'View Contents'}
            </LinkButton>
          </div>
        </Card>
      </div>
    </div>
  );
}
