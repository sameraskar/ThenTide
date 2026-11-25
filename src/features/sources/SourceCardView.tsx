// src/features/sources/SourceCardView.tsx
// Renders a Source Card with metadata, commentary, and domain-governed thumbnail (Task 23.8)
// Requirements: 11.2, 11.3, 11.8, 11.9, 11.14

'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Heading, Text } from '@/components/ui/Text';
import { formatLocal } from '@/domain/dates/formatting';
import type { SourceCardItem } from '@/domain/sources/types';
import { setSourceManualMetadata } from './sourcesApi';

interface SourceCardViewProps {
  card: SourceCardItem;
  isAuthor?: boolean;
  onUpdated?: () => void;
}

export function SourceCardView({ card, isAuthor, onUpdated }: SourceCardViewProps) {
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualTitle, setManualTitle] = useState(card.title || '');
  const [manualPublisher, setManualPublisher] = useState(card.publisher || '');
  const [manualDate, setManualDate] = useState(
    card.published_at ? new Date(card.published_at).toISOString().split('T')[0] : ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Thumbnail policy: show ONLY if permitted and URL is present (Req 11.8, 11.9)
  const showThumbnail = Boolean(card.thumbnail_display_permitted && card.thumbnail_url);

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTitle.trim()) {
      setError('Title is required (1 to 300 characters).');
      return;
    }
    setSubmitting(true);
    setError(null);

    const res = await setSourceManualMetadata({
      sourceCardId: card.id,
      title: manualTitle.trim(),
      publisher: manualPublisher.trim() || undefined,
      publishedOn: manualDate || undefined,
    });

    setSubmitting(false);
    if (!res.ok) {
      setError(res.error?.message || 'Failed to update metadata.');
      return;
    }

    setShowManualModal(false);
    onUpdated?.();
  };

  return (
    <Card padding="md" className="space-y-3 bg-surface border-border">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {card.publisher && (
              <span className="font-semibold text-text">{card.publisher}</span>
            )}
            <span className="text-text-muted">({card.url_host})</span>
            {card.published_at && (
              <span className="text-text-muted">
                · {formatLocal(new Date(card.published_at))}
              </span>
            )}
            <Badge
              tone={
                card.metadata_status === 'ok'
                  ? 'neutral'
                  : card.metadata_status === 'user_entered'
                  ? 'accent'
                  : 'neutral'
              }
            >
              {card.metadata_status === 'user_entered'
                ? 'User entered'
                : card.metadata_status === 'metadata_unavailable'
                ? 'Metadata unavailable'
                : card.metadata_status}
            </Badge>
          </div>

          <Heading as="h4" className="text-sm font-semibold hover:underline">
            <a href={card.url} target="_blank" rel="noopener noreferrer">
              {card.title || card.url}
            </a>
          </Heading>

          {card.description && (
            <Text tone="muted" className="text-xs line-clamp-2">
              {card.description}
            </Text>
          )}
        </div>

        {/* Thumbnail display: only when permitted, never broken image (Req 11.8, 11.9) */}
        {showThumbnail && (
          <div className="w-20 h-20 shrink-0 overflow-hidden rounded border border-border bg-surface-alt">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={card.thumbnail_url!}
              alt=""
              className="h-full w-full object-cover"
              onError={(e) => {
                // Hide image element if loading fails (no broken image icon)
                (e.target as HTMLElement).style.display = 'none';
              }}
            />
          </div>
        )}
      </div>

      {card.commentary && (
        <div className="rounded bg-surface-alt p-2.5 text-xs text-text border-l-2 border-accent">
          <span className="font-semibold text-text-muted block mb-0.5">Commentary:</span>
          {card.commentary}
        </div>
      )}

      {/* Manual metadata button for author if metadata is unavailable */}
      {isAuthor && card.metadata_status === 'metadata_unavailable' && (
        <div className="flex items-center justify-between border-t border-border pt-2 text-xs text-text-muted">
          <span>Web metadata was not retrieved.</span>
          <Button
            variant="secondary"
            onClick={() => setShowManualModal(true)}
            className="text-xs py-1 px-2"
          >
            Add Details Manually
          </Button>
        </div>
      )}

      {/* Manual metadata modal */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card padding="md" className="w-full max-w-md space-y-4 bg-surface shadow-xl">
            <Heading as="h3" className="text-base font-semibold">
              Enter Source Details
            </Heading>

            {error && (
              <div className="rounded bg-danger/10 p-2 text-xs text-danger">
                {error}
              </div>
            )}

            <form onSubmit={handleSaveManual} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold uppercase text-text-muted mb-1">
                  Title *
                </label>
                <input
                  type="text"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  maxLength={300}
                  required
                  className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-text-muted mb-1">
                  Publisher
                </label>
                <input
                  type="text"
                  value={manualPublisher}
                  onChange={(e) => setManualPublisher(e.target.value)}
                  maxLength={200}
                  className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-text-muted mb-1">
                  Publication Date
                </label>
                <input
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setShowManualModal(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? 'Saving...' : 'Save Details'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </Card>
  );
}
