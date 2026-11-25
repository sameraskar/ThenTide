// src/features/sources/SourceCardForm.tsx
// UI component for saving a Source Card and providing manual metadata fallback (Task 23.8)
// Requirements: 11.3, 11.4, 11.5, 11.6, 11.8, 11.9, 11.14

'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Heading, Text } from '@/components/ui/Text';
import { validateSourceUrl } from '@/domain/validation';
import { saveEventSourceCard, setSourceManualMetadata, fetchSourceMetadata } from './sourcesApi';

interface SourceCardFormProps {
  eventId: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}

export function SourceCardForm({ eventId, onSuccess, onCancel }: SourceCardFormProps) {
  const [url, setUrl] = useState('');
  const [commentary, setCommentary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Manual metadata state (shown when metadata retrieval fails or is unavailable)
  const [savedCardId, setSavedCardId] = useState<string | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualPublisher, setManualPublisher] = useState('');
  const [manualDate, setManualDate] = useState('');
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Client-side pre-validation (Req 11.5: retain entered text on error)
    const urlCheck = validateSourceUrl(url.trim());
    if (urlCheck !== 'ok') {
      if (urlCheck === 'empty') setErrorMessage('Please enter a URL.');
      else if (urlCheck === 'too_long') setErrorMessage('URL exceeds maximum length of 2,048 characters.');
      else if (urlCheck === 'scheme') setErrorMessage('Only http and https links are supported.');
      else if (urlCheck === 'credentials') setErrorMessage('URLs with embedded credentials are not permitted.');
      else setErrorMessage('Please enter a valid absolute URL (e.g., https://example.com/article).');
      return;
    }

    if (commentary.length > 2000) {
      setErrorMessage('Commentary exceeds 2,000 characters limit.');
      return;
    }

    setSubmitting(true);
    const res = await saveEventSourceCard({
      eventId,
      url: url.trim(),
      commentary: commentary.trim(),
    });

    if (!res.ok || !res.value) {
      setErrorMessage(res.error?.message || 'Failed to save source card.');
      setSubmitting(false);
      return;
    }

    const cardId = res.value.sourceCardId;
    setSavedCardId(cardId);

    // Attempt metadata fetch (Req 11.1, 11.3)
    const fetchRes = await fetchSourceMetadata(cardId);
    setSubmitting(false);

    if (fetchRes.value?.status === 'metadata_unavailable' || fetchRes.value?.manualEntry) {
      // Offer manual entry fallback (Req 11.3, 11.14)
      setShowManualForm(true);
    } else {
      setUrl('');
      setCommentary('');
      onSuccess?.();
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!savedCardId) return;

    if (!manualTitle.trim()) {
      setManualError('Title is required (1 to 300 characters).');
      return;
    }
    if (manualTitle.trim().length > 300) {
      setManualError('Title cannot exceed 300 characters.');
      return;
    }
    if (manualPublisher.trim().length > 200) {
      setManualError('Publisher cannot exceed 200 characters.');
      return;
    }

    setManualSubmitting(true);
    setManualError(null);

    const res = await setSourceManualMetadata({
      sourceCardId: savedCardId,
      title: manualTitle.trim(),
      publisher: manualPublisher.trim() || undefined,
      publishedOn: manualDate || undefined,
    });

    setManualSubmitting(false);

    if (!res.ok) {
      setManualError(res.error?.message || 'Failed to save manual metadata.');
      return;
    }

    setShowManualForm(false);
    setUrl('');
    setCommentary('');
    onSuccess?.();
  };

  if (showManualForm) {
    return (
      <Card padding="md" className="space-y-4 border-accent bg-surface">
        <div>
          <Heading as="h3" className="text-base font-semibold">
            Add Article Details (Manual Entry)
          </Heading>
          <Text tone="muted" className="text-xs">
            Automatic web metadata extraction is currently unavailable. You may enter the title, publisher, and date manually.
          </Text>
        </div>

        {manualError && (
          <div className="rounded bg-danger/10 p-2 text-xs text-danger">
            {manualError}
          </div>
        )}

        <form onSubmit={handleManualSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-text-muted mb-1">
              Title *
            </label>
            <input
              type="text"
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="Article or source headline (1–300 characters)"
              maxLength={300}
              required
              className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-text-muted mb-1">
                Publisher / Source
              </label>
              <input
                type="text"
                value={manualPublisher}
                onChange={(e) => setManualPublisher(e.target.value)}
                placeholder="e.g. BBC, Reuters (0–200 chars)"
                maxLength={200}
                className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-text-muted mb-1">
                Publication Date
              </label>
              <input
                type="date"
                value={manualDate}
                onChange={(e) => setManualDate(e.target.value)}
                className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setShowManualForm(false);
                onSuccess?.();
              }}
            >
              Skip
            </Button>
            <Button type="submit" disabled={manualSubmitting}>
              {manualSubmitting ? 'Saving...' : 'Save Details'}
            </Button>
          </div>
        </form>
      </Card>
    );
  }

  return (
    <Card padding="md" className="space-y-4">
      <div>
        <Heading as="h3" className="text-base font-semibold">
          Save Source Link
        </Heading>
        <Text tone="muted" className="text-xs">
          Preserve an external news article or source reference connected to this Event Room.
        </Text>
      </div>

      {errorMessage && (
        <div className="rounded bg-danger/10 p-2 text-xs text-danger">
          {errorMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-text-muted mb-1">
            Source URL *
          </label>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/article"
            required
            className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-text-muted mb-1">
            Why are you saving this? (Optional commentary)
          </label>
          <textarea
            value={commentary}
            onChange={(e) => setCommentary(e.target.value)}
            placeholder="What makes this source relevant to this event? (0 to 2,000 characters)"
            rows={3}
            maxLength={2000}
            className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
          />
          <div className="flex justify-end text-[10px] text-text-muted">
            {commentary.length} / 2000
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          {onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Saving...' : 'Save Source Card'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
