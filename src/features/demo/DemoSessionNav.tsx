'use client';

// src/features/demo/DemoSessionNav.tsx
// Interactive controls header for Demo Sandbox: clock display, fast-forward, reset, and explicit exit
// Requirements: 20.5, 20.12, 20.13, 20.14, 20.16

import React, { useEffect, useMemo, useState } from 'react';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { formatLocal } from '@/domain/dates/formatting';
import { deriveFastForwardTargets } from '@/domain/demo/fastForwardTargets';
import { DemoBanner } from './DemoBanner';
import {
  exitSandbox,
  fastForwardSandbox,
  getSandboxDetails,
  resetSandbox,
  type SandboxDetails,
} from './demoApi';

export interface DemoSessionNavProps {
  sandboxId: string;
  initialClockAt: string;
}

export function DemoSessionNav({ sandboxId, initialClockAt }: DemoSessionNavProps) {
  const router = useRouter();
  const [clockAt, setClockAt] = useState(initialClockAt);
  const [isFastForwarding, setIsFastForwarding] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [customTarget, setCustomTarget] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);

  const [details, setDetails] = useState<SandboxDetails | null>(null);

  // Capsules and events of this sandbox (get_demo_session); reloaded after every clock change and for a new sandbox id.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await getSandboxDetails(sandboxId);
        if (!cancelled) setDetails(res.ok && res.value ? res.value : null);
      } catch {
        if (!cancelled) setDetails(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sandboxId, clockAt]);

  // Format clock for display
  const clockFormatted = new Date(clockAt).toUTCString();
  const busy = isFastForwarding || isResetting || isExiting;

  async function handleFastForward(targetIso: string) {
    setIsFastForwarding(true);
    setErrorMessage(null);

    try {
      const res = await fastForwardSandbox(sandboxId, targetIso);
      if (!res.ok) {
        setErrorMessage(res.error?.message || 'Fast-forward rejected. Check bounds.');
        return;
      }

      if (res.value?.clockAt) {
        setClockAt(res.value.clockAt);
      }
      setShowCustomInput(false);
      router.refresh();
    } catch {
      setErrorMessage('Unexpected error during fast-forward.');
    } finally {
      setIsFastForwarding(false);
    }
  }

  async function handleReset() {
    if (
      !window.confirm(
        'Reset Sandbox restarts this simulation from its initial template state. Any actions you simulated will be discarded. Continue?',
      )
    ) {
      return;
    }

    setIsResetting(true);
    setErrorMessage(null);

    try {
      const res = await resetSandbox(sandboxId);
      if (!res.ok) {
        setErrorMessage(res.error?.message || 'Reset failed.');
        return;
      }
      // The reset retires this sandbox and creates a NEW one (KH-3, KH-6): move to the new id so the UI never stays on the retired one.
      if (!res.value?.sandboxId) {
        setErrorMessage('Reset failed.');
        return;
      }
      if (res.value.clockAt) {
        setClockAt(res.value.clockAt);
      }
      router.replace(`/demo/session/${res.value.sandboxId}`);
    } catch {
      setErrorMessage('Unexpected error during reset.');
    } finally {
      setIsResetting(false);
    }
  }

  async function handleExit() {
    if (
      !window.confirm(
        'Exit Sandbox finishes this simulation and returns you to the Demo Hub. Anonymous trial sessions will also be signed out. Continue?',
      )
    ) {
      return;
    }

    setIsExiting(true);
    setErrorMessage(null);

    try {
      const res = await exitSandbox(sandboxId);
      if (!res.ok) {
        setErrorMessage(res.error?.message || 'Exit failed. Your sandbox remains open.');
        return;
      }

      const sessionState = res.value?.sessionEnded ? 'ended' : 'preserved';
      router.replace(`/demo?exited=1&session=${sessionState}` as Route);
      router.refresh();
    } catch {
      setErrorMessage('Unexpected error while exiting the sandbox.');
    } finally {
      setIsExiting(false);
    }
  }

  // Preset targets derived from the sandbox data (KH-17): no hard-coded dates. The database still enforces app.sandbox_ff_limit and "later than the clock".
  const targets = useMemo(
    () => (details ? deriveFastForwardTargets(details.capsules, details.events) : { eventDuring: null, eventAfter: null, opening: null }),
    [details],
  );
  const clockMs = new Date(clockAt).getTime();
  const unavailable = (target: string | null) => target === null || clockMs >= new Date(target).getTime();
  const shortDate = (iso: string | null) => (iso ? formatLocal(new Date(iso)) : 'n/a');

  return (
    // In normal flow (not sticky): the app TopBar is already sticky at top 0, and this multi-row control header (banner, wrapping buttons, optional custom-date
    // and error rows) stuck on top of it and covered page headings while scrolling. The controls stay at the top of every sandbox page.
    <header data-testid="sandbox-controls" className="border-b border-border bg-surface flex flex-col">
      <DemoBanner mode="simulation" clockDisplay={clockFormatted} />

      <div className="max-w-6xl mx-auto w-full px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-text">Sandbox Controls:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="secondary"
              onClick={() => targets.eventDuring && handleFastForward(targets.eventDuring)}
              disabled={busy || unavailable(targets.eventDuring)}
              className="text-xs"
            >
              + Event During ({shortDate(targets.eventDuring)})
            </Button>
            <Button
              variant="secondary"
              onClick={() => targets.eventAfter && handleFastForward(targets.eventAfter)}
              disabled={busy || unavailable(targets.eventAfter)}
              className="text-xs"
            >
              + Event After ({shortDate(targets.eventAfter)})
            </Button>
            <Button
              variant="primary"
              onClick={() => targets.opening && handleFastForward(targets.opening)}
              disabled={busy || unavailable(targets.opening)}
              className="text-xs"
            >
              ⏩ Fast-Forward to Opening ({shortDate(targets.opening)})
            </Button>
            <Button
              variant="quiet"
              onClick={() => setShowCustomInput(!showCustomInput)}
              disabled={busy}
              className="text-xs"
            >
              Custom Date…
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="danger"
            onClick={handleReset}
            disabled={busy}
            title="Restart this simulation from the initial template state"
            className="text-xs"
          >
            {isResetting ? 'Resetting…' : 'Reset Sandbox'}
          </Button>
          <Button
            variant="secondary"
            onClick={handleExit}
            disabled={busy}
            title="Finish this simulation and return to the Demo Hub"
            className="text-xs"
          >
            {isExiting ? 'Exiting…' : 'Exit Sandbox'}
          </Button>
        </div>
      </div>

      {showCustomInput && (
        <div className="border-t border-border px-4 py-2 bg-surface flex flex-wrap items-center gap-2 max-w-6xl mx-auto w-full">
          <label htmlFor="custom-target-input" className="text-xs text-text-muted whitespace-nowrap">
            Target ISO Date/Time:
          </label>
          <input
            id="custom-target-input"
            type="text"
            placeholder="2026-06-11T12:00:00Z"
            value={customTarget}
            onChange={(e) => setCustomTarget(e.target.value)}
            className="h-9 px-2 text-xs rounded-control border border-border bg-bg text-text w-64"
          />
          <Button
            variant="primary"
            onClick={() => customTarget && handleFastForward(customTarget)}
            disabled={!customTarget || busy}
            className="text-xs"
          >
            Apply
          </Button>
        </div>
      )}

      {errorMessage && (
        <div role="alert" className="px-4 py-1.5 bg-surface-alt text-danger text-xs border-t border-danger flex justify-between items-center">
          <Text tone="accent" className="text-xs">{errorMessage}</Text>
          <button onClick={() => setErrorMessage(null)} className="text-xs hover:underline">Dismiss</button>
        </div>
      )}
    </header>
  );
}
