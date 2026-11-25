// src/features/demo/DemoBanner.tsx
// Persistent banner for Showcase and Sandbox screens (Req 20.5)

import React from 'react';
import { Badge } from '@/components/ui/Badge';
import { Text } from '@/components/ui/Text';

export interface DemoBannerProps {
  mode?: 'demo' | 'simulation';
  snapshotLabel?: string | null;
  className?: string;
  clockDisplay?: string | null;
}

/**
 * Renders a persistent indicator containing 'Demo' or 'Simulation'
 * and optionally the Showcase snapshot label (e.g. "Before opening" / "After opening")
 * or Demo Clock timestamp (Req 20.5).
 */
export function DemoBanner({
  mode = 'demo',
  snapshotLabel,
  className = '',
  clockDisplay,
}: DemoBannerProps) {
  const labelText = mode === 'simulation' ? 'Simulation' : 'Demo';

  return (
    <div
      role="region"
      aria-label={`${labelText} Mode Indicator`}
      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-border bg-surface-alt text-text text-sm font-medium ${className}`}
    >
      <div className="flex items-center gap-2">
        <Badge tone="accent">
          {labelText}
        </Badge>
        {snapshotLabel && (
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <span>Snapshot:</span>
            <span className="italic">{snapshotLabel}</span>
          </span>
        )}
      </div>

      {clockDisplay && (
        <div className="flex items-center gap-2 text-xs font-mono">
          <Text tone="muted" className="text-xs">Demo Clock:</Text>
          <span className="font-semibold">{clockDisplay}</span>
        </div>
      )}
    </div>
  );
}
