// "What this screen will hold" card for route stubs. Lists the planned sections in plain words; no data,
// no Backend request. Muted text is used only inside the card (surface), never on the page background.
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import { Heading, Text } from '@/components/ui/Text';

export interface PlannedContentProps {
  items: readonly string[];
  /** Short note under the list, e.g. what the screen needs before it can show data. */
  note?: string;
}

export function PlannedContent({ items, note }: PlannedContentProps) {
  return (
    <Card as="section" aria-labelledby="planned-content-title" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Icon name="archive" className="text-accent" />
        <Heading as="h2" variant="heading" id="planned-content-title">
          What this screen will hold
        </Heading>
      </div>
      <ul className="flex list-disc flex-col gap-1.5 pl-5">
        {items.map((item) => (
          <li key={item}>
            <Text as="span">{item}</Text>
          </li>
        ))}
      </ul>
      {note ? (
        <Text tone="muted" className="border-t border-border pt-3">
          {note}
        </Text>
      ) : null}
    </Card>
  );
}
