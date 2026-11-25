'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { PageHeader } from '@/components/page/PageHeader';
import { Card } from '@/components/ui/Card';
import { LinkButton } from '@/components/ui/LinkButton';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { Heading, Text } from '@/components/ui/Text';
import { listUserGroupCapsules, type GroupCapsuleListItem } from '@/features/groups/groupApi';
import { listUserInvitations, type UserInvitationItem } from '@/features/invitations/invitationApi';
import { formatLocal } from '@/domain/dates/formatting';

export default function GroupsPage() {
  const [capsules, setCapsules] = useState<GroupCapsuleListItem[]>([]);
  const [invitations, setInvitations] = useState<UserInvitationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      setErrorMsg(null);
      const [capsRes, invRes] = await Promise.all([
        listUserGroupCapsules(),
        listUserInvitations(),
      ]);

      if (!capsRes.ok) {
        setErrorMsg('Failed to load group capsules.');
      } else {
        setCapsules(capsRes.value);
      }

      if (invRes.ok) {
        setInvitations(invRes.value.filter((i) => i.status === 'INVITED'));
      }
      setLoading(false);
    }
    loadData();
  }, []);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <PageHeader
          eyebrow="Groups"
          title="Capsules you keep together."
          description="Group capsules you belong to and invitations awaiting your response."
        />
        <div>
          <LinkButton href="/create/group" icon="plus" variant="primary">
            New group capsule
          </LinkButton>
        </div>
      </div>

      {errorMsg && (
        <Card className="border-danger">
          <Text className="text-danger">{errorMsg}</Text>
        </Card>
      )}

      {/* Invitations Section */}
      {invitations.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Heading as="h2">Pending Invitations</Heading>
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[var(--color-ember)] text-white">
              {invitations.length}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {invitations.map((inv) => (
              <Card key={inv.id} padding="md" className="space-y-3">
                <div className="flex justify-between items-start">
                  <div>
                    <Text className="font-medium">Group Capsule Invitation</Text>
                    <Text tone="muted" className="text-sm">
                      Expires {formatLocal(new Date(inv.expires_at))}
                    </Text>
                  </div>
                  <StatusLabel kind="pending" label="Invited" />
                </div>
                <div className="pt-2 flex justify-end">
                  <LinkButton href={`/invitations/${inv.id}`} variant="secondary">
                    View Contract & Respond
                  </LinkButton>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Capsules Section */}
      <div className="space-y-4">
        <Heading as="h2">Your Group Capsules</Heading>
        {loading ? (
          <div className="p-8 text-center">
            <Text tone="muted">Loading group capsules...</Text>
          </div>
        ) : capsules.length === 0 ? (
          <Card className="text-center space-y-4">
            <Text tone="muted">You don&apos;t have any group capsules yet.</Text>
            <div>
              <LinkButton href="/create/group" icon="plus" variant="secondary">
                Create your first group capsule
              </LinkButton>
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {capsules.map((cap) => (
              <Link key={cap.id} href={`/groups/${cap.id}`} className="block group">
                <Card
                  padding="md"
                  className="space-y-3 transition-colors group-hover:border-[var(--color-teal)]"
                >
                  <div className="flex justify-between items-start">
                    <Heading as="h3" className="group-hover:text-[var(--color-teal)] transition-colors">
                      {cap.title}
                    </Heading>
                    <StatusLabel
                      kind={
                        cap.status === 'SEALED'
                          ? 'sealed'
                          : cap.status === 'OPENED'
                          ? 'opened'
                          : cap.status === 'FILLING'
                          ? 'filling'
                          : 'pending'
                      }
                      label={cap.status}
                    />
                  </div>
                  <div className="space-y-1 text-sm text-[var(--color-secondary-text)]">
                    {cap.sealing_deadline && cap.status !== 'CANCELLED' && (
                      <div>
                        Sealing deadline: {formatLocal(new Date(cap.sealing_deadline))}
                      </div>
                    )}
                    {cap.opens_at && (
                      <div>
                        Opening date: {formatLocal(new Date(cap.opens_at))}
                      </div>
                    )}
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
