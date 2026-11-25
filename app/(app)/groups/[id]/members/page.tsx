'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { Heading, Text } from '@/components/ui/Text';
import {
  getGroupCapsuleOverview,
  type GroupCapsuleOverview,
} from '@/features/groups/groupApi';
import { inviteMember } from '@/features/invitations/invitationApi';
import { formatLocal } from '@/domain/dates/formatting';
import { getGroupErrorMessage } from '@/features/groups/errors';
import { messageFor } from '@/lib/errors';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function GroupMembersPage({ params }: PageProps) {
  const { id } = use(params);

  const [capsule, setCapsule] = useState<GroupCapsuleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [inviteHandle, setInviteHandle] = useState('');
  const [inviting, setInviting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function loadData() {
    const res = await getGroupCapsuleOverview(id);
    if (res.ok && res.value) {
      setCapsule(res.value);
    }
    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, [id]);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteHandle.trim()) return;

    setInviting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const res = await inviteMember(id, inviteHandle.trim());
    if (!res.ok) {
      setErrorMsg(getGroupErrorMessage(res.error.code, messageFor(res.error.code)));
    } else {
      setSuccessMsg(`Invitation sent to @${inviteHandle.trim()}!`);
      setInviteHandle('');
      await loadData();
    }
    setInviting(false);
  }

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Loading roster...</Text>
      </div>
    );
  }

  if (!capsule) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Group capsule not found or access denied.</Text>
      </div>
    );
  }

  const isCreator = capsule.is_owner;
  const canInvite = isCreator && capsule.status === 'FILLING';

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
      <div>
        <Link
          href={`/groups/${id}`}
          className="text-sm text-[var(--color-secondary-text)] hover:text-[var(--color-teal)] transition-colors inline-block mb-3"
        >
          ← Back to capsule
        </Link>
        <PageHeader
          eyebrow="Roster"
          title="Members & Invitations"
          description={`Accepted members and invitations for ${capsule.title}.`}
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

      {/* Invite Member Section (for creator while FILLING) */}
      {canInvite && (
        <Card padding="md" className="space-y-4">
          <Heading as="h3">Invite a Member</Heading>
          <Text tone="muted" className="text-sm">
            Invite someone to view the contract and contribute before the sealing deadline.
          </Text>
          <form onSubmit={handleInvite} className="flex gap-3 items-end">
            <div className="flex-1">
              <Field label="Member Handle" hint="e.g. alex_chen">
                <input
                  type="text"
                  value={inviteHandle}
                  onChange={(e) => setInviteHandle(e.target.value)}
                  placeholder="handle without @"
                  className="w-full px-3 py-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-teal)]"
                  required
                />
              </Field>
            </div>
            <Button type="submit" variant="primary" loading={inviting}>
              Send Invitation
            </Button>
          </form>
        </Card>
      )}

      {/* Accepted Members List */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Heading as="h2">Accepted Members ({capsule.member_count})</Heading>
          {capsule.status === 'FILLING' && capsule.member_count < 2 && (
            <span className="text-xs px-2 py-1 rounded bg-[var(--color-muted-surface)] text-[var(--color-ember)] font-medium">
              At least 2 members required to seal
            </span>
          )}
        </div>

        <div className="space-y-3">
          {(capsule.members ?? []).map((m) => (
            <Card key={m.user_id} padding="md" className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[var(--color-muted-surface)] flex items-center justify-center font-bold text-[var(--color-teal)]">
                  {m.display_name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <Text className="font-medium">{m.display_name}</Text>
                    {m.is_creator && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--color-teal)] text-white">
                        Creator
                      </span>
                    )}
                  </div>
                  <Text tone="muted" className="text-sm">@{m.handle}</Text>
                </div>
              </div>
              <div className="text-right text-xs text-[var(--color-secondary-text)]">
                <div>Accepted version {m.accepted_version}</div>
                <div>{formatLocal(new Date(m.accepted_at))}</div>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* Invitations List (Creator only) */}
      {isCreator && capsule.invitations && capsule.invitations.length > 0 && (
        <div className="space-y-4">
          <Heading as="h2">Sent Invitations</Heading>
          <div className="space-y-3">
            {capsule.invitations.map((inv) => (
              <Card key={inv.id} padding="md" className="flex items-center justify-between">
                <div>
                  <Text className="font-medium">{inv.invitee_display_name}</Text>
                  <Text tone="muted" className="text-sm">@{inv.invitee_handle}</Text>
                </div>
                <div className="flex items-center gap-4">
                  <StatusLabel
                    kind={
                      inv.status === 'ACCEPTED'
                        ? 'success'
                        : inv.status === 'DECLINED'
                        ? 'danger'
                        : inv.status === 'EXPIRED'
                        ? 'unavailable'
                        : 'pending'
                    }
                    label={inv.status}
                  />
                  <div className="text-right text-xs text-[var(--color-secondary-text)]">
                    <div>Expires: {formatLocal(new Date(inv.expires_at))}</div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
