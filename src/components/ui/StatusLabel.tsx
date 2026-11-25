// Status indicator (Req 18.20): every status is a text label plus an icon, never colour alone.
// The label text stays in the body colour on surface-alt (>= 4.5:1 in both themes); the status colour
// is applied only to the icon and a 1 px border, which are marks rather than text (design contrast table).
// Concept reference: "Accepted" chips with a check icon, the SEALED chip on the frozen prediction.
import { cx } from './cx';
import { Icon, type IconName } from './Icon';

export const STATUS_KINDS = ['sealed', 'opened', 'filling', 'pending', 'unavailable', 'success', 'warning', 'danger'] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

interface StatusSpec {
  icon: IconName;
  defaultLabel: string;
  /** Token utility for the icon colour. */
  iconTone: string;
  /** Token utility for the chip border. */
  borderTone: string;
}

export const STATUS_SPECS: Record<StatusKind, StatusSpec> = {
  sealed: { icon: 'lock', defaultLabel: 'Sealed', iconTone: 'text-now', borderTone: 'border-now' },
  opened: { icon: 'lock-open', defaultLabel: 'Opened', iconTone: 'text-accent', borderTone: 'border-accent' },
  filling: { icon: 'pencil', defaultLabel: 'Filling', iconTone: 'text-accent', borderTone: 'border-accent' },
  pending: { icon: 'clock', defaultLabel: 'Pending', iconTone: 'text-future', borderTone: 'border-future' },
  // Decorative icon (non-text mark) on surface-alt: light 3.85:1, dark 6.67:1, >= 3:1 for graphics; the label stays text-text.
  unavailable: { icon: 'circle-slash', defaultLabel: 'Unavailable', iconTone: 'text-text-muted', borderTone: 'border-border' },
  success: { icon: 'circle-check', defaultLabel: 'Success', iconTone: 'text-success', borderTone: 'border-success' },
  warning: { icon: 'triangle-alert', defaultLabel: 'Warning', iconTone: 'text-warning', borderTone: 'border-warning' },
  danger: { icon: 'octagon-alert', defaultLabel: 'Problem', iconTone: 'text-danger', borderTone: 'border-danger' },
};

export interface StatusLabelProps {
  kind: StatusKind;
  /** Visible text; defaults to the kind's label. An empty string falls back to the default. */
  label?: string;
  className?: string;
}

export function StatusLabel({ kind, label, className }: StatusLabelProps) {
  const spec = STATUS_SPECS[kind];
  const text = label && label.trim() !== '' ? label : spec.defaultLabel;
  return (
    <span
      data-status={kind}
      className={cx(
        'inline-flex max-w-full items-center gap-1.5 rounded-chip border bg-surface-alt px-2.5 py-0.5 font-sans text-meta font-semibold text-text',
        spec.borderTone,
        className,
      )}
    >
      <Icon name={spec.icon} size="sm" className={spec.iconTone} />
      <span className="min-w-0">{text}</span>
    </span>
  );
}
