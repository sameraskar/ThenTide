import type { Metadata, Route } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/page/PageHeader';
import { Card } from '@/components/ui/Card';
import { Icon, type IconName } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import { SignOutButton } from '@/features/auth/SignOutButton';

export const metadata: Metadata = { title: 'Settings' };

const SECTIONS: ReadonlyArray<{ href: Route; icon: IconName; title: string; body: string }> = [
  { href: '/settings/profile', icon: 'user', title: 'Profile', body: 'Handle, display name, bio and avatar.' },
  { href: '/settings/appearance', icon: 'sun', title: 'Appearance', body: 'System, light or dark theme.' },
  { href: '/settings/privacy', icon: 'lock', title: 'Privacy', body: 'What is public and how AI processing is handled.' },
];

export default function SettingsPage() {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader eyebrow="Settings" title="Your account." description="Profile, appearance and privacy." />
      <ul className="flex flex-col gap-3">
        {SECTIONS.map((s) => (
          <li key={s.href}>
            <Card padding="none">
              <Link href={s.href} className="flex min-h-target items-center gap-3 p-4 text-text no-underline md:p-5">
                <Icon name={s.icon} className="text-accent" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-display text-heading">{s.title}</span>
                  <Text as="span" tone="muted">
                    {s.body}
                  </Text>
                </span>
                <Icon name="chevron-right" />
              </Link>
            </Card>
          </li>
        ))}
      </ul>
      <SignOutButton />
    </div>
  );
}
