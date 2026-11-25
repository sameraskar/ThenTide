import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { AUTH_COPY } from '@/features/auth/authCopy';
import { SignUpForm } from '@/features/auth/SignUpForm';
import { pageMetadata } from '@/features/seo/metadata';

export function generateMetadata(): Metadata {
  return pageMetadata({ title: 'Create an account', description: 'Create an account to start your own archive.', path: '/sign-up' });
}

export default function SignUpPage() {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader eyebrow="Create an account" title={AUTH_COPY.signUp.title} description={AUTH_COPY.signUp.description} />
      <SignUpForm />
    </div>
  );
}
