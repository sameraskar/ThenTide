import type { Metadata } from 'next';

import { PlaceholderArt } from '@/components/page/PlaceholderArt';
import { SampleLabel } from '@/components/page/SampleLabel';
import { Card } from '@/components/ui/Card';
import { Icon, type IconName } from '@/components/ui/Icon';
import { LinkButton } from '@/components/ui/LinkButton';
import { Heading, Text } from '@/components/ui/Text';
import { BRAND } from '@/config/brand';
import { pageMetadata } from '@/features/seo/metadata';
import { SampleTimeline } from '@/features/timeline/SampleTimeline';

export function generateMetadata(): Metadata {
  return pageMetadata({ title: 'A time-based social archive', description: BRAND.shortDescription, path: '/' });
}

const CORE_LOOP: ReadonlyArray<{ icon: IconName; title: string; body: string }> = [
  {
    icon: 'pencil',
    title: 'Write it down now',
    body: 'Create a personal or group capsule with a clear contract and a fixed opening date.',
  },
  {
    icon: 'lock',
    title: 'Seal it',
    body: 'Contributions stay sealed until the opening. Nobody can read them early, not even the owner.',
  },
  {
    icon: 'lock-open',
    title: 'Open it later',
    body: 'When it opens, the original records sit beside what happened afterwards and what people think now.',
  },
  {
    icon: 'timeline',
    title: 'Keep the thread',
    body: 'Opened public records appear on your timeline, in Explore, in Event Rooms and in the Annual Record.',
  },
];

// Landing (Req 1.8): brand, exact tagline, the core loop, calls to action and a timeline preview built from
// clearly labelled sample content.
export default function LandingPage() {
  return (
    <div className="flex min-w-0 flex-col gap-12">
      <section aria-labelledby="landing-title" className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-3">
          <Text as="p" variant="label" tone="default" className="uppercase tracking-wide">
            {BRAND.productName}
          </Text>
          <Heading as="h1" id="landing-title" variant="display">
            Today becomes part of tomorrow.
          </Heading>
          <Text variant="heading" tone="default" data-testid="tagline" className="font-normal">
            {BRAND.tagline}
          </Text>
          <span aria-hidden="true" className="block h-1 w-16 rounded-full bg-now" />
        </div>
        <Text tone="default" className="max-w-prose">
          {BRAND.shortDescription}
        </Text>
        <div className="flex flex-wrap gap-3">
          <LinkButton href="/demo" icon="compass">
            Try the demo
          </LinkButton>
          <LinkButton href="/sign-up" variant="secondary">
            Create an account
          </LinkButton>
          <LinkButton href="/explore" variant="quiet" icon="search">
            Explore opened capsules
          </LinkButton>
        </div>
        <div className="overflow-hidden rounded-card border border-border">
          <PlaceholderArt scene="horizon" aspect="16/9" description="mountain ridge under a low sun" />
        </div>
      </section>

      <section aria-labelledby="loop-title" className="flex min-w-0 flex-col gap-4">
        <Heading as="h2" id="loop-title" variant="title">
          How it works
        </Heading>
        <ol className="grid min-w-0 gap-3 md:grid-cols-2">
          {CORE_LOOP.map((step, index) => (
            <Card as="li" key={step.title} className="flex min-w-0 gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border text-accent-text">
                <Icon name={step.icon} />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <Text as="span" variant="meta" tone="muted">
                  Step {index + 1}
                </Text>
                <Heading as="h3" variant="heading">
                  {step.title}
                </Heading>
                <Text tone="muted">{step.body}</Text>
              </div>
            </Card>
          ))}
        </ol>
      </section>

      <section aria-labelledby="preview-title" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Heading as="h2" id="preview-title" variant="title">
            What we thought, then and now
          </Heading>
          <SampleLabel />
        </div>
        <Text tone="default" className="max-w-prose">
          A timeline runs from the past through today into sealed capsules that have not opened yet. The entries
          below are sample content with placeholder illustrations.
        </Text>
        <SampleTimeline groupHeadingAs="h3" cardTitleAs="h4" />
      </section>
    </div>
  );
}
