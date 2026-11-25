// Present marker (design "Timeline components"): "Now" with the local date in IBM Plex Mono. Must sit on the
// page background (text-now-text is permitted only on bg-bg).
import { Text } from '@/components/ui/Text';

export interface PresentMarkerProps {
  /** ISO date for <time dateTime>. */
  dateTime: string;
  /** Visible local date, e.g. "Today, 20 Dec 2025". */
  dateLabel: string;
}

export function PresentMarker({ dateTime, dateLabel }: PresentMarkerProps) {
  return (
    <Text as="time" variant="meta" tone="now" dateTime={dateTime} data-timeline="present-marker">
      {dateLabel}
    </Text>
  );
}
