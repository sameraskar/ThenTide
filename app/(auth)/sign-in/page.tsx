import type { Metadata } from 'next';

import { PageHeader } from '@/components/page/PageHeader';
import { AUTH_COPY } from '@/features/auth/authCopy';
import { AuthMessage } from '@/features/auth/AuthMessage';
import { safeNextPath } from '@/features/auth/routeAccess';
import { SignInForm } from '@/features/auth/SignInForm';
import { pageMetadata } from '@/features/seo/metadata';

export function generateMetadata(): Metadata {
  return pageMetadata({ title: 'Sign in', description: 'Sign in to your archive.', path: '/sign-in' });
}

// Req 2.4, 2.12: `next` is honoured only as a same-origin relative path, otherwise /home (open-redirect safe).
export default async function SignInPage({ searchParams }: PageProps<'/sign-in'>) {
  const params = await searchParams;
  const raw = params.next;
  const next = safeNextPath(Array.isArray(raw) ? raw[0] : raw);
  const callbackFailed = (Array.isArray(params.error) ? params.error[0] : params.error) === 'callback';
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader eyebrow="Sign in" title={AUTH_COPY.signIn.title} description={AUTH_COPY.signIn.description} />
      {callbackFailed ? <AuthMessage tone="error">{AUTH_COPY.signIn.callbackFailed}</AuthMessage> : null}
      <SignInForm next={next} />
    </div>
  );
}
