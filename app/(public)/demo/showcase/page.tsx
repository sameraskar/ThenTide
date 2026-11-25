import type { Metadata } from 'next';
import Link from 'next/link';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { pageMetadata } from '@/features/seo/metadata';
import { DemoBanner } from '@/features/demo/DemoBanner';

export function generateMetadata(): Metadata {
  return pageMetadata({
    title: 'Showcase Demo',
    description: 'A read-only example archive with opened capsules, Event Rooms and an Annual Record, labelled as demo data.',
    path: '/demo/showcase',
  });
}

export default function ShowcasePage() {
  return (
    <div className="flex flex-col min-h-screen">
      <DemoBanner mode="demo" />

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-8 flex flex-col gap-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Badge tone="neutral">
                Read-Only Demonstration
              </Badge>
            </div>
            <Heading as="h1" className="text-3xl font-bold tracking-tight">
              Showcase Demo
            </Heading>
            <Text tone="muted" className="mt-1 text-sm max-w-2xl">
              Seeded demo data illustrating both sides of the time-capsule lifecycle. Nothing here can be modified or fast-forwarded.
            </Text>
          </div>

          <LinkButton href="/demo" variant="secondary" icon="chevron-left">
            Back to Demo Hub
          </LinkButton>
        </div>

        {/* Section 1: Group Capsule Snapshots */}
        <section className="flex flex-col gap-4">
          <div>
            <Heading as="h2" className="text-xl font-semibold">
              Group Capsule Lifecycle Snapshots
            </Heading>
            <Text tone="muted" className="text-sm">
              The same group capsule captured at two pivotal moments: before opening and after opening.
            </Text>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Snapshot 1: Before Opening */}
            <Card className="p-6 flex flex-col justify-between gap-5 border-border bg-surface">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <Badge tone="accent">
                    Snapshot: Before opening
                  </Badge>
                  <span className="text-xs font-mono uppercase px-2 py-0.5 rounded-chip bg-surface-alt">SEALED</span>
                </div>

                <Heading as="h3" className="text-lg font-semibold">
                  Founder Predictions: The Next Decade
                </Heading>

                <Text tone="muted" className="text-sm">
                  Frozen Capsule Contract with 3 accepted personas (Maya Chen, Liam Ross, Elena Rostova). Contributions remain strictly sealed and private.
                </Text>

                <div className="p-3 bg-surface-alt rounded-control text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-text-muted">Contract:</span>
                    <span className="font-medium">Version 1 (Frozen)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Status:</span>
                    <span className="font-medium">SEALED (Countdown active)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Payloads:</span>
                    <span className="text-accent-text font-medium">Locked (Unreadable)</span>
                  </div>
                </div>
              </div>

              <div>
                <Link
                  href="/demo/showcase/capsules/00000000-0000-0000-0000-000000000101"
                  className="text-sm font-medium text-accent-text hover:underline inline-flex items-center gap-1"
                >
                  Inspect "Before opening" snapshot →
                </Link>
              </div>
            </Card>

            {/* Snapshot 2: After Opening */}
            <Card className="p-6 flex flex-col justify-between gap-5 border-border bg-surface">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <Badge tone="now">
                    Snapshot: After opening
                  </Badge>
                  <span className="text-xs font-mono uppercase px-2 py-0.5 rounded-chip bg-surface-alt font-medium">OPENED</span>
                </div>

                <Heading as="h3" className="text-lg font-semibold">
                  Founder Predictions: The Next Decade
                </Heading>

                <Text tone="muted" className="text-sm">
                  The capsule has reached its opening timestamp. Original sealed thoughts are revealed beside subsequent real-world evidence and 2 distinct perspectives.
                </Text>

                <div className="p-3 bg-surface-alt rounded-control text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-text-muted">Then vs Now:</span>
                    <span className="font-medium text-now-text">Available</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Perspectives:</span>
                    <span className="font-medium">2 Distinct Analyses</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">AI Context:</span>
                    <span className="font-medium">Labelled Demo Content</span>
                  </div>
                </div>
              </div>

              <div>
                <Link
                  href="/demo/showcase/capsules/00000000-0000-0000-0000-000000000102"
                  className="text-sm font-medium text-accent-text hover:underline inline-flex items-center gap-1"
                >
                  Inspect "After opening" snapshot →
                </Link>
              </div>
            </Card>
          </div>
        </section>

        {/* Section 2: Demo Event */}
        <section className="flex flex-col gap-4">
          <div>
            <Heading as="h2" className="text-xl font-semibold">
              Showcase Event Room
            </Heading>
            <Text tone="muted" className="text-sm">
              A canonical demo event demonstrating time-bounded phases: Before, During, and After.
            </Text>
          </div>

          <Card className="p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-border bg-surface">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <Badge tone="neutral">
                  Snapshot: After opening
                </Badge>
                <span className="text-xs font-mono px-2 py-0.5 rounded-chip bg-surface-alt">PHASE: AFTER</span>
              </div>
              <Heading as="h3" className="text-lg font-semibold">
                Autonomous Systems Global Symposium
              </Heading>
              <Text tone="muted" className="text-sm max-w-xl">
                Contains Predictions submitted beforehand, Live Experiences during the proceedings, and Post-event Reflections recorded afterwards.
              </Text>
            </div>

            <LinkButton href="/demo/showcase/events/demo-launch-showcase" variant="secondary">
              View Event Room
            </LinkButton>
          </Card>
        </section>
      </main>
    </div>
  );
}
