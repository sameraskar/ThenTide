// src/features/thenNow/OpeningPresentationView.tsx
// Opening view container for Personal and Group Capsules (Task 25.10; Req 13.1, 13.14)

'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { PageHeader } from '@/components/page/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Heading, Text } from '@/components/ui/Text';
import { ThenVsNowPresentation } from './ThenVsNowPresentation';
import {
  getPresentation,
  listCapsuleContributions,
  type PresentationData,
} from './thenNowApi';

interface OpeningPresentationViewProps {
  capsuleId: string;
  isGroup?: boolean;
}

export function OpeningPresentationView({
  capsuleId,
  isGroup,
}: OpeningPresentationViewProps) {
  const [presentations, setPresentations] = useState<PresentationData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPresentations = useCallback(async () => {
    setLoading(true);
    setError(null);

    const contribRes = await listCapsuleContributions(capsuleId);
    if (!contribRes.ok || !contribRes.value) {
      setError(contribRes.error?.message || 'Failed to load capsule contributions.');
      setLoading(false);
      return;
    }

    const contribs = contribRes.value;
    if (contribs.length === 0) {
      setPresentations([]);
      setLoading(false);
      return;
    }

    const results: PresentationData[] = [];
    for (const c of contribs) {
      const presRes = await getPresentation(c.id);
      if (presRes.ok && presRes.value) {
        results.push(presRes.value);
      }
    }

    setPresentations(results);
    setLoading(false);
  }, [capsuleId]);

  useEffect(() => {
    loadPresentations();
  }, [loadPresentations]);

  const backLink = isGroup ? `/groups/${capsuleId}` : `/capsules/${capsuleId}`;

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 pb-16">
      <PageHeader
        eyebrow={isGroup ? 'Group Capsule Opening' : 'Personal Capsule Opening'}
        title="Then, beside now."
        description="The sealed past revisited with subsequent evidence, different perspectives, and present reflections."
      >
        <Link href={backLink as any}>
          <Button variant="secondary">Back to Capsule</Button>
        </Link>
      </PageHeader>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6">
        {loading && (
          <div className="p-12 text-center">
            <Text className="text-zinc-500 animate-pulse">Loading Then vs Now presentations...</Text>
          </div>
        )}

        {error && (
          <Card className="p-6 border-l-4 border-l-red-500 bg-white dark:bg-zinc-900">
            <Heading as="h3" className="text-red-600 dark:text-red-400 font-semibold mb-2">
              Unable to load presentation
            </Heading>
            <Text className="text-sm text-zinc-600 dark:text-zinc-300 mb-4">{error}</Text>
            <Button variant="secondary" onClick={loadPresentations}>
              Retry
            </Button>
          </Card>
        )}

        {!loading && !error && presentations.length === 0 && (
          <Card className="p-8 text-center bg-white dark:bg-zinc-900">
            <Heading as="h3" className="text-lg font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
              No sealed contributions found
            </Heading>
            <Text className="text-sm text-zinc-500 dark:text-zinc-400 mb-4">
              This capsule opened with no preserved text or expectation contributions.
            </Text>
            <Link href={backLink as any}>
              <Button variant="secondary">Return</Button>
            </Link>
          </Card>
        )}

        {!loading && !error && presentations.length > 0 && (
          <div className="space-y-12">
            {presentations.map((pres) => (
              <ThenVsNowPresentation
                key={pres.contribution_id}
                presentation={pres}
                onReflectionAdded={loadPresentations}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
