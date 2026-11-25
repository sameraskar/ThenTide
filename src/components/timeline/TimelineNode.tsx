// One timeline entry (Req 17.1, 17.2): a 12 px node on the spine (filled for past, now colour for the
// present day, ring for the future), a 16 px connector and the card beside it. The node's state is given
// as text for assistive technology ("Opened 1 Jan 2025"), so colour and fill are never the only signal.
import type { ReactNode } from 'react';

import { VisuallyHidden } from '@/components/ui/VisuallyHidden';
import { cx } from '@/components/ui/cx';

import { CONNECTOR_POSITION, NODE_POSITION, ROW_INSET } from './geometry';
import type { TimelinePeriod } from './TimelineGroup';

const NODE_CLASSES: Record<TimelinePeriod, string> = {
  past: 'border-2 border-accent bg-accent',
  now: 'border-2 border-now bg-now',
  future: 'border-2 border-future bg-bg',
};

const CONNECTOR_CLASSES: Record<TimelinePeriod, string> = {
  past: 'bg-accent',
  now: 'bg-now',
  future: 'bg-future',
};

export interface TimelineNodeProps {
  period: TimelinePeriod;
  /** State and date in words, e.g. "Opened 1 Jan 2025" or "Opens 10 Apr 2030". */
  accessibleLabel: string;
  children: ReactNode;
  className?: string;
}

export function TimelineNode({ period, accessibleLabel, children, className }: TimelineNodeProps) {
  return (
    <li data-node={period} className={cx('relative min-w-0', ROW_INSET, className)}>
      <span aria-hidden="true" className={cx(NODE_POSITION, 'rounded-full', NODE_CLASSES[period])} />
      <span aria-hidden="true" className={cx(CONNECTOR_POSITION, CONNECTOR_CLASSES[period])} />
      <VisuallyHidden>{accessibleLabel}</VisuallyHidden>
      {children}
    </li>
  );
}
