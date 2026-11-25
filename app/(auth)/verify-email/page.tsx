import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { AUTH_COPY } from '@/features/auth/authCopy';
import { VerifyEmailPanel } from '@/features/auth/VerifyEmailPanel';
import { pageMetadata } from '@/features/seo/metadata';

export function generateMetadata(): Metadata {
  return pageMetadata({ title: 'Verify your email', description: 'Confirm your email address to finish creating your account.', path: '/verify-email' });
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader eyebrow="Verify your email" title={AUTH_COPY.verifyEmail.title} description={AUTH_COPY.verifyEmail.description} />
      <VerifyEmailPanel />
    </div>
  );
}
