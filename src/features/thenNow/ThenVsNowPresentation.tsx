// src/features/thenNow/ThenVsNowPresentation.tsx
// Then-vs-Now Opening Presentation Component (Task 25.10; Requirements 13.1-13.19, 18.23, 18.24)

'use client';

import { useId, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Heading, Text } from '@/components/ui/Text';
import { formatLocal } from '@/domain/dates/formatting';
import { addReflection, type PresentationData } from './thenNowApi';

interface ThenVsNowPresentationProps {
  presentation: PresentationData;
  onReflectionAdded?: () => void;
  /** When true (e.g. read-only Showcase or anonymous sandbox operator), hides the reflection composer. */
  readOnly?: boolean;
  readOnlyNote?: string;
}

export function ThenVsNowPresentation({
  presentation,
  onReflectionAdded,
  readOnly = false,
  readOnlyNote,
}: ThenVsNowPresentationProps) {
  const reflectionId = useId();
  const [reflectionText, setReflectionText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reflectionError, setReflectionError] = useState<string | null>(null);
  const [reflections, setReflections] = useState(presentation.now || []);

  const { then, known_then, happened_later, different_perspectives, bigger_picture, outcome, is_demo } =
    presentation;

  const handleAddReflection = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reflectionText.trim();
    if (trimmed.length < 1 || trimmed.length > 5000) {
      setReflectionError('Reflection must be between 1 and 5,000 characters.');
      return;
    }

    setSubmitting(true);
    setReflectionError(null);

    const res = await addReflection(presentation.contribution_id, trimmed);
    setSubmitting(false);

    if (!res.ok) {
      setReflectionError(res.error?.message || 'Failed to submit reflection. Your text has been preserved.');
      return;
    }

    // Append new reflection optimistically and clear input
    const newRef = {
      id: res.value?.reflectionId || 'temp-' + Date.now(),
      author_id: '',
      author_name: 'You',
      body: trimmed,
      content: trimmed,
      created_at: new Date().toISOString(),
    };
    setReflections([...reflections, newRef]);
    setReflectionText('');
    if (onReflectionAdded) {
      onReflectionAdded();
    }
  };

  const formattedThenDate = formatLocal(new Date(then.created_at));

  return (
    <div className="w-full max-w-3xl mx-auto space-y-6 px-4 py-6 sm:px-6">
      {/* Header & Outcome Badge */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-4">
        <div>
          <Heading as="h2" variant="heading" className="text-xl sm:text-2xl font-bold tracking-tight">
            Then vs Now
          </Heading>
          <Text className="text-sm text-zinc-500 dark:text-zinc-400">
            What was preserved, what happened, and present-day reflection.
          </Text>
        </div>
        <div className="flex items-center gap-2">
          {is_demo && <Badge tone="accent">Demo data</Badge>}
          <Badge tone="neutral" className="capitalize">
            Outcome: {outcome}
          </Badge>
        </div>
      </div>

      {/* SECTION 1: Then (Original Human Record, Req 13.2) */}
      <Card className="p-5 border-l-4 border-l-brand-500 bg-white dark:bg-zinc-900 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <Heading as="h3" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            1. Then: Original Record
          </Heading>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">{formattedThenDate}</span>
        </div>

        {then.text_content && (
          <p className="text-base text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap leading-relaxed">
            {then.text_content}
          </p>
        )}

        {then.source_url && (
          <div className="mt-3 p-3 bg-zinc-50 dark:bg-zinc-800/60 rounded border border-zinc-200 dark:border-zinc-700">
            <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider block mb-1">
              Source Link
            </span>
            <a
              href={then.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-brand-600 dark:text-brand-400 hover:underline break-all"
            >
              {then.source_url}
            </a>
          </div>
        )}

        {then.source_card && (
          <div className="mt-3 p-3 bg-zinc-50 dark:bg-zinc-800/60 rounded border border-zinc-200 dark:border-zinc-700">
            <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider block mb-1">
              Context Card
            </span>
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {then.source_card.title}
            </p>
            {then.source_card.publisher && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {then.source_card.publisher} • {then.source_card.published_on || 'Unknown date'}
              </p>
            )}
            {then.source_card.commentary && (
              <p className="text-xs text-zinc-600 dark:text-zinc-300 mt-2 italic">
                &ldquo;{then.source_card.commentary}&rdquo;
              </p>
            )}
          </div>
        )}
      </Card>

      {/* SECTION 2: What was known then (AI Snapshot, Req 13.3) */}
      <div className="p-5 rounded-lg border border-dashed border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-950/20">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Heading as="h3" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              2. What was known then
            </Heading>
            <Badge tone="accent" className="text-[10px] uppercase font-bold tracking-wider">
              AI-generated
            </Badge>
            {is_demo && <Badge tone="neutral" className="text-[10px]">Demo</Badge>}
          </div>
          {known_then?.classification && (
            <span className="text-xs px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900 text-indigo-800 dark:text-indigo-200 capitalize">
              {known_then.classification.replace('_', ' ')}
            </span>
          )}
        </div>

        {known_then?.status === 'ready' ? (
          <div className="space-y-3">
            {known_then.evidence_label && (
              <div className="inline-block text-xs font-medium px-2 py-1 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                Evidence: {known_then.evidence_label.replace(/_/g, ' ')}
              </div>
            )}
            {known_then.summary?.map((s, idx) => (
              <p key={idx} className="text-sm text-zinc-700 dark:text-zinc-300">
                {s.text}
                {s.unsourced && (
                  <span className="ml-2 text-xs italic text-amber-600 dark:text-amber-400">
                    (unsourced)
                  </span>
                )}
              </p>
            ))}
          </div>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400 italic">
            {known_then?.label || 'AI context not available for private content'}
          </p>
        )}
      </div>

      {/* SECTION 3: What happened later (Req 13.3, 13.9) */}
      <div className="p-5 rounded-lg border border-dashed border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-950/20">
        <div className="flex items-center gap-2 mb-3">
          <Heading as="h3" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            3. What happened later
          </Heading>
          <Badge tone="accent" className="text-[10px] uppercase font-bold tracking-wider">
            AI-generated
          </Badge>
        </div>

        {happened_later?.status === 'ready' && happened_later.paragraphs && happened_later.paragraphs.length > 0 ? (
          <div className="space-y-2">
            {happened_later.paragraphs.map((p, idx) => (
              <p key={idx} className="text-sm text-zinc-700 dark:text-zinc-300">
                {p.text}
                {p.unsourced && (
                  <span className="ml-2 text-xs italic text-amber-600 dark:text-amber-400">
                    (unsourced)
                  </span>
                )}
              </p>
            ))}
          </div>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400 italic">
            {happened_later?.label || 'No later evidence found for this record.'}
          </p>
        )}
      </div>

      {/* SECTION 4: Different perspectives (Req 13.3, 13.19) */}
      <div className="p-5 rounded-lg border border-dashed border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-950/20">
        <div className="flex items-center gap-2 mb-3">
          <Heading as="h3" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            4. Different perspectives
          </Heading>
          <Badge tone="accent" className="text-[10px] uppercase font-bold tracking-wider">
            Curated &amp; Cited
          </Badge>
        </div>

        {different_perspectives && different_perspectives.length > 0 ? (
          <div className="space-y-3">
            {different_perspectives.map((p, idx) => (
              <div
                key={idx}
                className="p-3 bg-white/60 dark:bg-zinc-800/60 rounded border border-zinc-200 dark:border-zinc-700"
              >
                <p className="text-sm text-zinc-800 dark:text-zinc-200">{p.text ?? ''}</p>
                {p.sourceRef?.type && (
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 block">
                    Reference: {p.sourceRef.type}
                    {p.sourceRef.id ? ` • ${p.sourceRef.id}` : ''}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400 italic">
            No alternate perspectives recorded for this record.
          </p>
        )}
      </div>

      {/* SECTION 5: The bigger picture (Req 13.3, 13.9) */}
      <div className="p-5 rounded-lg border border-dashed border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-950/20">
        <div className="flex items-center gap-2 mb-3">
          <Heading as="h3" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            5. The bigger picture
          </Heading>
          <Badge tone="accent" className="text-[10px] uppercase font-bold tracking-wider">
            AI-generated
          </Badge>
        </div>

        {bigger_picture?.status === 'ready' && bigger_picture.paragraphs && bigger_picture.paragraphs.length > 0 ? (
          <div className="space-y-2">
            {bigger_picture.paragraphs.map((p, idx) => (
              <p key={idx} className="text-sm text-zinc-700 dark:text-zinc-300">
                {p.text}
              </p>
            ))}
          </div>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400 italic">
            {bigger_picture?.label || 'Remaining uncertainty and open questions.'}
          </p>
        )}
      </div>

      {/* SECTION 6: Now (Human Reflections, Req 13.3, 13.11-13.13) */}
      <Card className="p-5 border-l-4 border-l-emerald-500 bg-white dark:bg-zinc-900 shadow-sm space-y-4">
        <Heading as="h3" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
          6. Now: Reflections
        </Heading>

        {reflections.length > 0 ? (
          <div className="space-y-3">
            {reflections.map((r) => (
              <div
                key={r.id}
                className="p-3 bg-zinc-50 dark:bg-zinc-800/60 rounded border border-zinc-200 dark:border-zinc-700 space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    {r.author_name || r.author_handle || 'Member'}
                  </span>
                  <span className="text-xs text-zinc-400">
                    {formatLocal(new Date(r.created_at))}
                  </span>
                </div>
                <p className="text-sm text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap">
                  {r.body || r.content}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400 italic">
            No reflections added yet. What do you think now looking back?
          </p>
        )}

        {readOnly ? (
          readOnlyNote && (
            <p className="pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400 italic">
              {readOnlyNote}
            </p>
          )
        ) : (
          /* Reflection Composer */
          <form onSubmit={handleAddReflection} className="mt-4 pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
            <label htmlFor={reflectionId} className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider">
              Add your present-day reflection
            </label>
            <textarea
              id={reflectionId}
              value={reflectionText}
              onChange={(e) => setReflectionText(e.target.value)}
              disabled={submitting}
              maxLength={5000}
              rows={3}
              placeholder="Write how your perspective changed over time (1 to 5,000 characters)..."
              className="w-full text-sm rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 p-2 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-zinc-400">
                {reflectionText.length}/5,000 characters
              </span>
              <Button
                type="submit"
                variant="primary"
                disabled={submitting || reflectionText.trim().length === 0}
              >
                {submitting ? 'Saving...' : 'Add Reflection'}
              </Button>
            </div>
            {reflectionError && (
              <p className="text-xs text-red-600 dark:text-red-400">{reflectionError}</p>
            )}
          </form>
        )}
      </Card>
    </div>
  );
}
