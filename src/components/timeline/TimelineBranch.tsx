// Timeline branch component (Req 17.7, design "Timeline components").
// Rendered when a node has >= 2 distinct contributor Reflections or Event continuations, one entry per item.
import type { ReactNode } from 'react';

import { branchEntries } from '@/domain/timeline/branch';
import type { BranchContinuation } from '@/domain/timeline/types';
import { formatLocal } from '@/domain/dates/formatting';

export interface TimelineBranchProps {
  continuations?: BranchContinuation[];
  className?: string;
  timeZone?: string;
}

export function TimelineBranch({ continuations, className = '', timeZone }: TimelineBranchProps) {
  const entries = branchEntries({ continuations });
  if (!entries || entries.length === 0) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Contributor perspectives"
      className={`relative ml-4 mt-3 flex flex-col gap-3 border-l-2 border-dashed border-border pl-4 ${className}`}
    >
      <span className="font-sans text-xs font-semibold uppercase tracking-wider text-text-muted">
        Multiple Perspectives ({entries.length})
      </span>

      <ul className="flex flex-col gap-2.5">
        {entries.map((entry) => (
          <li
            key={entry.id}
            className="rounded-lg border border-border bg-surface-alt p-3 font-sans text-sm text-text"
          >
            <div className="flex items-center justify-between text-xs text-text-muted">
              <span className="font-bold text-text">{entry.contributorName}</span>
              <time dateTime={entry.timestamp} className="font-mono">
                {formatLocal(new Date(entry.timestamp), timeZone)}
              </time>
            </div>
            <p className="mt-1.5 text-body">{entry.text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
