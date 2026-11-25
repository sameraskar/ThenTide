'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Heading, Text } from '@/components/ui/Text';
import { StatusLabel } from '@/components/ui/StatusLabel';
import type { ContributionType } from '@/domain/contract/types';
import {
  getCapsuleOverview,
  addContribution,
  type CapsuleOverview,
} from '@/features/capsules/capsuleApi';
import { messageFor } from '@/lib/errors';

export default function PersonalContentsPage() {
  const params = useParams<{ id: string }>();
  const capsuleId = params?.id;

  const [capsule, setCapsule] = useState<CapsuleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Form state
  const [type, setType] = useState<ContributionType>('text');
  const [bodyText, setBodyText] = useState('');
  const [predictionText, setPredictionText] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [publishPublicly, setPublishPublicly] = useState(false);
  const [aiConsent, setAiConsent] = useState(false);

  async function loadCapsule() {
    if (!capsuleId) return;
    setLoading(true);
    const res = await getCapsuleOverview(capsuleId);
    setLoading(false);
    if (res.ok && res.value) {
      setCapsule(res.value);
    } else {
      setErrorMsg('Capsule not found or access denied.');
    }
  }

  useEffect(() => {
    loadCapsule();
  }, [capsuleId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!capsuleId) return;

    if (type === 'prediction' && !predictionText.trim()) {
      setErrorMsg('Please enter your prediction statement.');
      return;
    }
    if (type === 'text' && !bodyText.trim()) {
      setErrorMsg('Please enter your text reflection.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const res = await addContribution({
      capsuleId,
      type,
      text: type === 'text' ? bodyText.trim() : undefined,
      predictionText: type === 'prediction' ? predictionText.trim() : undefined,
      videoUrl: videoUrl.trim() || undefined,
    });

    setSubmitting(false);

    if (res.ok) {
      setSuccessMsg('Record added to your capsule!');
      setBodyText('');
      setPredictionText('');
      setVideoUrl('');
      await loadCapsule();
    } else {
      setErrorMsg(messageFor(res.error.code));
    }
  }

  if (loading) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader eyebrow="Contents" title="Loading..." />
      </div>
    );
  }

  if (!capsule) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader eyebrow="Contents" title="Capsule not found" description={errorMsg || 'Unable to load capsule.'} />
      </div>
    );
  }

  const isFilling = capsule.status === 'FILLING';
  const isSealed = capsule.status === 'SEALED';

  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-8">
      <PageHeader
        eyebrow="Capsule contents"
        title={capsule.title}
        description="Records added to this capsule. While filling, you can add thoughts, predictions and links. Once sealed, all contents are locked until the opening date."
      >
        <div className="flex items-center gap-3">
          <Link
            href={`/capsules/${capsule.id}`}
            className="font-sans text-sm font-medium text-accent-text hover:underline"
          >
            &larr; Back to capsule overview
          </Link>
        </div>
      </PageHeader>

      {/* Sealed barrier notice (Req 3.11, 4.4) */}
      {isSealed ? (
        <Card as="section" className="border-brass bg-surface-alt p-6">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <StatusLabel kind="sealed" label="Sealed & Locked" />
              <Heading as="h2">
                Contents are securely sealed
              </Heading>
            </div>
            <Text tone="muted">
              This capsule is sealed. Payloads are encrypted and unreadable by anyone—including administrators and server workers—until the opening date arrives.
            </Text>
            <p className="font-sans text-sm text-text">
              Recorded item count: <strong>{capsule.contribution_count} records</strong> (
              {capsule.photo_count} photos).
            </p>
          </div>
        </Card>
      ) : null}

      {/* Composer (only while FILLING) */}
      {isFilling ? (
        <Card as="section" className="flex flex-col gap-6">
          <Heading as="h2">
            Add a record
          </Heading>

          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <span className="font-sans text-sm font-medium text-text">Record type</span>
              <p className="font-sans text-xs text-text-muted">Choose what kind of entry you want to preserve.</p>
              <div className="flex flex-wrap gap-2">
                {(['text', 'prediction', 'video_link'] as ContributionType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    className={`rounded-chip border px-4 py-2 font-sans text-label transition-colors ${
                      type === t
                        ? 'border-accent-text bg-accent-text font-bold text-bg'
                        : 'border-border bg-surface hover:bg-surface-alt text-text'
                    }`}
                  >
                    {t === 'text' ? 'Text reflection' : t === 'prediction' ? 'Prediction statement' : 'Video link'}
                  </button>
                ))}
              </div>
            </div>

            {type === 'prediction' ? (
              <Field
                id="record-prediction"
                label="Prediction"
                hint="What do you expect will happen? State your prediction clearly (1–2,000 characters)."
                multiline
                rows={3}
                maxLength={2000}
                required
                value={predictionText}
                onChange={(e) => setPredictionText(e.target.value)}
                placeholder="e.g., I predict that our team will have shipped the v2 architecture..."
              />
            ) : null}

            {type === 'text' ? (
              <Field
                id="record-text"
                label="Reflection text"
                hint="Write your thoughts, feelings, or questions (1–10,000 characters)."
                multiline
                rows={5}
                maxLength={10000}
                required
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                placeholder="What are you experiencing, hoping for, or thinking about right now?"
              />
            ) : null}

            {type === 'video_link' ? (
              <Field
                id="record-video"
                label="Video URL"
                hint="Enter a valid http(s) link to a video (up to 2,048 characters)."
                type="url"
                maxLength={2048}
                required
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                placeholder="https://..."
              />
            ) : null}

            {/* Privacy and Consents (Req 14.8, 28.1, 28.7) */}
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-alt p-4">
              <Heading as="h3">
                Visibility & Privacy Consents
              </Heading>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={publishPublicly}
                  onChange={(e) => setPublishPublicly(e.target.checked)}
                  className="mt-1 accent-accent-text"
                />
                <div className="flex flex-col">
                  <span className="font-sans text-sm font-bold text-text">
                    Publish publicly upon opening
                  </span>
                  <span className="font-sans text-xs text-text-muted">
                    If enabled, this specific contribution can be included in the public timeline after the capsule opens. Defaults to private.
                  </span>
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiConsent}
                  onChange={(e) => setAiConsent(e.target.checked)}
                  className="mt-1 accent-accent-text"
                />
                <div className="flex flex-col">
                  <span className="font-sans text-sm font-bold text-text">
                    Allow AI processing (optional)
                  </span>
                  <span className="font-sans text-xs text-text-muted">
                    AI providers on free tiers may use submitted content to train models and allow human review. Capsule content is never sent to AI providers without explicit consent.
                  </span>
                </div>
              </label>
            </div>

            {errorMsg ? (
              <div role="alert" className="rounded-md border border-danger bg-surface p-3 font-sans text-sm text-danger">
                {errorMsg}
              </div>
            ) : null}

            {successMsg ? (
              <div role="status" className="rounded-md border border-success bg-surface p-3 font-sans text-sm text-success">
                {successMsg}
              </div>
            ) : null}

            <div className="flex justify-end gap-3">
              <Button type="submit" variant="primary" disabled={submitting}>
                {submitting ? 'Adding...' : 'Add to capsule'}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
