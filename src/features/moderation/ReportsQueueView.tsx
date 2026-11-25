'use client';

// src/features/moderation/ReportsQueueView.tsx
// Admin review queue component listing OPEN reports oldest first (Task 27.6)
// Requirements: 19.5, 19.6, 27.36

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { ReportItem } from '@/domain/moderation/types';
import { REPORT_CATEGORY_LABELS } from '@/domain/moderation/types';
import { adminListReports } from './moderationApi';
import { Badge, Button, Card, Heading, StatusLabel, Text } from '@/components/ui';
import { formatLocal } from '@/domain/dates/formatting';

export function ReportsQueueView() {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isForbidden, setIsForbidden] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const fetchReports = async (cursor?: string | null) => {
    if (!cursor) setLoading(true);
    else setLoadingMore(true);

    const res = await adminListReports(cursor, 20);

    if (!cursor) setLoading(false);
    else setLoadingMore(false);

    if (!res.ok) {
      if (res.error?.code === 'TT_FORBIDDEN') {
        setIsForbidden(true);
      } else {
        setError(res.error?.message || 'Failed to load report queue.');
      }
      return;
    }

    if (res.value) {
      if (cursor) {
        setReports((prev) => [...prev, ...res.value!.items]);
      } else {
        setReports(res.value.items);
      }
      setHasMore(res.value.hasMore);
      setNextCursor(res.value.nextCursor || null);
    }
  };

  useEffect(() => {
    fetchReports();
  }, []);

  if (isForbidden) {
    return (
      <Card className="p-8 text-center space-y-4 max-w-lg mx-auto bg-surface border-border">
        <Heading as="h2" tone="accent">
          Access Denied
        </Heading>
        <Text tone="muted">
          You must be an administrator to access the moderation review queue. This attempt has been logged.
        </Text>
        <div className="pt-2">
          <Link href="/home" className="text-teal hover:underline text-sm font-medium">
            Return to Home
          </Link>
        </div>
      </Card>
    );
  }

  if (loading) {
    return (
      <div className="p-8 text-center">
        <Text tone="muted">Loading review queue...</Text>
      </div>
    );
  }

  if (error) {
    return (
      <Card className="p-6 space-y-4 max-w-lg mx-auto bg-surface border-border">
        <Heading as="h3">Error loading reports</Heading>
        <Text className="text-danger">{error}</Text>
        <Button onClick={() => fetchReports()} variant="secondary">
          Retry
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <Heading as="h2">Moderation Queue</Heading>
        <Text tone="muted" className="text-sm">
          Open reports ordered oldest first. Each action is recorded in the audit log.
        </Text>
      </div>

      {reports.length === 0 ? (
        <Card className="p-8 text-center bg-surface border-border">
          <Heading as="h3">Queue Empty</Heading>
          <Text tone="muted" className="mt-2">
            No reports currently require review.
          </Text>
        </Card>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => (
            <Card key={report.id} className="p-5 space-y-3 bg-surface border-border">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone="accent">
                    {REPORT_CATEGORY_LABELS[report.category] || report.category}
                  </Badge>
                  <StatusLabel kind="pending" label={report.status} />
                  <span className="text-xs uppercase tracking-wider text-text-muted">
                    {report.target_type}
                  </span>
                </div>
                <Text tone="muted" className="text-sm">
                  {formatLocal(new Date(report.created_at))}
                </Text>
              </div>

              <div className="space-y-1">
                <Text className="text-sm" tone="muted">
                  Reporter:{' '}
                  {report.source === 'system_content_check' ? (
                    <span className="font-semibold text-ember">System Content Check</span>
                  ) : (
                    report.reporter_handle ? `@${report.reporter_handle}` : 'Authenticated user'
                  )}
                </Text>
                {report.comment && (
                  <Text className="text-sm bg-surface-alt p-2 rounded border border-border/50">
                    &ldquo;{report.comment}&rdquo;
                  </Text>
                )}
              </div>

              <div className="flex justify-end pt-2">
                <Link
                  href={`/admin/reports/${report.id}`}
                  className="px-4 py-2 text-sm font-medium rounded bg-teal text-white hover:bg-teal/90 transition-colors"
                >
                  Review Report &rarr;
                </Link>
              </div>
            </Card>
          ))}

          {hasMore && (
            <div className="text-center pt-4">
              <Button
                onClick={() => fetchReports(nextCursor)}
                variant="secondary"
                loading={loadingMore}
                loadingLabel="Loading more..."
              >
                Load More Reports
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
