'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Heading, Text } from '@/components/ui/Text';
import type {
  FillingWindow,
  OpeningHorizon,
  ContractVisibility,
  ContributionType,
} from '@/domain/contract/types';
import { createGroupCapsule, confirmGroupContract } from '@/features/groups/groupApi';
import { messageFor } from '@/lib/errors';
import { getGroupErrorMessage } from '@/features/groups/errors';

const FILLING_OPTIONS: { value: FillingWindow; label: string; desc: string }[] = [
  { value: 'P7D', label: '7 Days', desc: 'A quick 7-day window to gather contributions' },
  { value: 'P30D', label: '30 Days', desc: 'A 30-day window for collaborative filling' },
];

const HORIZON_OPTIONS: { value: OpeningHorizon; label: string; desc: string }[] = [
  { value: 'P30D', label: '30 Days', desc: 'Open 30 days after sealing' },
  { value: 'P6M', label: '6 Months', desc: 'Open 6 months after sealing' },
  { value: 'P1Y', label: '1 Year', desc: 'Open 1 year after sealing' },
  { value: 'P3Y', label: '3 Years', desc: 'Open 3 years after sealing' },
  { value: 'P5Y', label: '5 Years', desc: 'Open 5 years after sealing' },
];

const VISIBILITY_OPTIONS: { value: ContractVisibility; label: string; desc: string }[] = [
  {
    value: 'GROUP_PRIVATE',
    label: 'Group-private',
    desc: 'Visible only to accepted members after opening',
  },
  {
    value: 'PUBLIC_ON_OPENING',
    label: 'Public on opening',
    desc: 'Eligible contributions become publicly visible after opening',
  },
];

const CONTRIBUTION_TYPE_OPTIONS: { value: ContributionType; label: string; desc: string }[] = [
  { value: 'text', label: 'Text notes', desc: 'Reflections and written entries' },
  { value: 'prediction', label: 'Expectations', desc: 'Time-locked thoughts and hopes' },
  { value: 'photo', label: 'Photos', desc: 'Sanitized image memories' },
  { value: 'source_link', label: 'Source links', desc: 'External links with context' },
  { value: 'video_link', label: 'Video links', desc: 'External video references' },
];

