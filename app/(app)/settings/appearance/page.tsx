import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { AppearanceForm } from '@/features/profile/AppearanceForm';

export const metadata: Metadata = { title: 'Appearance' };

// Theme preference (Req 2.10, 18.4): applied at once through next-themes and saved to the Profile through
// update_profile.
export default function AppearanceSettingsPage() {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader
        eyebrow="Appearance"
        title="Light, dark, or follow your device."
        description="System follows your operating system. The change applies immediately, without a reload."
      />
      <Card as="section" aria-label="Theme preference" className="flex flex-col gap-3">
        <AppearanceForm />
        <Text tone="muted">Applied on this device and saved to your profile.</Text>
      </Card>
    </div>
  );
}
