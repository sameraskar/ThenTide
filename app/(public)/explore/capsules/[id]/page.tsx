import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { uuidOrNotFound } from '@/features/routing/guards';
import { isUuid } from '@/features/routing/params';
import { pageMetadata, titleParam } from '@/features/seo/metadata';
import { createClient } from '@/lib/supabase/server';
import { formatLocal } from '@/domain/dates/formatting';

/** Return shape of public.get_public_capsule (0017): public fields only, no owner id and no consent, moderation or check fields. */
interface PublicCapsuleResult {
  capsule: {
    id: string;
    title: string;
    description: string | null;
    kind: string;
    created_at: string;
    sealed_at: string | null;
    opens_at: string;
  };
  contributions: Array<{
    id: string;
    content_type: string;
    created_at: string;
    body_text: string | null;
    image_description: string | null;
    video_url: string | null;
    author: { handle: string | null; display_name: string | null; avatar_path: string | null } | null;
  }>;
}

export async function generateMetadata({ params }: PageProps<'/explore/capsules/[id]'>): Promise<Metadata> {
  const { id } = await params;
  const valid = isUuid(id);
  return pageMetadata({
    title: valid ? `Opened capsule ${titleParam(id, 9)}` : 'Opened capsule',
    description: 'The public output of an opened capsule: original records preserved until their agreed Unlock Day.',
    path: valid ? `/explore/capsules/${id}` : '/explore',
  });
}

export default async function PublicCapsuleDetailPage({ params }: PageProps<'/explore/capsules/[id]'>) {
  const id = uuidOrNotFound((await params).id);
  const supabase = await createClient();

  // KH-15: one SECURITY DEFINER read RPC (0017). It returns the capsule only when it is Public_Output (opened, PUBLIC_ON_OPENING, release checked,
  // scope none or showcase) and only the contributions in Public_Output (Req 14.4 to 14.7, 19.16, Property 10), with public author fields only.
  // Anything else (private, not opened, unknown id) raises TT_NOT_FOUND, which the page renders as 404.
  const { data, error } = await supabase.rpc('get_public_capsule', { p_capsule_id: id });
  const result = data as PublicCapsuleResult | null;
  if (error || !result?.capsule) {
    notFound();
  }

  const capsule = result.capsule;
  const publicEntries = result.contributions ?? [];

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-8">
      {/* Breadcrumb navigation */}
      <div className="text-xs text-[var(--color-ink-muted)]">
        <Link href="/explore" className="hover:underline">
          &larr; Back to Explore
        </Link>
      </div>

      {/* Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent">OPENED PUBLIC OUTPUT</Badge>
          <Badge tone="neutral">{capsule.kind.toUpperCase()}</Badge>
        </div>
        <Heading as="h1" className="text-3xl font-bold tracking-tight">
          {capsule.title}
        </Heading>
        {capsule.description && (
          <Text tone="muted" className="text-base">
            {capsule.description}
          </Text>
        )}
      </div>

      {/* Metadata card */}
      <Card padding="md" className="space-y-3 bg-[var(--color-surface-alt)]">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <span className="text-[var(--color-ink-muted)] block">Created</span>
            <span className="font-medium text-[var(--color-ink)]">
              {formatLocal(new Date(capsule.created_at))}
            </span>
          </div>
          <div>
            <span className="text-[var(--color-ink-muted)] block">Sealed</span>
            <span className="font-medium text-[var(--color-ink)]">
              {capsule.sealed_at ? formatLocal(new Date(capsule.sealed_at)) : 'N/A'}
            </span>
          </div>
          <div>
            <span className="text-[var(--color-ink-muted)] block">Opened (Unlock Day)</span>
            <span className="font-medium text-[var(--color-ink)]">
              {formatLocal(new Date(capsule.opens_at))}
            </span>
          </div>
        </div>
      </Card>

      {/* Public Contributions Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
          <Heading as="h2" className="text-xl font-bold">
            Preserved Public Entries ({publicEntries.length})
          </Heading>
          <span className="text-xs text-[var(--color-ink-muted)]">
            Consented public records
          </span>
        </div>

        {publicEntries.length === 0 ? (
          <Card padding="md" className="text-center py-10 space-y-2 bg-[var(--color-surface-alt)]">
            <Heading as="h3">No Public Entries</Heading>
            <Text tone="muted">
              This capsule opened with no publicly consented contributions.
            </Text>
          </Card>
        ) : (
          <div className="space-y-4">
            {publicEntries.map((entry) => {
              const textContent = entry.body_text ?? entry.image_description ?? entry.video_url ?? '';

              return (
                <Card key={entry.id} padding="md" className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--color-ink)]">
                      {entry.author?.display_name ?? entry.author?.handle ?? 'Member'}
                    </span>
                    <span className="text-[var(--color-ink-muted)]">
                      Preserved {formatLocal(new Date(entry.created_at))}
                    </span>
                  </div>

                  <Text className="text-sm whitespace-pre-wrap">{textContent}</Text>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
