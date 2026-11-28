'use client';

import { useEffect, useState } from 'react';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cx } from '@/components/ui/cx';
import { Icon } from '@/components/ui/Icon';
import { LinkButton } from '@/components/ui/LinkButton';
import { Heading, Text } from '@/components/ui/Text';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { VisuallyHidden } from '@/components/ui/VisuallyHidden';
import {
  PresentMarker,
  TimelineCard,
  TimelineGroup,
  TimelineNode,
  TimelineBranch,
} from '@/components/timeline';
import { formatLocal } from '@/domain/dates/formatting';
import { groupTimeline } from '@/domain/timeline/group';
import type { TimelineFilter, TimelineItem } from '@/domain/timeline/types';
import { fetchTimelineItems } from '@/features/timeline/timelineApi';
import { SampleTimeline } from '@/features/timeline/SampleTimeline';
import { messageFor } from '@/lib/errors';

const FILTERS: readonly TimelineFilter[] = ['All', 'Mine', 'Groups', 'Events'] as const;

// Empty state per filter: a filtered view with no match must not claim that the whole timeline is empty.
const EMPTY_COPY: Record<TimelineFilter, { heading: string; body: string }> = {
  All: {
    heading: 'Your timeline is waiting.',
    body: 'Create your first personal capsule to preserve your thoughts, expectations and reflections at this moment.',
  },
  Mine: {
    heading: 'Nothing you created yet.',
    body: 'Capsules you create and event records you write appear here.',
  },
  Groups: {
    heading: 'No group capsules on your timeline.',
    body: 'Group capsules you belong to appear here once you create one or accept an invitation.',
  },
  Events: {
    heading: 'No event records on your timeline.',
    body: 'Early reflections, live experiences and after-event notes you add in an Event Room appear here, together with capsules linked to an event.',
  },
};

