import type { Metadata } from 'next';

import { Card } from '@/components/ui/Card';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { Icon } from '@/components/ui/Icon';
import { pageMetadata } from '@/features/seo/metadata';
import { DemoBanner } from '@/features/demo/DemoBanner';
import { DemoStartSection } from '@/features/demo/DemoStartSection';

export function generateMetadata(): Metadata {
  return pageMetadata({
    title: 'Demo',
    description: 'Try the archive in a private sandbox with its own clock, or browse the read-only showcase.',
    path: '/demo',
  });
}

export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<{ exited?: string; session?: string }>;
}) {
  const params = await searchParams;
  const justExited = params.exited === '1';
  const sessionEnded = params.session === 'ended';

  return (
    <div className="flex flex-col min-h-screen">
      <DemoBanner mode="demo" />

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-8 flex flex-col gap-8">
        {justExited && (
          <Card
            role="status"
            aria-live="polite"
            className="p-4 border-accent-text bg-surface flex items-start gap-3"
          >
            <Icon name="circle-check" className="text-accent-text shrink-0 mt-0.5" size="sm" />
            <div className="flex flex-col gap-1">
              <Heading as="h2" className="text-sm font-semibold">
                You have exited the interactive sandbox simulation
              </Heading>
              <Text tone="muted" className="text-xs">
                {sessionEnded
                  ? 'Your trial sandbox was retired and your temporary guest session was signed out. You can browse the read-only showcase or start a fresh sandbox anytime.'
                  : 'Your trial sandbox was retired and your signed-in account session remains active. You can browse the read-only showcase or start a new sandbox anytime.'}
              </Text>
            </div>
          </Card>
        )}

        <div>
          <Heading as="h1" className="text-3xl font-bold tracking-tight">
            Explore the Demo Modes
          </Heading>
          <Text tone="muted" className="mt-2 text-base max-w-2xl">
            Evaluate the full Then-vs-Now flow without waiting. Choose between a read-only showcase archive or an isolated interactive sandbox with fast-forward controls.
          </Text>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Card 1: Showcase Demo */}
          <Card className="p-6 flex flex-col justify-between gap-6 border-border bg-surface">
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs uppercase font-bold tracking-wider text-accent-text">Mode 1</span>
                <span className="text-xs px-2 py-0.5 rounded-chip bg-surface-alt font-medium text-text">Read-only</span>
              </div>
              <Heading as="h2" className="text-xl font-semibold">
                Showcase Demo
              </Heading>
              <Text tone="muted" className="text-sm">
                A complete, read-only demonstration showing group capsule snapshots before and after opening, demo event records, and a Then-vs-Now presentation with perspectives.
              </Text>
              <ul className="text-xs text-text-muted list-disc pl-4 space-y-1">
                <li>Compare &ldquo;Before opening&rdquo; and &ldquo;After opening&rdquo; snapshots</li>
                <li>Sealed payloads remain protected until opening snapshot</li>
                <li>No sign-in or session required</li>
              </ul>
            </div>

            <div>
              <LinkButton href="/demo/showcase" variant="secondary" icon="compass">
                Browse Showcase Demo
              </LinkButton>
            </div>
          </Card>

          {/* Card 2: Interactive Sandbox */}
          <Card className="p-6 flex flex-col justify-between gap-6 border-border bg-surface">
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs uppercase font-bold tracking-wider text-accent-text">Mode 2</span>
                <span className="text-xs px-2 py-0.5 rounded-chip bg-surface-alt font-medium text-text">Interactive</span>
              </div>
              <Heading as="h2" className="text-xl font-semibold">
                Interactive Sandbox
              </Heading>
              <Text tone="muted" className="text-sm">
                Your own private copy with an independent Demo Clock. Advance time to fast-forward past opening deadlines, reset to restart fresh, or exit cleanly when finished.
              </Text>
              <ul className="text-xs text-text-muted list-disc pl-4 space-y-1">
                <li>Isolated copy: changes affect only your sandbox</li>
                <li>Simulate member invitation acceptances and early-open votes</li>
                <li>Fast-forward past opening to reveal Then vs Now view instantly</li>
              </ul>
            </div>

            <DemoStartSection />
          </Card>
        </div>
      </main>
    </div>
  );
}
