'use client';

// Form-level message region for the auth screens. The live region element is always rendered so assistive
// technology announces text added later; it is focusable (tabIndex -1) so a submit can move focus to it.
// Text uses the body colour; the tone shows in the icon only (never colour alone, Req 18.20).
import type { ReactNode, Ref } from 'react';

import { Icon, type IconName } from '@/components/ui/Icon';

export type AuthMessageTone = 'error' | 'info';

const ICON: Record<AuthMessageTone, { name: IconName; className: string; prefix: string }> = {
  error: { name: 'circle-alert', className: 'text-danger', prefix: 'Error:' },
  info: { name: 'info', className: 'text-accent', prefix: '' },
};

export interface AuthMessageProps {
  tone?: AuthMessageTone;
  /** Message content; the region stays mounted and empty when absent. */
  children?: ReactNode;
  /** Optional action below the text (for example Resend). */
  action?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

export function AuthMessage({ tone = 'error', children, action, ref }: AuthMessageProps) {
  const spec = ICON[tone];
  return (
    <div ref={ref} tabIndex={-1} aria-live={tone === 'error' ? 'assertive' : 'polite'} aria-atomic="true" className="focus:outline-none focus-visible:outline-2">
      {children ? (
        <div className="flex flex-col gap-3 rounded-control border border-border bg-surface p-3 font-sans text-body text-text">
          <p className="flex items-start gap-2">
            <Icon name={spec.name} className={`mt-0.5 ${spec.className}`} />
            <span>
              {spec.prefix ? <span className="sr-only">{spec.prefix} </span> : null}
              {children}
            </span>
          </p>
          {action}
        </div>
      ) : null}
    </div>
  );
}