export default function TimelinePage() {
  const [filter, setFilter] = useState<TimelineFilter>('All');
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadItems() {
    setLoading(true);
    setErrorMsg(null);
    const res = await fetchTimelineItems(filter);
    setLoading(false);
    if (res.ok) {
      setItems(res.items);
    } else {
      // If table/RPC is not yet migrated, display error with sample preview
      setErrorMsg(messageFor(res.error.code));
    }
  }

  useEffect(() => {
    loadItems();
  }, [filter]);

  const timeZone = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
  const grouping = groupTimeline(items, Date.now(), timeZone, filter);
  const hasItems = items.length > 0;

  // Sandbox items are grouped against their Demo_Clock (groupTimeline / referenceTimeMs); every other item against real time. When every item comes
  // from a sandbox (the demo operator's view) the present marker shows that clock, labelled as a simulation (Req 20.5); otherwise the real date.
  const sandboxClock = hasItems && items.every((i) => i.sandboxClockAt) ? (items[0]?.sandboxClockAt ?? null) : null;
  const presentDate = sandboxClock ? new Date(sandboxClock) : new Date();
  const presentLabel = sandboxClock
    ? `Simulation clock, ${formatLocal(presentDate, timeZone)}`
    : `Today, ${formatLocal(presentDate, timeZone)}`;
  const metaFor = (item: TimelineItem) =>
    `${formatLocal(new Date(item.timestamp), timeZone)}${item.sandboxClockAt ? ' (Simulation)' : ''}`;

  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-8">
      <PageHeader
        eyebrow="My timeline"
        title="A timeline for your thoughts, questions and tomorrows."
        description="Past records, today, and sealed capsules waiting for their opening date, on one vertical line."
      >
        <div className="flex flex-wrap items-center gap-3">
          <LinkButton href="/create/personal" icon="plus">
            Create capsule
          </LinkButton>
        </div>
      </PageHeader>

      {/* Filter Selector (Req 17.4) */}
      <div className="flex flex-col gap-2">
        <label htmlFor="timeline-filters-list" className="font-sans text-label text-text">
          Filters
        </label>
        <ul id="timeline-filters-list" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => {
            const isSelected = filter === f;
            return (
              <li key={f}>
                <button
                  type="button"
                  onClick={() => setFilter(f)}
                  className={cx(
                    'inline-flex min-h-target items-center gap-1.5 rounded-chip border px-4 font-sans text-label transition-colors',
                    isSelected
                      ? 'border-accent-text bg-accent-text font-bold text-bg'
                      : 'border-border bg-surface-alt font-normal text-text hover:bg-surface',
                  )}
                >
                  {isSelected ? <Icon name="circle-check" size="sm" /> : null}
                  {f}
                  {isSelected ? <VisuallyHidden>(selected)</VisuallyHidden> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {errorMsg ? (
        <Card as="section" className="border-danger/30 bg-surface p-6">
          <div className="flex flex-col gap-3">
            <Heading as="h2" className="text-danger">
              Unable to load live timeline
            </Heading>
            <Text tone="muted">
              {errorMsg}. Database migrations for timeline RPCs may not be applied yet. Below is a preview of the timeline layout.
            </Text>
            <div>
              <Button variant="secondary" onClick={loadItems}>
                Retry loading
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {/* Live Timeline Render if records exist */}
      {hasItems ? (
        <div className="relative flex flex-col gap-8 pl-4 sm:pl-6">
          {/* Future Section (Sealed capsules awaiting opening) */}
          {grouping.future.length > 0 ? (
            <TimelineGroup period="future" headingAs="h2">
              <ol className="flex flex-col gap-6">
                {grouping.future.map((item) => (
                  <TimelineNode
                    key={item.id}
                    period="future"
                    accessibleLabel={`Future opening: ${item.title}`}
                  >
                    <TimelineCard
                      title={item.title}
                      meta={metaFor(item)}
                      caption={item.summary}
                      status={
                        item.kind === 'capsule_sealed' ? (
                          <StatusLabel kind="sealed" label="Sealed" />
                        ) : (
                          <StatusLabel kind="filling" label="Filling" />
                        )
                      }
                    />
                  </TimelineNode>
                ))}
              </ol>
            </TimelineGroup>
          ) : null}

          {/* Now: items of the current local day with the present marker (Req 17.1). Before 2026-11-26 the Now group was computed but never rendered,
              so items dated today disappeared; the marker alone is kept when there are none. */}
          {grouping.now.length > 0 ? (
            <TimelineGroup
              period="now"
              headingAs="h2"
              present={{ dateTime: presentDate.toISOString(), dateLabel: presentLabel }}
            >
              {grouping.now.map((item) => (
                <TimelineNode key={item.id} period="now" accessibleLabel={`Today: ${item.title}`}>
                  <TimelineCard
                    title={item.title}
                    meta={metaFor(item)}
                    caption={item.summary}
                    status={
                      item.kind === 'capsule_sealed' ? (
                        <StatusLabel kind="sealed" label="Sealed" />
                      ) : item.kind === 'capsule_opened' ? (
                        <StatusLabel kind="opened" label="Opened" />
                      ) : undefined
                    }
                  />
                </TimelineNode>
              ))}
            </TimelineGroup>
          ) : (
            <div className="my-4">
              <PresentMarker
                dateTime={presentDate.toISOString()}
                dateLabel={presentLabel}
              />
            </div>
          )}

          {/* Past Section */}
          {grouping.past.length > 0 ? (
            <TimelineGroup period="past" headingAs="h2">
              <ol className="flex flex-col gap-6">
                {grouping.past.map((item) => (
                  <TimelineNode
                    key={item.id}
                    period="past"
                    accessibleLabel={`Past record: ${item.title}`}
                  >
                    <div className="flex flex-col gap-2">
                      <TimelineCard
                        title={item.title}
                        meta={metaFor(item)}
                        caption={item.summary}
                        status={
                          item.kind === 'capsule_opened' ? (
                            <StatusLabel kind="opened" label="Opened" />
                          ) : undefined
                        }
                      />
                      {item.continuations && item.continuations.length >= 2 ? (
                        <TimelineBranch continuations={item.continuations} timeZone={timeZone} />
                      ) : null}
                    </div>
                  </TimelineNode>
                ))}
              </ol>
            </TimelineGroup>
          ) : null}
        </div>
      ) : null}

      {/* Empty State / Concept Preview when no items returned */}
      {!loading && !hasItems ? (
        <section aria-labelledby="timeline-empty-heading" className="flex flex-col gap-6">
          <Card as="section" className="flex flex-col items-center justify-center p-8 text-center">
            <Icon name="archive" size="lg" className="mb-3 text-text-muted" />
            <Heading as="h2" id="timeline-empty-heading">
              {EMPTY_COPY[filter].heading}
            </Heading>
            <Text tone="muted" className="mt-1 max-w-md">
              {EMPTY_COPY[filter].body}
            </Text>
            <div className="mt-4">
              <LinkButton href="/create/personal" icon="plus">
                Create personal capsule
              </LinkButton>
            </div>
          </Card>

          <div className="mt-6 flex flex-col gap-4">
            <Heading as="h2" tone="muted">
              Sample timeline layout
            </Heading>
            <SampleTimeline groupHeadingAs="h3" cardTitleAs="h4" />
          </div>
        </section>
      ) : null}
    </div>
  );
}
