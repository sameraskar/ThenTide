// Vertical timeline container (Req 17.1, 17.2). Holds the Past / Now / Future groups; each group draws its
// own spine segment (solid in the accent colour for past and now, a dashed bridge for the future), so the
// line style follows the period. Left-aligned at every width: at 360 px the spine, node connector and card
// image stay visible side by side without horizontal overflow (cards are min-w-0 and fill the remaining
// width). Place it on the page background: the present marker's "Now" text uses text-now-text.
import type { ReactNode } from 'react';

import { cx } from '@/components/ui/cx';

export interface TimelineSpineProps {
  /** Accessible name of the timeline region. */
  label: string;
  children: ReactNode;
  className?: string;
}

export function TimelineSpine({ label, children, className }: TimelineSpineProps) {
  return (
    <div role="region" aria-label={label} data-timeline="spine" className={cx('relative flex min-w-0 flex-col', className)}>
      {children}
    </div>
  );
}
