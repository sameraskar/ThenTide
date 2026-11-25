'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import {
  listRecentPublicCapsules,
  type PublicCapsuleSummary,
} from '@/features/earlyOpen/earlyOpenApi';
import { formatLocal } from '@/domain/dates/formatting';

export function PublicFeedSection() {
  const [capsules, setCapsules] = useState<PublicCapsuleSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError(null);
      const res = await listRecentPublicCapsules();
      if (!res.ok) {
        setError('Unable to load public feed at this time.');
      } else {
        setCapsules(res.value);
      }
      setLoading(false);
    }
    load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Heading as="h2">Recently Opened Capsules</Heading>
        <Text tone="muted">
          Public capsules whose opening date has arrived. Preserved memories and reflections open to all.
        </Text>
      </div>

      {loading && (
        <Card padding="md" className="text-center py-8">
          <Text tone="muted">Loading recent public capsules...</Text>
        </Card>
      )}

      {error && (
        <Card padding="md" className="border-danger py-4">
          <Text className="text-danger">{error}</Text>
        </Card>
      )}

      {!loading && !error && capsules.length === 0 && (
        <Card padding="md" className="text-center py-10 space-y-2 bg-[var(--color-surface-alt)]">
          <Heading as="h3">No Opened Capsules Yet</Heading>
          <Text tone="muted">
            Preserved group and personal capsules will appear here once their agreed Unlock Day is reached.
          </Text>
        </Card>
      )}

      {!loading && !error && capsules.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {capsules.map((c) => (
            <Card key={c.id} padding="md" className="space-y-3 flex flex-col justify-between hover:border-[var(--color-ink-muted)] transition-colors">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="neutral">{c.kind.toUpperCase()}</Badge>
                  <Text tone="muted" className="text-xs">
                    Opened {formatLocal(new Date(c.opens_at))}
                  </Text>
                </div>
                <Heading as="h3" className="text-lg">
                  <Link href={`/explore/capsules/${c.id}`} className="hover:underline">
                    {c.title}
                  </Link>
                </Heading>
                {c.description && (
                  <Text tone="muted" className="text-sm line-clamp-2">
                    {c.description}
                  </Text>
                )}
              </div>
              <div className="pt-2 border-t border-[var(--color-border)] flex items-center justify-between text-xs text-[var(--color-ink-muted)]">
                <span>{c.contribution_count} preserved entry(ies)</span>
                <Link href={`/explore/capsules/${c.id}`} className="font-medium text-[var(--color-ink)] hover:underline">
                  View capsule &rarr;
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
