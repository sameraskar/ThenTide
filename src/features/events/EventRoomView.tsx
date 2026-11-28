'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { formatLocal } from '@/domain/dates/formatting';
import type { EventPhase, EventRecordKind, PredictionSubkind } from '@/domain/events/types';
import {
  type EventRoomData,
  type EventPostData,
  type EventRecordData,
  addEventRecord,
  editPrediction,
  deletePrediction,
  addEventPost,
  savePostToRecord,
  followEvent,
  unfollowEvent,
  acknowledgeEventRoomNotice,
} from './eventApi';
import { listEventSourceCards, SourceCardForm, SourceCardView } from '@/features/sources';
import type { SourceCardItem } from '@/domain/sources/types';

interface EventRoomViewProps {
  initialData: EventRoomData;
}

export function EventRoomView({ initialData }: EventRoomViewProps) {
  const [data, setData] = useState<EventRoomData>(initialData);
  const [activeTab, setActiveTab] = useState<EventPhase>(initialData.event.phase);
  const [following, setFollowing] = useState(initialData.event.is_following);
  const [followLoading, setFollowLoading] = useState(false);

  // Composer states
  const [postText, setPostText] = useState('');
  const [recordText, setRecordText] = useState('');
  const [recordSubkind, setRecordSubkind] = useState<PredictionSubkind>('prediction');
  const [submitting, setSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [noticeAcknowledged, setNoticeAcknowledged] = useState(initialData.userNoticeAck);

  // Modals / Dialogs
  const [showNoticeModal, setShowNoticeModal] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => Promise<void>) | null>(null);

  // Source Cards state (Milestone 11, Task 23.8)
  const [sources, setSources] = useState<SourceCardItem[]>([]);
  const [showSourceForm, setShowSourceForm] = useState(false);

  const loadSources = async () => {
    const res = await listEventSourceCards(initialData.event.id);
    if (res.ok && res.value) {
      setSources(res.value);
    }
  };

  useEffect(() => {
    loadSources();
  }, []);

  const event = data.event;
  const isAfterPhase = event.phase === 'AFTER';
  const isBeforePhase = event.phase === 'BEFORE';
  const isDuringPhase = event.phase === 'DURING';

  // Local timezone format
  const localCutoffStr = formatLocal(new Date(event.prediction_cutoff_at));

  const handleFollowToggle = async () => {
    if (!data.currentUserId) {
      alert('Please sign in to follow this Event Room.');
      return;
    }
    setFollowLoading(true);
    if (following) {
      const res = await unfollowEvent(event.id);
      if (res.ok) setFollowing(false);
    } else {
      const res = await followEvent(event.id);
      if (res.ok) setFollowing(true);
    }
    setFollowLoading(false);
  };

  const ensureNotice = (action: () => Promise<void>) => {
    if (!data.currentUserId) {
      alert('Please sign in to contribute to this Event Room.');
      return;
    }
    if (!noticeAcknowledged) {
      setPendingAction(() => action);
      setShowNoticeModal(true);
    } else {
      action();
    }
  };

  const handleConfirmNotice = async () => {
    const res = await acknowledgeEventRoomNotice();
    if (res.ok) {
      setNoticeAcknowledged(true);
      setShowNoticeModal(false);
      if (pendingAction) {
        pendingAction();
        setPendingAction(null);
      }
    } else {
      alert('Failed to acknowledge notice. Please try again.');
    }
  };

  const handleAddRecord = () => {
    ensureNotice(async () => {
      if (!recordText.trim()) return;
      setSubmitting(true);
      setComposerError(null);

      let kind: EventRecordKind = 'prediction';
      if (isDuringPhase) kind = 'live_experience';
      if (isAfterPhase) kind = 'event_reflection';

      const res = await addEventRecord(
        event.id,
        kind,
        kind === 'prediction' ? recordSubkind : undefined,
        recordText.trim()
      );

      if (!res.ok) {
        setComposerError(res.error?.message ?? 'Failed to submit record');
      } else {
        setRecordText('');
        // Optimistic refresh
        const newRecord: EventRecordData = {
          id: res.value!,
          event_id: event.id,
          author_id: data.currentUserId!,
          author_name: 'You',
          kind,
          prediction_subkind: kind === 'prediction' ? recordSubkind : null,
          body: recordText.trim(),
          created_at: new Date().toISOString(),
          is_own: true,
        };
        setData((prev) => ({
          ...prev,
          records: [newRecord, ...prev.records],
          userPrediction: kind === 'prediction' ? newRecord : prev.userPrediction,
        }));
      }
      setSubmitting(false);
    });
  };

  const handleAddPost = () => {
    ensureNotice(async () => {
      if (!postText.trim()) return;
      setSubmitting(true);
      setComposerError(null);

      const res = await addEventPost(event.id, null, postText.trim());
      if (!res.ok) {
        setComposerError(res.error?.message ?? 'Failed to add discussion post');
      } else {
        setPostText('');
        const newPost: EventPostData = {
          id: res.value!,
          event_id: event.id,
          author_id: data.currentUserId!,
          author_name: 'You',
          body: postText.trim(),
          created_at: new Date().toISOString(),
          is_own: true,
        };
        setData((prev) => ({
          ...prev,
          posts: [newPost, ...prev.posts],
        }));
      }
      setSubmitting(false);
    });
  };

  const handleSavePostToRecord = async (postId: string) => {
    ensureNotice(async () => {
      const res = await savePostToRecord(postId);
      if (!res.ok) {
        alert(res.error?.message ?? 'Cannot save to event record in this phase');
      } else {
        alert('Post saved as an official Event Record!');
      }
    });
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-8">
      {/* Notice Modal */}
      {showNoticeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Card padding="md" className="max-w-md w-full space-y-4 bg-[var(--color-surface)] shadow-2xl">
            <Heading as="h3">Public Event Room Notice</Heading>
            <Text className="text-sm">
              <strong>Event Rooms are public.</strong> Every record and discussion posted here is visible to everyone; there is no private posting.
            </Text>
            <Text tone="muted" className="text-xs">
              By continuing, you acknowledge that contributions are public and subject to community moderation and verification rules.
            </Text>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="quiet" onClick={() => setShowNoticeModal(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={handleConfirmNotice}>
                I Understand and Agree
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Header */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge tone="neutral">{event.category}</Badge>
              <Badge tone={event.phase === 'DURING' ? 'accent' : 'neutral'}>
                Current: {event.phase}
              </Badge>
              {event.predictions_frozen && (
                <Badge tone="now">Contributions sealed</Badge>
              )}
            </div>
            <Heading as="h1" className="text-3xl font-bold tracking-tight">
              {event.title}
            </Heading>
          </div>

          <Button
            variant={following ? 'secondary' : 'primary'}
            onClick={handleFollowToggle}
            disabled={followLoading}
          >
            {following ? '✓ Following' : '+ Follow Event'}
          </Button>
        </div>

        {/* Phase Timeline & Info Bar */}
        <div className="p-4 rounded-lg bg-[var(--color-surface-alt)] border border-[var(--color-border)] space-y-2">
          <div className="flex flex-wrap items-center justify-between text-sm gap-2">
            <div>
              <span className="text-[var(--color-ink-muted)]">Starts: </span>
              <span className="font-medium">{formatLocal(new Date(event.starts_at))}</span>
            </div>
            <div>
              <span className="text-[var(--color-ink-muted)]">Ends: </span>
              <span className="font-medium">{formatLocal(new Date(event.ends_at))}</span>
            </div>
            <div>
              <span className="text-[var(--color-ink-muted)]">Contribution Cutoff: </span>
              <span className="font-medium text-warning">{localCutoffStr}</span>
            </div>
          </div>
          {event.predictions_frozen && (
            <div className="text-xs text-warning bg-warning/10 p-2 rounded">
              Early contributions for this event sealed at <strong>{localCutoffStr}</strong>. New before-event thoughts can no longer be recorded.
            </div>
          )}
        </div>
      </div>

      {/* After Phase: Reflection vs What Actually Happened Display (Req 9.18, 9.19) */}
      {isAfterPhase && (
        <Card padding="md" className="space-y-4 border-l-4 border-l-[var(--color-accent)] bg-[var(--color-surface-alt)]">
          <Heading as="h3" className="text-lg">What Actually Happened &amp; Your Reflection</Heading>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1 p-3 rounded bg-[var(--color-surface)] border border-[var(--color-border)]">
              <Text tone="muted" className="text-xs uppercase font-semibold">What Actually Happened</Text>
              <Text className="text-sm">
                {event.outcome_summary ?? 'A summary of what actually happened is being finalized.'}
              </Text>
            </div>
            <div className="space-y-1 p-3 rounded bg-[var(--color-surface)] border border-[var(--color-border)]">
              <Text tone="muted" className="text-xs uppercase font-semibold">Your Original Reflection</Text>
              {data.userPrediction ? (
                <div className="space-y-1">
                  <Text className="text-sm font-medium">{data.userPrediction.body}</Text>
                  <Text tone="muted" className="text-xs">
                    Recorded {formatLocal(new Date(data.userPrediction.created_at))} (Sealed)
                  </Text>
                </div>
              ) : (
                <Text tone="muted" className="text-sm italic">
                  No early reflection was recorded for this event.
                </Text>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Phase Navigation Tabs (Req 9.1) */}
      <div className="flex border-b border-[var(--color-border)]">
        {(['BEFORE', 'DURING', 'AFTER'] as EventPhase[]).map((tab) => {
          const isCurrent = event.phase === tab;
          const isSelected = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-6 py-3 font-medium text-sm flex items-center gap-2 border-b-2 transition-colors ${
                isSelected
                  ? 'border-[var(--color-ink)] text-[var(--color-ink)] font-semibold'
                  : 'border-transparent text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              <span>{tab === 'BEFORE' ? 'Before' : tab === 'DURING' ? 'During' : 'After'}</span>
              {isCurrent && (
                <span className="w-2 h-2 rounded-full bg-[var(--color-accent)]" title="Active Phase" />
              )}
            </button>
          );
        })}
      </div>

      {/* Composer Section (Req 9.4, 9.9, 9.12, 26.9, 26.10) */}
      <Card padding="md" className="space-y-4">
        <div className="flex items-center justify-between">
          <Heading as="h3" className="text-base font-semibold">
            {isBeforePhase
              ? event.predictions_frozen
                ? 'Contributions Sealed'
                : 'Record Your Thoughts'
              : isDuringPhase
              ? 'Share a Live Experience'
              : 'Add an Event Reflection'}
          </Heading>
          <span className="text-xs text-[var(--color-ink-muted)]">
            Public output: visible to everyone
          </span>
        </div>

        {isBeforePhase && event.predictions_frozen ? (
          <Text tone="muted" className="text-sm italic py-2">
            The cutoff for early reflections has passed. You may participate in the discussion below.
          </Text>
        ) : (
          <div className="space-y-3">
            {isBeforePhase && (
              <div className="flex gap-4 text-sm">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="subkind"
                    value="prediction"
                    checked={recordSubkind === 'prediction'}
                    onChange={() => setRecordSubkind('prediction')}
                  />
                  <span>Early reflection</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="subkind"
                    value="expectation"
                    checked={recordSubkind === 'expectation'}
                    onChange={() => setRecordSubkind('expectation')}
                  />
                  <span>Expectation</span>
                </label>
              </div>
            )}

            <textarea
              value={recordText}
              onChange={(e) => setRecordText(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder={
                isBeforePhase
                  ? 'What are your thoughts, hopes, or expectations right now? (1-2000 characters)'
                  : isDuringPhase
                  ? 'What are you witnessing right now? (1-2000 characters)'
                  : 'Looking back now, what remains? (1-2000 characters)'
              }
              className="w-full p-3 rounded border border-[var(--color-border)] bg-[var(--color-surface)] text-sm focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)]"
            />

            {composerError && (
              <Text className="text-danger text-xs">{composerError}</Text>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-[var(--color-ink-muted)]">
                {recordText.length}/2000 characters
              </span>
              <div className="flex items-center gap-3">
                <span className="text-xs text-[var(--color-ink-muted)]">
                  Posting publicly
                </span>
                <Button
                  variant="primary"
                  onClick={handleAddRecord}
                  disabled={submitting || !recordText.trim()}
                >
                  {submitting ? 'Preserving...' : 'Save Record'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Main Content: Two Distinct Sections (Req 10.10) */}
      <div className="space-y-10">
        {/* Section 1: Preserved Records */}
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
            <Heading as="h2" className="text-xl font-bold">
              Preserved Records ({data.records.length})
            </Heading>
            <span className="text-xs text-[var(--color-ink-muted)]">
              Historical archive
            </span>
          </div>

          {data.records.length === 0 ? (
            <Card padding="md" className="text-center py-8">
              <Text tone="muted" className="text-sm">
                No preserved records have been saved yet for this event.
              </Text>
            </Card>
          ) : (
            <div className="space-y-3">
              {data.records.map((rec) => (
                <Card key={rec.id} padding="md" className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">Preserved record</Badge>
                      <Badge tone="neutral">
                        {rec.kind === 'prediction'
                          ? 'Early reflection'
                          : rec.kind === 'live_experience'
                          ? 'Live experience'
                          : 'Reflection'}
                      </Badge>
                      {rec.kind === 'prediction' && event.predictions_frozen && (
                        <Badge tone="now">Contributions sealed</Badge>
                      )}
                      <span className="font-medium text-[var(--color-ink)]">
                        {rec.author_name ?? rec.author_handle ?? 'Anonymous'}
                      </span>
                    </div>
                    <span className="text-[var(--color-ink-muted)]">
                      {formatLocal(new Date(rec.created_at))}
                    </span>
                  </div>

                  <Text className="text-sm whitespace-pre-wrap">{rec.body}</Text>
                </Card>
              ))}
            </div>
          )}
        </div>

        {/* Section 2: Discussion Feed */}
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
            <Heading as="h2" className="text-xl font-bold">
              Discussion ({data.posts.length})
            </Heading>
            <span className="text-xs text-[var(--color-ink-muted)]">
              Community conversation
            </span>
          </div>

          {/* Discussion Composer */}
          <Card padding="md" className="space-y-2">
            <textarea
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              maxLength={2000}
              rows={2}
              placeholder="Join the discussion... (1-2000 characters)"
              className="w-full p-2.5 rounded border border-[var(--color-border)] bg-[var(--color-surface)] text-sm focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)]"
            />
            <div className="flex justify-between items-center text-xs">
              <span className="text-[var(--color-ink-muted)]">
                {postText.length}/2000
              </span>
              <Button
                variant="secondary"
                onClick={handleAddPost}
                disabled={submitting || !postText.trim()}
              >
                Post Reply
              </Button>
            </div>
          </Card>

          {data.posts.length === 0 ? (
            <Card padding="md" className="text-center py-8">
              <Text tone="muted" className="text-sm">
                No discussion replies yet. Start the conversation above.
              </Text>
            </Card>
          ) : (
            <div className="space-y-3">
              {data.posts.map((post) => (
                <Card key={post.id} padding="md" className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--color-ink)]">
                      {post.author_name ?? post.author_handle ?? 'Anonymous'}
                    </span>
                    <span className="text-[var(--color-ink-muted)]">
                      {formatLocal(new Date(post.created_at))}
                    </span>
                  </div>

                  <Text className="text-sm whitespace-pre-wrap">{post.body}</Text>

                  {post.is_own && (
                    <div className="pt-2 border-t border-[var(--color-border)] flex justify-end gap-2 text-xs">
                      <Button
                        variant="quiet"
                        onClick={() => handleSavePostToRecord(post.id)}
                      >
                        Save to Event Record
                      </Button>
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>

        {/* Section 3: Sources & Evidence (Milestone 11, Task 23.8) */}
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
            <div>
              <Heading as="h2" className="text-xl font-bold">
                Sources & Context ({sources.length})
              </Heading>
              <span className="text-xs text-[var(--color-ink-muted)]">
                External news, evidence, and background references
              </span>
            </div>
            <Button
              variant={showSourceForm ? 'secondary' : 'primary'}
              onClick={() => setShowSourceForm((prev) => !prev)}
            >
              {showSourceForm ? 'Close Form' : 'Save Source Link'}
            </Button>
          </div>

          {showSourceForm && (
            <SourceCardForm
              eventId={event.id}
              onSuccess={() => {
                setShowSourceForm(false);
                loadSources();
              }}
              onCancel={() => setShowSourceForm(false)}
            />
          )}

          {sources.length === 0 ? (
            <Card padding="md" className="text-center py-8">
              <Text tone="muted" className="text-sm">
                No external source cards have been saved for this event yet. Save an article or link above.
              </Text>
            </Card>
          ) : (
            <div className="space-y-3">
              {sources.map((srcCard) => (
                <SourceCardView
                  key={srcCard.id}
                  card={srcCard}
                  onUpdated={loadSources}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
