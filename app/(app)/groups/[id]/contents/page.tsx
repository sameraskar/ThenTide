'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Heading, Text } from '@/components/ui/Text';
import {
  getGroupCapsuleOverview,
  type GroupCapsuleOverview,
} from '@/features/groups/groupApi';
import { addContribution } from '@/features/capsules/capsuleApi';
import type { ContributionType } from '@/domain/contract/types';
import { formatLocal } from '@/domain/dates/formatting';
import { getGroupErrorMessage } from '@/features/groups/errors';
import { messageFor } from '@/lib/errors';

interface PageProps {
  params: Promise<{ id: string }>;
}

const CONTENT_TYPE_LABELS: Record<ContributionType, string> = {
  text: 'TEXT ENTRY',
  prediction: 'EXPECTATION',
  photo: 'PHOTO',
  source_link: 'SOURCE LINK',
  video_link: 'VIDEO LINK',
};

export default function GroupContentsPage({ params }: PageProps) {
  const { id } = use(params);

  const [capsule, setCapsule] = useState<GroupCapsuleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [contentType, setContentType] = useState<ContributionType>('text');
  const [bodyText, setBodyText] = useState('');
  const [predictionText, setPredictionText] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function loadData() {
    const res = await getGroupCapsuleOverview(id);
    if (res.ok && res.value) {
      setCapsule(res.value);
      if (res.value.in_force_contract?.allowed_types?.length) {
        setContentType(res.value.in_force_contract.allowed_types[0]!);
      }
    }
    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, [id]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAdding(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const res = await addContribution({
      capsuleId: id,
      type: contentType,
      text: contentType === 'text' ? bodyText.trim() : undefined,
      predictionText: contentType === 'prediction' ? predictionText.trim() : undefined,
      videoUrl: contentType === 'video_link' ? videoUrl.trim() : undefined,
    });

    if (!res.ok) {
      setErrorMsg(getGroupErrorMessage(res.error.code, messageFor(res.error.code)));
    } else {
      setSuccessMsg('Contribution added to group capsule!');
      setBodyText('');
      setPredictionText('');
      setVideoUrl('');
      await loadData();
    }
    setAdding(false);
  }

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Loading contributions...</Text>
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

  const isSealed = capsule.status === 'SEALED';
  const isOpened = capsule.status === 'OPENED';
  const isFilling = capsule.status === 'FILLING';
  const allowedTypes = capsule.in_force_contract?.allowed_types ?? ['text'];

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
          eyebrow="Contributions"
          title="Group Contents"
          description={`Preserved entries for ${capsule.title}.`}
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

      {/* Sealed barrier notice (Req 3.12, 3.20) */}
      {isSealed && (
        <Card padding="md" className="text-center space-y-3 bg-[var(--color-surface)] border-[var(--color-border)]">
          <Heading as="h3">Contents Time-Locked</Heading>
          <Text tone="muted">
            This capsule is sealed. In accordance with the contract, all member contributions are locked and unreadable by anyone until the opening date.
          </Text>
          <div className="pt-2 text-sm text-[var(--color-ink)] font-mono">
            Opens at: {capsule.opens_at ? formatLocal(new Date(capsule.opens_at)) : 'Scheduled date'}
          </div>
        </Card>
      )}

      {/* Adding contribution while FILLING */}
      {isFilling && (
        <Card padding="md" className="space-y-4">
          <Heading as="h3">Add a Contribution</Heading>
          <form onSubmit={handleAdd} className="space-y-4">
            <Field label="Content Type">
              <select
                value={contentType}
                onChange={(e) => setContentType(e.target.value as ContributionType)}
                className="w-full px-3 py-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)]"
              >
                {allowedTypes.map((t) => (
                  <option key={t} value={t}>
                    {CONTENT_TYPE_LABELS[t] ?? t.replace('_', ' ').toUpperCase()}
                  </option>
                ))}
              </select>
            </Field>

            {contentType === 'text' && (
              <Field label="Your Written Entry" hint="1 to 10,000 characters">
                <textarea
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder="Record what you thought, believed or felt..."
                  rows={4}
                  required
                  className="w-full px-3 py-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)]"
                />
              </Field>
            )}

            {contentType === 'prediction' && (
              <Field label="Your Expectation" hint="Share what you hope or expect will unfold">
                <textarea
                  value={predictionText}
                  onChange={(e) => setPredictionText(e.target.value)}
                  placeholder="In the future, I expect that..."
                  rows={3}
                  required
                  className="w-full px-3 py-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)]"
                />
              </Field>
            )}

            {contentType === 'video_link' && (
              <Field label="Video URL" hint="https://...">
                <input
                  type="url"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="https://youtube.com/watch?v=..."
                  required
                  className="w-full px-3 py-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)]"
                />
              </Field>
            )}

            {contentType === 'photo' && (
              <div className="p-3 rounded bg-[var(--color-muted-surface)] text-xs text-[var(--color-secondary-text)]">
                Photo uploads are processed through client re-encoding and server-side validation.
              </div>
            )}

            <div className="flex justify-end pt-2">
              <Button type="submit" variant="primary" loading={adding}>
                Add to Capsule
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Summary of contributions */}
      <div className="space-y-2">
        <Heading as="h3">Preserved Records ({capsule.contribution_count})</Heading>
        <Text tone="muted" className="text-sm">
          {isSealed
            ? `${capsule.contribution_count} entries sealed and waiting for the opening date.`
            : `${capsule.contribution_count} contributions currently saved in this capsule.`}
        </Text>
      </div>
    </div>
  );
}
