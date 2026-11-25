// Visible "Sample content" marker for illustrative layouts on stub screens. Sample items are never
// presented as real records: the marker sits in the heading row of every section that shows them.
import { Icon } from '@/components/ui/Icon';
import { BADGE_BASE } from '@/components/ui/Badge';
import { cx } from '@/components/ui/cx';

export const SAMPLE_LABEL = 'Sample content';

export function SampleLabel({ className }: { className?: string }) {
  return (
    <span data-sample="true" className={cx(BADGE_BASE, 'border-border bg-surface-alt text-text normal-case', className)}>
      <Icon name="info" size="sm" />
      <span className="min-w-0">{SAMPLE_LABEL}</span>
    </span>
  );
}
