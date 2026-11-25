// Small label chip (concept: "SEALED", "LIVE EVENT", "PAST / NOW / FUTURE"). rounded-chip (14 px),
// uppercase Source Sans 3. Filled tones keep >= 4.5:1 for the label:
//   neutral  text on surface-alt          light 10.90:1
//   accent   bg label on accentText fill  light 6.17:1, dark 6.78:1
//   now      bg label on nowText fill     light 4.88:1, dark 4.75:1
// A badge that conveys a status must use StatusLabel (text plus icon, Req 18.20).
import type { ReactNode } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';

export type BadgeTone = 'neutral' | 'accent' | 'now';

const TONES: Record<BadgeTone, string> = {
  neutral: 'border-border bg-surface-alt text-text',
  accent: 'border-accent-text bg-accent-text text-bg',
  now: 'border-now-text bg-now-text text-bg',
};

export const BADGE_BASE =
  'inline-flex max-w-full items-center gap-1 rounded-chip border px-2.5 py-0.5 font-sans text-meta font-semibold uppercase tracking-wide';

export interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  /** Leading decorative icon. */
  icon?: IconName;
  className?: string;
}

export function Badge({ children, tone = 'neutral', icon, className }: BadgeProps) {
  return (
    <span className={cx(BADGE_BASE, TONES[tone], className)}>
      {icon ? <Icon name={icon} size="sm" /> : null}
      <span className="min-w-0">{children}</span>
    </span>
  );
}
