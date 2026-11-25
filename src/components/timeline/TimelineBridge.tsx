// Capsule bridge (Req 17.3, 17.15, 13.16): connects a sealed Capsule to its future opening point. Dashed
// while SEALED, solid once OPENED. Drawn with a 2 px CSS border in token colours (future/brass for sealed,
// accent for opened). The state is also given in text for assistive technology, never by line style alone
// (Req 18.20). The only motion is the approved "bridge completion" colour transition (400 ms), applied
// through motion-safe so nothing moves under prefers-reduced-motion (Req 18.21, 18.22).
import { VisuallyHidden } from '@/components/ui/VisuallyHidden';
import { cx } from '@/components/ui/cx';
import { durationCss, easingCss } from '@/theme/motion';

import { SPINE_LINE } from './geometry';

export type BridgeVariant = 'sealed' | 'opened';
export type BridgeOrientation = 'vertical' | 'horizontal';

export const BRIDGE_DEFAULT_LABELS: Record<BridgeVariant, string> = {
  sealed: 'Sealed: a dashed bridge leads to the future opening point.',
  opened: 'Opened: a solid line connects the capsule to its opening point.',
};

const VARIANT_CLASSES: Record<BridgeVariant, string> = {
  sealed: 'border-dashed border-future',
  opened: 'border-solid border-accent',
};

const ORIENTATION_CLASSES: Record<BridgeOrientation, string> = {
  vertical: 'w-0 border-l-2',
  horizontal: 'h-0 min-w-6 flex-1 border-t-2',
};

export interface TimelineBridgeProps {
  variant: BridgeVariant;
  orientation?: BridgeOrientation;
  /** Positions the bridge on the timeline spine (absolute, full height of its group). */
  onSpine?: boolean;
  /** Text for assistive technology; defaults to a description of the variant. */
  label?: string;
  className?: string;
}

export function TimelineBridge({ variant, orientation = 'vertical', onSpine = false, label, className }: TimelineBridgeProps) {
  return (
    <span
      data-bridge={variant}
      data-orientation={orientation}
      className={cx(
        'block motion-safe:transition-colors motion-reduce:transition-none',
        ORIENTATION_CLASSES[orientation],
        VARIANT_CLASSES[variant],
        onSpine && SPINE_LINE,
        className,
      )}
      style={{ transitionDuration: durationCss('bridgeCompletion'), transitionTimingFunction: easingCss('bridgeCompletion') }}
    >
      <VisuallyHidden>{label ?? BRIDGE_DEFAULT_LABELS[variant]}</VisuallyHidden>
    </span>
  );
}
