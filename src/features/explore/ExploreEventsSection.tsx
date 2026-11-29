'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Heading, Text } from '@/components/ui/Text';
import { formatLocal } from '@/domain/dates/formatting';
import { EVENT_CATEGORY_OPTIONS, eventCategoryLabel } from '@/domain/events/types';
import { listExploreEvents, type ExploreEventItem } from './exploreApi';

export function ExploreEventsSection() {
  const [events, setEvents] = useState<ExploreEventItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchEvents = async (cat?: string) => {
    setLoading(true);
    setError(null);
    const res = await listExploreEvents(cat || undefined);
    if (!res.ok) {
      setError('Unable to load canonical events at this time.');
    } else {
      setEvents(res.value ?? []);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchEvents(selectedCategory);
  }, [selectedCategory]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Heading as="h2" className="text-2xl font-bold">
            Canonical Events & Event Rooms
          </Heading>
          <Text tone="muted">
            Shared moments in history. Record your thoughts before they happen, share experiences live, and preserve reflections after.
          </Text>
        </div>

        {/* Category Filter (Req 8.15) */}
        <div className="flex items-center gap-2">
          <label htmlFor="event-cat-filter" className="text-xs font-medium text-[var(--color-ink-muted)]">
            Category:
          </label>
          <select
            id="event-cat-filter"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="p-2 text-sm rounded border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--color-ink)]"
          >
            <option value="">All Categories</option>
            {EVENT_CATEGORY_OPTIONS.map((category) => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && (
        <Card padding="md" className="text-center py-8">
          <Text tone="muted">Loading events...</Text>
        </Card>
      )}

      {error && (
        <Card padding="md" className="border-danger py-4">
          <Text className="text-danger">{error}</Text>
        </Card>
      )}

      {/* Category Empty State (Req 8.19) */}
      {!loading && !error && events.length === 0 && (
        <Card padding="md" className="text-center py-10 space-y-2 bg-[var(--color-surface-alt)]">
          <Heading as="h3">No Events Found</Heading>
          <Text tone="muted">
            {selectedCategory
              ? `There are currently no canonical events in the "${selectedCategory}" category.`
              : 'No canonical events are currently scheduled.'}
          </Text>
          {selectedCategory && (
            <div className="pt-2">
              <Button variant="secondary" onClick={() => setSelectedCategory('')}>
                Show All Categories
              </Button>
            </div>
          )}
        </Card>
      )}

      {!loading && !error && events.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {events.map((e) => (
            <Card
              key={e.id}
              padding="md"
              className="space-y-3 flex flex-col justify-between hover:border-[var(--color-ink-muted)] transition-colors"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge tone="neutral">{eventCategoryLabel(e.category)}</Badge>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={e.phase === 'DURING' ? 'accent' : 'neutral'}>
                      {e.phase}
                    </Badge>
                    {e.predictions_frozen && (
                      <Badge tone="now">Contributions sealed</Badge>
                    )}
                  </div>
                </div>

                <Heading as="h3" className="text-lg font-semibold">
                  <Link href={`/events/${e.slug}`} className="hover:underline">
                    {e.title}
                  </Link>
                </Heading>

                <div className="text-xs text-[var(--color-ink-muted)] space-y-0.5">
                  <div>Starts: {formatLocal(new Date(e.starts_at))}</div>
                  <div>Ends: {formatLocal(new Date(e.ends_at))}</div>
                </div>
              </div>

              <div className="pt-2 border-t border-[var(--color-border)] flex items-center justify-between text-xs text-[var(--color-ink-muted)]">
                <span>{e.is_following ? 'Following' : ''}</span>
                <Link
                  href={`/events/${e.slug}`}
                  className="font-medium text-[var(--color-ink)] hover:underline"
                >
                  Enter Event Room &rarr;
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
