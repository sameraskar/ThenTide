// Editorial page header (concept: "MY TIMELINE" eyebrow in caps, Newsreader headline, short standfirst).
// Sits on the page background, so every text uses text-text (text-text-muted is permitted only on surface).
import type { ReactNode } from 'react';

import { Heading, Text } from '@/components/ui/Text';

export interface PageHeaderProps {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  /** Optional actions or badges below the description. */
  children?: ReactNode;
}

export function PageHeader({ eyebrow, title, description, children }: PageHeaderProps) {
  return (
    <header className="flex min-w-0 flex-col gap-3">
      {eyebrow ? (
        <Text as="p" variant="label" tone="default" className="uppercase tracking-wide">
          {eyebrow}
        </Text>
      ) : null}
      <Heading as="h1" variant="title" className="wrap-anywhere">
        {title}
      </Heading>
      {description ? (
        <Text tone="default" className="max-w-prose">
          {description}
        </Text>
      ) : null}
      {children}
    </header>
  );
}
