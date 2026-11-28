'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Heading, Text } from '@/components/ui/Text';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { formatLocal, formatCountdown } from '@/domain/dates/formatting';
import {
  getCapsuleOverview,
  startFilling,
  previewSeal,
  sealPersonalCapsule,
  cancelCapsule,
  type CapsuleOverview,
} from '@/features/capsules/capsuleApi';
import { messageFor } from '@/lib/errors';

export default function PersonalCapsulePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const capsuleId = params?.id;

  const [capsule, setCapsule] = useState<CapsuleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Seal confirmation state
  const [sealModalOpen, setSealModalOpen] = useState(false);
  const [sealPreview, setSealPreview] = useState<{ sealedAt: string; opensAt: string } | null>(null);

  // Countdown refresh every 60s
  const [now, setNow] = useState<Date>(new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(interval);
  }, []);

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

  async function handleStartFilling() {
    if (!capsuleId) return;
    setActionLoading(true);
    setErrorMsg(null);
    const res = await startFilling(capsuleId);
    setActionLoading(false);
    if (res.ok) {
      await loadCapsule();
    } else {
      setErrorMsg(messageFor(res.error.code));
    }
  }

  async function handleOpenSealModal() {
    if (!capsuleId) return;
    setActionLoading(true);
    setErrorMsg(null);
    const res = await previewSeal(capsuleId);
    setActionLoading(false);
    if (res.ok) {
      setSealPreview({ sealedAt: res.value.sealedAt, opensAt: res.value.opensAt });
      setSealModalOpen(true);
    } else {
      setErrorMsg(messageFor(res.error.code));
    }
  }

  async function handleConfirmSeal() {
    if (!capsuleId || !sealPreview) return;
    setActionLoading(true);
    setErrorMsg(null);
    const res = await sealPersonalCapsule(capsuleId, sealPreview.opensAt);
    setActionLoading(false);
    if (res.ok) {
      setSealModalOpen(false);
      await loadCapsule();
    } else {
      setErrorMsg(messageFor(res.error.code));
    }
  }

  async function handleCancelCapsule() {
    if (!capsuleId) return;
    if (!window.confirm('Are you sure you want to cancel this capsule? Existing records will be retained but it can never be sealed.')) {
      return;
    }
    setActionLoading(true);
    setErrorMsg(null);
    const res = await cancelCapsule(capsuleId);
    setActionLoading(false);
    if (res.ok) {
      await loadCapsule();
    } else {
      setErrorMsg(messageFor(res.error.code));
    }
  }

  if (loading) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader eyebrow="Personal capsule" title="Loading capsule..." />
      </div>
    );
  }

  if (!capsule) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader eyebrow="Personal capsule" title="Capsule not found" description={errorMsg || 'Unable to load capsule.'} />
        <div>
          <Button variant="secondary" onClick={() => router.push('/timeline')}>
            Back to Timeline
          </Button>
        </div>
      </div>
    );
  }

  const isFilling = capsule.status === 'FILLING';
  const isSealed = capsule.status === 'SEALED';
  const isDraft = capsule.status === 'DRAFT';
  const isCancelled = capsule.status === 'CANCELLED';
  const isOpened = capsule.status === 'OPENED';

  const deadlineDate = new Date(capsule.sealing_deadline);
  const opensDate = capsule.opens_at ? new Date(capsule.opens_at) : null;

  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-8">
      <PageHeader
        eyebrow="Personal capsule"
        title={capsule.title}
        description={capsule.description || 'Time-locked archive of thoughts and expectations.'}
      >
        <div className="flex flex-wrap items-center gap-3">
          <StatusLabel
            kind={
              isDraft
                ? 'pending'
                : isFilling
                  ? 'filling'
                  : isSealed
                    ? 'sealed'
                    : isOpened
                      ? 'opened'
                      : 'unavailable'
            }
            label={capsule.status}
          />
          <StatusLabel
            kind={capsule.visibility === 'PUBLIC_ON_OPENING' ? 'opened' : 'unavailable'}
            label={capsule.visibility === 'PUBLIC_ON_OPENING' ? 'Public on opening' : 'Private'}
          />
        </div>
      </PageHeader>

      {errorMsg ? (
        <div role="alert" className="rounded-md border border-danger bg-surface p-3 font-sans text-sm text-danger">
          {errorMsg}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card as="section" className="flex flex-col gap-4">
          <Heading as="h2">
            Status & Countdown
          </Heading>
          {isDraft ? (
            <div className="flex flex-col gap-2">
              <Text>This capsule is in draft. Begin filling to start the contribution window.</Text>
              <div className="mt-3">
                <Button variant="primary" onClick={handleStartFilling} disabled={actionLoading}>
                  {actionLoading ? 'Starting...' : 'Start filling capsule'}
                </Button>
              </div>
            </div>
          ) : null}

          {isFilling ? (
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border border-border bg-surface-alt p-4">
                <Text tone="muted" className="text-sm">
                  Filling deadline:
                </Text>
                <div className="font-mono text-lg font-bold text-text">
                  {formatLocal(deadlineDate)}
                </div>
                <div className="mt-2 text-sm text-accent-text">
                  Closes in: <strong>{formatCountdown(deadlineDate, now)}</strong>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link
                  href={`/capsules/${capsule.id}/contents`}
                  className="inline-flex min-h-target items-center justify-center rounded-md bg-accent-text px-4 py-2 font-sans font-medium text-bg hover:opacity-90"
                >
                  Add memories & expectations
                </Link>
                <Button variant="secondary" onClick={handleOpenSealModal} disabled={actionLoading}>
                  Seal capsule now
                </Button>
              </div>
            </div>
          ) : null}

          {isSealed ? (
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border border-border bg-surface-alt p-4">
                <Text tone="muted" className="text-sm">
                  Opening date:
                </Text>
                <div className="font-mono text-lg font-bold text-text">
                  {opensDate ? formatLocal(opensDate) : 'Pending'}
                </div>
                {opensDate ? (
                  <div className="mt-2 text-sm text-accent-text">
                    Opens in: <strong>{formatCountdown(opensDate, now)}</strong>
                  </div>
                ) : null}
              </div>
              <Text tone="muted" className="text-sm">
                Contents are sealed and unreadable by everyone until the opening date.
              </Text>
              <div>
                <Link
                  href={`/capsules/${capsule.id}/contents`}
                  className="inline-flex min-h-target items-center justify-center rounded-md border border-border px-4 py-2 font-sans font-medium text-text hover:bg-surface-alt"
                >
                  View sealed record summary
                </Link>
              </div>
            </div>
          ) : null}

          {isOpened ? (
            <div className="flex flex-col gap-3">
              <Text>This capsule has reached its opening date!</Text>
              <div>
                <Link
                  href={`/capsules/${capsule.id}/opening`}
                  className="inline-flex min-h-target items-center justify-center rounded-md bg-accent-text px-4 py-2 font-sans font-medium text-bg"
                >
                  View Then vs Now Presentation
                </Link>
              </div>
            </div>
          ) : null}

          {isCancelled ? (
            <Text tone="muted">This capsule was cancelled. Original contributions remain saved for author inspection.</Text>
          ) : null}
        </Card>

        <Card as="section" className="flex flex-col gap-4">
          <Heading as="h2">
            Capsule Metrics
          </Heading>
          <ul className="flex flex-col gap-3 text-sm">
            <li className="flex justify-between border-b border-border py-1">
              <span className="text-text-muted">Total records:</span>
              <span className="font-bold text-text">{capsule.contribution_count}</span>
            </li>
            <li className="flex justify-between border-b border-border py-1">
              <span className="text-text-muted">Photos attached:</span>
              <span className="font-bold text-text">{capsule.photo_count}</span>
            </li>
            <li className="flex justify-between border-b border-border py-1">
              <span className="text-text-muted">Created:</span>
              <span className="font-mono text-text">{formatLocal(new Date(capsule.created_at))}</span>
            </li>
            <li className="flex justify-between py-1">
              <span className="text-text-muted">Horizon:</span>
              <span className="font-mono text-text">{capsule.opening_horizon}</span>
            </li>
          </ul>

          {(isDraft || isFilling) && capsule.is_owner ? (
            <div className="mt-4 border-t border-border pt-4">
              <Button variant="danger" onClick={handleCancelCapsule} disabled={actionLoading}>
                Cancel capsule
              </Button>
            </div>
          ) : null}
        </Card>
      </div>

      {/* Seal Confirmation Dialog (Req 3.8) */}
      {sealModalOpen && sealPreview ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-border bg-surface p-6 shadow-xl">
            <Heading as="h2" variant="title">
              Confirm Capsule Sealing
            </Heading>
            <div className="my-4 flex flex-col gap-3 text-sm">
              <Text>
                Once sealed, your capsule becomes <strong>permanently immutable</strong>. No further contributions can be added, edited or removed until it opens.
              </Text>
              <div className="rounded-lg border border-border bg-surface-alt p-3">
                <div className="flex justify-between py-1">
                  <span className="text-text-muted">Sealing moment:</span>
                  <span className="font-mono font-medium text-text">
                    {formatLocal(new Date(sealPreview.sealedAt))}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-text-muted">Opening timestamp:</span>
                  <span className="font-mono font-bold text-accent-text">
                    {formatLocal(new Date(sealPreview.opensAt))}
                  </span>
                </div>
              </div>
              <Text tone="muted" className="text-sm">
                Dates are displayed in your local timezone with exact UTC offsets.
              </Text>
            </div>

            <div className="flex justify-end gap-3">
              <Button
                variant="secondary"
                onClick={() => setSealModalOpen(false)}
                disabled={actionLoading}
              >
                Keep filling
              </Button>
              <Button
                variant="primary"
                onClick={handleConfirmSeal}
                disabled={actionLoading}
              >
                {actionLoading ? 'Sealing...' : 'Confirm and Seal Permanently'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
