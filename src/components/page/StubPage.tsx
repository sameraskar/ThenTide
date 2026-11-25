// Route stub layout (task 3.8): editorial header, a "Placeholder screen" status and the planned content.
// Later tasks replace each stub with the real screen.
import type { ReactNode } from 'react';

import { StatusLabel } from '@/components/ui/StatusLabel';

import { PageHeader } from './PageHeader';
import { PlannedContent } from './PlannedContent';

export interface StubPageProps {
  eyebrow?: string;
  title: ReactNode;
  description: ReactNode;
  planned: readonly string[];
  note?: string;
  /** Extra editorial content (sample layouts, actions) shown after the planned-content card. */
  children?: ReactNode;
}

export const STUB_NOTE_DEFAULT = 'This is a placeholder screen. It shows no records and sends no request for data yet.';

export function StubPage({ eyebrow, title, description, planned, note = STUB_NOTE_DEFAULT, children }: StubPageProps) {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader eyebrow={eyebrow} title={title} description={description}>
        <div>
          <StatusLabel kind="pending" label="Placeholder screen" />
        </div>
      </PageHeader>
      <PlannedContent items={planned} note={note} />
      {children}
    </div>
  );
}
