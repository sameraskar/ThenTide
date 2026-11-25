import type { Metadata } from 'next';
import Link from 'next/link';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { uuidOrNotFound } from '@/features/routing/guards';
import { isUuid } from '@/features/routing/params';
import { pageMetadata, titleParam } from '@/features/seo/metadata';
import { DemoBanner } from '@/features/demo/DemoBanner';

export async function generateMetadata({ params }: PageProps<'/demo/showcase/capsules/[id]'>): Promise<Metadata> {
  const { id } = await params;
  const valid = isUuid(id);
  return pageMetadata({
    title: valid ? `Showcase capsule ${titleParam(id, 9)}` : 'Showcase capsule',
    description: 'A read-only showcase capsule (demo data).',
    path: valid ? `/demo/showcase/capsules/${id}` : '/demo/showcase',
  });
}

export default async function ShowcaseCapsulePage({ params }: PageProps<'/demo/showcase/capsules/[id]'>) {
  const id = uuidOrNotFound((await params).id);
  const isOpenedSnapshot = id === '00000000-0000-0000-0000-000000000102';
  const snapshotLabel = isOpenedSnapshot ? 'After opening' : 'Before opening';
  const status = isOpenedSnapshot ? 'OPENED' : 'SEALED';

  return (
    <div className="flex flex-col min-h-screen">
      <DemoBanner mode="demo" snapshotLabel={snapshotLabel} />

      <main className="flex-1 max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Badge tone="neutral">
                Showcase Snapshot
              </Badge>
              <Badge tone={isOpenedSnapshot ? 'now' : 'accent'}>
                {status}
              </Badge>
            </div>
            <Heading as="h1" className="text-2xl sm:text-3xl font-bold tracking-tight">
              Founder Predictions: The Next Decade
            </Heading>
            <Text tone="muted" className="text-xs font-mono">
              Capsule ID: {id}
            </Text>
          </div>

          <LinkButton href="/demo/showcase" variant="secondary" icon="chevron-left">
            Back to Showcase
          </LinkButton>
        </div>

        {/* Contract & Roster Overview */}
        <Card className="p-5 flex flex-col gap-4 border-border bg-surface">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <Heading as="h2" className="text-base font-semibold">
                Capsule Contract
              </Heading>
              <Text tone="muted" className="text-xs">
                Version 1 (Frozen and locked at sealing)
              </Text>
            </div>
            <span className="text-xs font-mono px-2 py-0.5 rounded-chip bg-surface-alt">ROSTER FROZEN</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-surface-alt rounded-control">
              <span className="text-text-muted block mb-0.5">Creator:</span>
              <span className="font-semibold">Maya Chen (@maya_chen)</span>
            </div>
            <div className="p-3 bg-surface-alt rounded-control">
              <span className="text-text-muted block mb-0.5">Accepted Members:</span>
              <span className="font-semibold">Liam Ross, Elena Rostova</span>
            </div>
            <div className="p-3 bg-surface-alt rounded-control">
              <span className="text-text-muted block mb-0.5">Opening Timestamp:</span>
              <span className="font-semibold">2026-06-10 12:00 UTC</span>
            </div>
          </div>
        </Card>

        {/* State-specific Body */}
        {!isOpenedSnapshot ? (
          /* SEALED STATE VIEW */
          <div className="flex flex-col gap-6">
            <Card className="p-6 border-border bg-surface-alt flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">🔒</span>
                <Heading as="h2" className="text-base font-semibold">
                  Sealed Contribution Protection
                </Heading>
              </div>
              <Text tone="muted" className="text-sm">
                This capsule is currently sealed. In accordance with archive integrity rules, contribution payloads, text reflections, and media attachments remain strictly confidential and unreadable by all users, including capsule members and administrators.
              </Text>
              <div className="p-3 bg-bg rounded-control border border-border text-xs font-mono text-text">
                Payload hash: sha256-e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 (Verified)
              </div>
            </Card>

            {/* Early Open Request in Sealed State */}
            <Card className="p-5 flex flex-col gap-3 border-border bg-surface">
              <div className="flex items-center justify-between">
                <Heading as="h3" className="text-sm font-semibold">
                  Early Opening Request
                </Heading>
                <Badge tone="accent">
                  PENDING (Unanimous vote required)
                </Badge>
              </div>
              <Text tone="muted" className="text-xs">
                Proposed by Liam Ross. A vote has been recorded from Maya Chen (ACCEPT). Waiting on Elena Rostova.
              </Text>
              <div className="text-xs space-y-1 p-3 bg-surface-alt rounded-control">
                <div className="flex justify-between">
                  <span>Proposed New Date:</span>
                  <span className="font-semibold">2026-06-08 12:00 UTC</span>
                </div>
                <div className="flex justify-between">
                  <span>Votes Cast:</span>
                  <span className="font-semibold">1 of 3 (Requires 3/3)</span>
                </div>
              </div>
            </Card>

            <div className="text-center pt-2">
              <Link
                href="/demo/showcase/capsules/00000000-0000-0000-0000-000000000102"
                className="text-sm text-accent-text font-medium hover:underline"
              >
                View the "After opening" snapshot of this capsule →
              </Link>
            </div>
          </div>
        ) : (
          /* OPENED STATE VIEW (Then-vs-Now Presentation) */
          <div className="flex flex-col gap-6">
            <Card className="p-6 border-border bg-surface flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-lg">📖</span>
                  <Heading as="h2" className="text-lg font-semibold">
                    Then vs Now Presentation
                  </Heading>
                </div>
                <Badge tone="neutral">
                  Demo Data
                </Badge>
              </div>

              {/* Original Sealed Content Now Visible */}
              <div className="flex flex-col gap-3">
                <span className="text-xs uppercase font-bold tracking-wider text-text-muted">Original Thoughts (Then)</span>
                <div className="p-4 bg-surface-alt rounded-control text-sm italic border-l-2 border-accent-text">
                  "By 2026, autonomous systems will coordinate complex local energy grids without manual intervention. Our team's core prediction is decentralized balancing."
                  <span className="block mt-2 text-xs font-semibold not-italic text-text-muted">— Maya Chen, sealed 2026-05-01</span>
                </div>
              </div>

              {/* Subsequent Evidence & Real World Outcome */}
              <div className="flex flex-col gap-3 mt-2">
                <span className="text-xs uppercase font-bold tracking-wider text-text-muted">What Happened (Now)</span>
                <div className="p-4 bg-surface-alt rounded-control text-sm border-l-2 border-now-text">
                  "Microgrid pilots demonstrated autonomous load shifting, but regulatory hurdles delayed wide deployment until late 2026."
                  <span className="block mt-2 text-xs font-semibold text-text-muted">Outcome Label: Partially Fulfilled</span>
                </div>
              </div>

              {/* Two Distinct Perspectives */}
              <div className="flex flex-col gap-3 mt-2">
                <span className="text-xs uppercase font-bold tracking-wider text-text-muted">Perspectives</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-surface-alt rounded-control flex flex-col gap-1">
                    <span className="font-semibold text-accent-text">Perspective 1: Optimistic Engineering</span>
                    <p className="text-text-muted">
                      Technical capability arrived earlier than projected, proving the mathematical model even with pilot constraints.
                    </p>
                  </div>
                  <div className="p-3 bg-surface-alt rounded-control flex flex-col gap-1">
                    <span className="font-semibold text-accent-text">Perspective 2: Institutional Friction</span>
                    <p className="text-text-muted">
                      Policy and grid operator approvals formed the true bottleneck, extending adoption timelines beyond original expectations.
                    </p>
                  </div>
                </div>
              </div>
            </Card>

            <div className="text-center pt-2">
              <Link
                href="/demo/showcase/capsules/00000000-0000-0000-0000-000000000101"
                className="text-sm text-accent-text font-medium hover:underline"
              >
                ← View the "Before opening" snapshot of this capsule
              </Link>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
