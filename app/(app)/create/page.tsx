import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import { LinkButton } from '@/components/ui/LinkButton';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { Heading, Text } from '@/components/ui/Text';

export const metadata: Metadata = { title: 'Create' };

export default function CreatePage() {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader
        eyebrow="Create"
        title="What do you want to keep for later?"
        description="Choose a personal capsule for yourself, or a group capsule that its members fill and open together."
      >
        <div>
          <StatusLabel kind="pending" label="Placeholder screen" />
        </div>
      </PageHeader>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <Card as="section" aria-labelledby="create-personal" className="flex flex-col gap-3">
          <Icon name="lock" className="text-accent" />
          <Heading as="h2" id="create-personal" variant="heading">
            Personal capsule
          </Heading>
          <Text tone="muted">Private by default. Fill it for 7 or 30 days, then it seals until the opening date you choose.</Text>
          <div>
            <LinkButton href="/create/personal">Start a personal capsule</LinkButton>
          </div>
        </Card>
        <Card as="section" aria-labelledby="create-group" className="flex flex-col gap-3">
          <Icon name="users" className="text-accent" />
          <Heading as="h2" id="create-group" variant="heading">
            Group capsule
          </Heading>
          <Text tone="muted">Invite members to agree on a contract, fill it together and open it on a shared date.</Text>
          <div>
            <LinkButton href="/create/group">Start a group capsule</LinkButton>
          </div>
        </Card>
      </div>
    </div>
  );
}