export default function CreateGroupPage() {
  const router = useRouter();
  const [step, setStep] = useState<'form' | 'review'>('form');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [fillingPeriod, setFillingPeriod] = useState<FillingWindow>('P30D');
  const [openingHorizon, setOpeningHorizon] = useState<OpeningHorizon>('P1Y');
  const [visibility, setVisibility] = useState<ContractVisibility>('GROUP_PRIVATE');
  const [allowedTypes, setAllowedTypes] = useState<ContributionType[]>([
    'text',
    'prediction',
    'photo',
    'source_link',
    'video_link',
  ]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  function toggleType(type: ContributionType) {
    if (allowedTypes.includes(type)) {
      if (allowedTypes.length === 1) return; // Keep at least one
      setAllowedTypes(allowedTypes.filter((t) => t !== type));
    } else {
      setAllowedTypes([...allowedTypes, type]);
    }
  }

  function handleProceedToReview(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg('Please enter a title for your group capsule.');
      return;
    }
    if (allowedTypes.length === 0) {
      setErrorMsg('Please select at least one allowed contribution type.');
      return;
    }
    setErrorMsg(null);
    setStep('review');
  }

  async function handleConfirmAndCreate() {
    setLoading(true);
    setErrorMsg(null);

    const createRes = await createGroupCapsule({
      title: title.trim(),
      description: description.trim() || undefined,
      fillingPeriod,
      openingHorizon,
      visibility,
      allowedTypes,
    });

    if (!createRes.ok) {
      setLoading(false);
      setErrorMsg(getGroupErrorMessage(createRes.error.code, messageFor(createRes.error.code)));
      return;
    }

    const confirmRes = await confirmGroupContract(createRes.value.capsuleId);
    if (!confirmRes.ok) {
      setLoading(false);
      setErrorMsg(getGroupErrorMessage(confirmRes.error.code, messageFor(confirmRes.error.code)));
      return;
    }

    router.push(`/groups/${createRes.value.capsuleId}`);
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-8">
      <PageHeader
        eyebrow="Create"
        title="A capsule kept together."
        description="Establish the contract, invite members, and agree on when it seals and opens."
      />

      {errorMsg && (
        <Card className="border-danger text-danger">
          <Text className="text-danger">{errorMsg}</Text>
        </Card>
      )}

      {step === 'form' ? (
        <form onSubmit={handleProceedToReview} className="space-y-6">
          <Field label="Capsule Title" required hint="1 to 120 characters">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Family Milestone 2026, Project Apollo Retrospective"
              maxLength={120}
              required
              className="w-full px-3 py-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-teal)]"
            />
          </Field>

          <Field label="Description (optional)" hint="Context and purpose for invitees">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What are we preserving together? Who should join?"
              maxLength={2000}
              rows={3}
              className="w-full px-3 py-2 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-teal)]"
            />
          </Field>

          <div className="space-y-3">
            <Heading as="h3">Filling Period</Heading>
            <Text tone="muted">
              How long members have to accept invitations and contribute before the capsule seals.
            </Text>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {FILLING_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFillingPeriod(opt.value)}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    fillingPeriod === opt.value
                      ? 'border-[var(--color-teal)] bg-[var(--color-surface)] ring-2 ring-[var(--color-teal)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-teal)]'
                  }`}
                >
                  <Text variant="body-strong">{opt.label}</Text>
                  <Text tone="muted" className="text-sm">{opt.desc}</Text>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <Heading as="h3">Opening Horizon</Heading>
            <Text tone="muted">
              How long the capsule remains sealed after the filling deadline.
            </Text>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {HORIZON_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setOpeningHorizon(opt.value)}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    openingHorizon === opt.value
                      ? 'border-[var(--color-teal)] bg-[var(--color-surface)] ring-2 ring-[var(--color-teal)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-teal)]'
                  }`}
                >
                  <Text variant="body-strong">{opt.label}</Text>
                  <Text tone="muted" className="text-sm">{opt.desc}</Text>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <Heading as="h3">Visibility</Heading>
            <Text tone="muted">
              Who may see the contributions once the capsule opens.
            </Text>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {VISIBILITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setVisibility(opt.value)}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    visibility === opt.value
                      ? 'border-[var(--color-teal)] bg-[var(--color-surface)] ring-2 ring-[var(--color-teal)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-teal)]'
                  }`}
                >
                  <Text variant="body-strong">{opt.label}</Text>
                  <Text tone="muted" className="text-sm">{opt.desc}</Text>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <Heading as="h3">Allowed Contribution Types</Heading>
            <Text tone="muted">
              Select which content types members may add to this capsule.
            </Text>
            <div className="space-y-2">
              {CONTRIBUTION_TYPE_OPTIONS.map((opt) => {
                const checked = allowedTypes.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className="flex items-start gap-3 p-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] cursor-pointer hover:border-[var(--color-teal)]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleType(opt.value)}
                      className="mt-1 h-4 w-4 rounded border-[var(--color-border)] text-[var(--color-teal)] focus:ring-[var(--color-teal)]"
                    />
                    <div>
                      <Text variant="body-strong">{opt.label}</Text>
                      <Text tone="muted" className="text-sm">{opt.desc}</Text>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="pt-4 flex justify-end">
            <Button type="submit" variant="primary">
              Review Contract Terms
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-6">
          <Card padding="md" className="space-y-4">
            <Heading as="h3">Capsule Contract Summary</Heading>
            <div className="space-y-2 divide-y divide-[var(--color-border)]">
              <div className="pt-2 flex justify-between">
                <Text tone="muted">Title</Text>
                <Text variant="body-strong">{title}</Text>
              </div>
              <div className="pt-2 flex justify-between">
                <Text tone="muted">Filling Period</Text>
                <Text variant="body-strong">
                  {FILLING_OPTIONS.find((o) => o.value === fillingPeriod)?.label}
                </Text>
              </div>
              <div className="pt-2 flex justify-between">
                <Text tone="muted">Opening Horizon</Text>
                <Text variant="body-strong">
                  {HORIZON_OPTIONS.find((o) => o.value === openingHorizon)?.label}
                </Text>
              </div>
              <div className="pt-2 flex justify-between">
                <Text tone="muted">Visibility</Text>
                <Text variant="body-strong">
                  {VISIBILITY_OPTIONS.find((o) => o.value === visibility)?.label}
                </Text>
              </div>
              <div className="pt-2 flex justify-between">
                <Text tone="muted">Allowed Types</Text>
                <Text variant="body-strong">
                  {allowedTypes
                    .map((t) => CONTRIBUTION_TYPE_OPTIONS.find((o) => o.value === t)?.label)
                    .join(', ')}
                </Text>
              </div>
            </div>

            <div className="bg-[var(--color-muted-surface)] p-3 rounded-md text-xs space-y-1">
              <Text variant="body-strong">Important Contract Rules:</Text>
              <Text tone="muted" className="text-xs">
                • The sealing deadline is calculated automatically when confirmed and cannot be altered.
              </Text>
              <Text tone="muted" className="text-xs">
                • At least 2 accepted members are required at the deadline, or the capsule will cancel automatically.
              </Text>
              <Text tone="muted" className="text-xs">
                • Contents are sealed and locked against modifications or viewing until the opening date.
              </Text>
              <Text tone="muted" className="text-xs">
                • Early opening requires unanimous approval from all accepted members.
              </Text>
            </div>
          </Card>

          <div className="flex justify-between items-center pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setStep('form')}
              disabled={loading}
            >
              Back to Edit
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={handleConfirmAndCreate}
              loading={loading}
            >
              Confirm Contract & Create
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
