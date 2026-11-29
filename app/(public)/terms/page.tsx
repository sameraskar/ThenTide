import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { BRAND } from '@/config/brand';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';

export const metadata: Metadata = { title: 'Terms of Service' };

export default function TermsPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 py-8">
      <PageHeader eyebrow="Temporary notice" title="Terms of Service" />
      <Card as="section" className="flex flex-col gap-4">
        <Text>
          {BRAND.productName} is currently an experimental MVP developed for demonstration and competition purposes. The application is provided as-is, may contain incomplete functionality, and is not yet a public production service.
        </Text>
        <Text>
          This is a temporary notice, not the complete Terms of Service. Full Terms of Service covering account use, user responsibilities, intellectual property, service availability, and other applicable conditions will be published before the public beta or production launch.
        </Text>
      </Card>
    </div>
  );
}
