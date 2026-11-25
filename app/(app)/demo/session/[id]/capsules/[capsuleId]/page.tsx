import type { Metadata } from 'next';

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Heading, Text } from '@/components/ui/Text';
import { LinkButton } from '@/components/ui/LinkButton';
import { uuidOrNotFound } from '@/features/routing/guards';

export const metadata: Metadata = { title: 'Sandbox Capsule' };

export default async function DemoSessionCapsulePage({
  params,
}: PageProps<'/demo/session/[id]/capsules/[capsuleId]'>) {
  const { id, capsuleId } = await params;
  const sId = uuidOrNotFound(id);

  const isSealedOrOpened = capsuleId.includes('sealed') || capsuleId === 'tpl-cap-sealed';

  return (
    <main className="max-w-4xl mx-auto w-full px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Badge tone="accent">
              Simulation Sandbox
            </Badge>
            <Badge tone="neutral">
              {isSealedOrOpened ? 'Sealed / Opening Candidate' : 'FILLING'}
            </Badge>
          </div>
          <Heading as="h1" className="text-2xl sm:text-3xl font-bold tracking-tight">
            {isSealedOrOpened ? 'Autonomous Systems: 5-Year Vision' : 'Quarterly Strategy Huddle'}
          </Heading>
          <Text tone="muted" className="text-xs font-mono">
            Capsule Reference: {capsuleId}
          </Text>
        </div>

        <LinkButton href={`/demo/session/${sId}`} variant="secondary" icon="chevron-left">
          Back to Session
        </LinkButton>
      </div>

      <Card className="p-5 flex flex-col gap-4 border-border bg-surface">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <Heading as="h2" className="text-sm font-semibold">
            Sandbox Capsule Contract & Rules
          </Heading>
          <span className="text-xs font-mono text-text-muted">Governed by Sandbox Clock</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="text-text-muted block mb-0.5">Media Upload Policy:</span>
            <span className="font-semibold text-accent-text">Uploads are unavailable in the demo</span>
          </div>
          <div className="p-3 bg-surface-alt rounded-control">
            <span className="text-text-muted block mb-0.5">Time Evaluation:</span>
            <span className="font-semibold">Evaluated against Sandbox Demo Clock (Req 20.11)</span>
          </div>
        </div>
      </Card>

      {isSealedOrOpened ? (
        <Card className="p-6 border-border bg-surface flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <Heading as="h2" className="text-base font-semibold">
              Time Capsule Opening Flow
            </Heading>
            <Badge tone="neutral">Demo Snapshot</Badge>
          </div>

          <Text tone="muted" className="text-sm">
            Use the fast-forward control in the top bar to advance the Demo Clock to or past June 10, 2026. The Then-vs-Now presentation will display immediately within 5 seconds of the fast-forward completing.
          </Text>

          <div className="p-4 bg-surface-alt rounded-control text-xs space-y-2 border-l-2 border-accent-text">
            <p className="font-semibold">Pre-cloned Presentation Preview:</p>
            <p className="italic text-text-muted">
              "Original predictions placed beside subsequent real-world evidence and 2 distinct perspectives with demo data labels."
            </p>
          </div>
        </Card>
      ) : (
        <Card className="p-6 border-border bg-surface flex flex-col gap-4">
          <Heading as="h2" className="text-base font-semibold">
            Filling Phase Contributions
          </Heading>
          <Text tone="muted" className="text-sm">
            This capsule is accepting text reflections and source links from accepted members. Photos and external media uploads are disabled in sandbox mode.
          </Text>
        </Card>
      )}
    </main>
  );
}
