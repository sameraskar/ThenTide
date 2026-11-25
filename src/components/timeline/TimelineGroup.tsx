// One period of the timeline (Req 17.1): Past, Now or Future, with a labelled chip on the spine and an
// ordered list of nodes. Past and Now draw a solid accent spine segment; Future draws a dashed bridge, the
// visual promise of sealed capsules that have not opened yet (Req 17.3). The Now group carries the present
// marker. The period is named in text (heading), never by colour alone (Req 18.20).
import { useId, type ReactNode } from 'react';

import { cx } from '@/components/ui/cx';
import type { HeadingLevel } from '@/components/ui/Text';

import { HEADER_MARKER_POSITION, ROW_INSET, SPINE_LINE } from './geometry';
import { PresentMarker, type PresentMarkerProps } from './PresentMarker';
import { TimelineBridge } from './TimelineBridge';

export type TimelinePeriod = 'past' | 'now' | 'future';

export const PERIOD_LABELS: Record<TimelinePeriod, string> = { past: 'Past', now: 'Now', future: 'Future' };

// Chip fills keep >= 4.5:1 for the label: accentText + bg label (6.17 / 6.78), nowText + bg label
// (4.88 / 4.75), text on surface-alt for the future (brass is a mark colour, not a text background).
const CHIP_CLASSES: Record<TimelinePeriod, string> = {
  past: 'border-accent-text bg-accent-text text-bg',
  now: 'border-now-text bg-now-text text-bg',
  future: 'border-future bg-surface-alt text-text',
};

const MARKER_CLASSES: Record<TimelinePeriod, string> = {
  past: 'border-2 border-accent bg-bg',
  now: 'border-2 border-now bg-now',
  future: 'border-2 border-future bg-bg',
};

export interface TimelineGroupProps {
  period: TimelinePeriod;
  headingAs?: HeadingLevel;
  /** Present marker date, shown in the Now group's header. */
  present?: PresentMarkerProps;
  /** Future group only: the bridge label for assistive technology. */
  bridgeLabel?: string;
  children?: ReactNode;
  className?: string;
}

export function TimelineGroup({ period, headingAs: H = 'h2', present, bridgeLabel, children, className }: TimelineGroupProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-period={period} className={cx('relative pb-8 last:pb-0', className)}>
      {period === 'future' ? (
        <TimelineBridge variant="sealed" onSpine label={bridgeLabel} />
      ) : (
        <span aria-hidden="true" className={cx(SPINE_LINE, 'w-0.5 bg-accent')} />
      )}
      <div className={cx('relative flex min-h-target flex-wrap items-center gap-x-3 gap-y-1', ROW_INSET)}>
        <span aria-hidden="true" className={cx(HEADER_MARKER_POSITION, 'rounded-full', MARKER_CLASSES[period])} />
        <H
          id={headingId}
          className={cx(
            'inline-flex items-center rounded-chip border px-2.5 py-0.5 font-sans text-meta font-semibold uppercase tracking-wide',
            CHIP_CLASSES[period],
          )}
        >
          {PERIOD_LABELS[period]}
        </H>
        {period === 'now' && present ? <PresentMarker {...present} /> : null}
      </div>
      <ol className="mt-3 flex min-w-0 flex-col gap-6">{children}</ol>
    </section>
  );
}
