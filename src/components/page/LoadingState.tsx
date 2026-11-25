// Streaming fallback for loading.tsx files: a quiet editorial placeholder with a live status message.
// No spinner animation (only the four approved animations exist, Req 18.22).
import { Text } from '@/components/ui/Text';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex min-w-0 flex-col gap-4 py-6">
      <Text as="p" variant="meta" tone="default">
        {label}
      </Text>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <span className="block h-8 w-3/4 rounded-control bg-surface-alt" />
        <span className="block h-4 w-full rounded-control bg-surface-alt" />
        <span className="block h-4 w-2/3 rounded-control bg-surface-alt" />
      </div>
    </div>
  );
}
