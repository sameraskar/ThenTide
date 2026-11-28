'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Heading, Text } from '@/components/ui/Text';
import type { FillingWindow, OpeningHorizon } from '@/domain/contract/types';
import { createPersonalCapsule } from '@/features/capsules/capsuleApi';
import { messageFor } from '@/lib/errors';

const FILLING_OPTIONS: { value: FillingWindow; label: string; desc: string }[] = [
  { value: 'P7D', label: '7 Days', desc: 'A quick window to capture current thoughts' },
  { value: 'P30D', label: '30 Days', desc: 'A full month to reflect and contribute' },
];

const HORIZON_OPTIONS: { value: OpeningHorizon; label: string; desc: string }[] = [
  { value: 'P30D', label: '30 Days', desc: 'Short-term reflection' },
  { value: 'P6M', label: '6 Months', desc: 'Half a year into the future' },
  { value: 'P1Y', label: '1 Year', desc: 'One year later' },
  { value: 'P3Y', label: '3 Years', desc: 'Medium-term outlook' },
  { value: 'P5Y', label: '5 Years', desc: 'Long-term life archive' },
];

export default function CreatePersonalPage() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [fillingWindow, setFillingWindow] = useState<FillingWindow>('P7D');
  const [openingHorizon, setOpeningHorizon] = useState<OpeningHorizon>('P1Y');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg('Please enter a title for your capsule.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    const res = await createPersonalCapsule({
      title: title.trim(),
      description: description.trim() || undefined,
      fillingWindow,
      openingHorizon,
    });

    setLoading(false);

    if (res.ok) {
      router.push(`/capsules/${res.value.capsuleId}`);
    } else {
      setErrorMsg(messageFor(res.error.code));
    }
  }

  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-8">
      <PageHeader
        eyebrow="New personal capsule"
        title="A timeline for your thoughts, questions, and tomorrows."
        description="Preserve what you think, expect and feel right now. It starts private and stays sealed until its opening date."
      />

      <form onSubmit={handleSubmit} className="flex flex-col gap-6">
        <Card as="section" className="flex flex-col gap-5">
          <Heading as="h2">
            Basic details
          </Heading>

          <Field
            id="capsule-title"
            label="Capsule title"
            hint="Give your capsule a clear, memorable name (1–120 characters)."
            type="text"
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Thoughts on entering my thirties"
            error={errorMsg && !title.trim() ? errorMsg : undefined}
          />

          <Field
            id="capsule-description"
            label="Description (optional)"
            hint="Add context or notes for your future self (up to 2,000 characters)."
            multiline
            rows={3}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What questions do you want your future self to answer?"
          />
        </Card>

        <Card as="section" className="flex flex-col gap-5">
          <Heading as="h2">
            Filling window
          </Heading>
          <Text tone="muted">
            How long you have to add memories and expectations once you begin filling.
          </Text>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {FILLING_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`flex cursor-pointer flex-col gap-1 rounded-lg border p-4 transition-colors ${
                  fillingWindow === opt.value
                    ? 'border-accent-text bg-surface-alt font-medium'
                    : 'border-border bg-surface hover:bg-surface-alt'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="fillingWindow"
                    value={opt.value}
                    checked={fillingWindow === opt.value}
                    onChange={() => setFillingWindow(opt.value)}
                    className="accent-accent-text"
                  />
                  <span className="font-sans text-body font-bold text-text">{opt.label}</span>
                </div>
                <span className="font-sans text-sm text-text-muted">{opt.desc}</span>
              </label>
            ))}
          </div>
        </Card>

        <Card as="section" className="flex flex-col gap-5">
          <Heading as="h2">
            Opening horizon
          </Heading>
          <Text tone="muted">
            How long the capsule remains sealed after it closes before unfolding.
          </Text>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {HORIZON_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`flex cursor-pointer flex-col gap-1 rounded-lg border p-4 transition-colors ${
                  openingHorizon === opt.value
                    ? 'border-accent-text bg-surface-alt font-medium'
                    : 'border-border bg-surface hover:bg-surface-alt'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="openingHorizon"
                    value={opt.value}
                    checked={openingHorizon === opt.value}
                    onChange={() => setOpeningHorizon(opt.value)}
                    className="accent-accent-text"
                  />
                  <span className="font-sans text-body font-bold text-text">{opt.label}</span>
                </div>
                <span className="font-sans text-sm text-text-muted">{opt.desc}</span>
              </label>
            ))}
          </div>
        </Card>

        {errorMsg && title.trim() ? (
          <div role="alert" className="rounded-md border border-danger bg-surface p-3 font-sans text-sm text-danger">
            {errorMsg}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => router.back()}
            disabled={loading}
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={loading}>
            {loading ? 'Creating capsule...' : 'Create capsule'}
          </Button>
        </div>
      </form>
    </div>
  );
}
