import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { Card } from '@/components/ui/Card';
import { Heading, Text } from '@/components/ui/Text';
import { BRAND } from '@/config/brand';

export const metadata: Metadata = { title: 'Privacy settings' };

// Req 28.13: the privacy settings state that the free-tier AI provider may use submitted content to improve its
// products and allow human review, and that Capsule content is therefore not sent to it. Copy is static.
export default function PrivacySettingsPage() {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader
        eyebrow="Privacy"
        title="What stays private."
        description="Capsule contents are sealed until opening. Nobody can read them before then, including you."
      />
      <Card as="section" aria-labelledby="privacy-ai-heading" className="flex flex-col gap-3">
        <Heading as="h2" id="privacy-ai-heading">
          AI processing
        </Heading>
        <Text>
          {BRAND.productName} uses Google Gemini on its free tier as its AI provider. A free-tier provider may use submitted content to improve its
          products and may allow human review. Capsule content is therefore never sent to it.
        </Text>
        <Text>
          Only public Event Room records and sources, and demonstration content seeded by the project owner, can be processed by the AI
          provider.
        </Text>
      </Card>
    </div>
  );
}
