// Timeline photo card (design PhotoCard row; concept Timeline screen): the image above the text on sm and
// beside it from md up, Newsreader title, IBM Plex Mono date line, optional status. `media` takes a
// next/image (PhotoCard-style frame) or a PlaceholderArt until real media exists. min-w-0 keeps long titles
// from widening the page at 360 px (Req 18.15).
import type { ReactNode } from 'react';

import { Card } from '@/components/ui/Card';
import { cx } from '@/components/ui/cx';
import { Heading, type HeadingLevel, Text } from '@/components/ui/Text';

export interface TimelineCardProps {
  media?: ReactNode;
  title: ReactNode;
  titleAs?: HeadingLevel;
  /** Kind of item, e.g. "Group capsule". */
  kicker?: ReactNode;
  /** Date line, e.g. <time>Opens 10 Apr 2030</time>. */
  meta?: ReactNode;
  caption?: ReactNode;
  /** Status chip (StatusLabel) or badge. */
  status?: ReactNode;
  className?: string;
}

export function TimelineCard({ media, title, titleAs = 'h3', kicker, meta, caption, status, className }: TimelineCardProps) {
  return (
    <Card as="article" padding="none" className={cx('flex min-w-0 flex-col overflow-hidden md:flex-row', className)}>
      {media ? <div className="min-w-0 md:w-2/5 md:shrink-0">{media}</div> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-4 md:p-5">
        {kicker ? (
          <Text as="p" variant="label" tone="muted">
            {kicker}
          </Text>
        ) : null}
        <Heading as={titleAs} variant="heading" className="wrap-anywhere">
          {title}
        </Heading>
        {caption ? <Text tone="muted">{caption}</Text> : null}
        {meta ? (
          <Text as="div" variant="meta" tone="muted">
            {meta}
          </Text>
        ) : null}
        {status ? <div className="pt-2">{status}</div> : null}
      </div>
    </Card>
  );
}
