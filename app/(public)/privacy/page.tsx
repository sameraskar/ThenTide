import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { BRAND } from '@/config/brand';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';

export const metadata: Metadata = { title: 'Privacy Policy' };

export default function PrivacyPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 py-8">
      <PageHeader eyebrow="Temporary notice" title="Privacy Policy" />
      <Card as="section" className="flex flex-col gap-4">
        <Text>
          {BRAND.productName} is currently an experimental MVP developed for demonstration and competition purposes. The application is not yet a public production service. Any information submitted during this demonstration may be processed by the services required to operate the application.
        </Text>
        <Text>
          This is a temporary privacy notice, not the complete Privacy Policy. A comprehensive Privacy Policy describing data collection, processing, storage, retention, and user rights will be published before the public beta or production launch.
        </Text>
      </Card>
    </div>
  );
}
