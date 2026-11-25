// Editorial not-found message, shared by app/not-found.tsx (unmatched URLs, no shell) and the route-group
// not-found pages (notFound() from a page, inside the shell).
import { TimelineBridge } from '@/components/timeline/TimelineBridge';
import { LinkButton } from '@/components/ui/LinkButton';
import { Heading, Text } from '@/components/ui/Text';

export const NOT_FOUND_HEADING = 'This page is not in the archive.';

export function NotFoundContent() {
  return (
    <div className="flex min-w-0 flex-col gap-6 py-6">
      <Text as="p" variant="label" tone="default" className="uppercase tracking-wide">
        Page not found
      </Text>
      <Heading as="h1" variant="display">
        {NOT_FOUND_HEADING}
      </Heading>
      <div className="flex max-w-xs items-center gap-2">
        <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-accent" />
        <TimelineBridge variant="sealed" orientation="horizontal" label="A dashed line that leads nowhere." />
        <span aria-hidden="true" className="size-3 shrink-0 rounded-full border-2 border-future" />
      </div>
      <Text tone="default" className="max-w-prose">
        The address may be mistyped, or the page may have moved. Nothing sealed is ever shown here.
      </Text>
      <div className="flex flex-wrap gap-3">
        <LinkButton href="/">Go to the start page</LinkButton>
        <LinkButton href="/explore" variant="secondary" icon="search">
          Explore
        </LinkButton>
      </div>
    </div>
  );
}
