'use client';

// Theme preference (Req 2.10, 18.4). Selecting an option applies it at once through next-themes `setTheme`
// (well inside the 300 ms limit; no network wait) and then saves it with update_profile(p_theme). If the save
// fails the theme stays applied on this device and a retry is offered. Only the latest selection is saved.
import { useRef, useState } from 'react';

import { ThemeToggle } from '@/components/shell/ThemeToggle';
import { Button } from '@/components/ui/Button';
import { AuthMessage } from '@/features/auth/AuthMessage';
import { messageFor } from '@/lib/errors';
import type { ThemePreference } from '@/theme/ThemeProvider';

import { useThemePersistence } from './ThemePersistenceProvider';

type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'failed'; text: string; value: ThemePreference };

export function AppearanceForm() {
  const { saveTheme, canPersist } = useThemePersistence();
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const latest = useRef(0);

  async function save(value: ThemePreference) {
    if (!canPersist) return;
    const ticket = ++latest.current;
    setState({ kind: 'saving' });
    const result = await saveTheme(value);
    if (ticket !== latest.current) return; // a newer selection superseded this one
    setState(result.ok ? { kind: 'saved' } : { kind: 'failed', text: messageFor(result.error.code), value });
  }

  return (
    <div className="flex flex-col gap-4">
      <ThemeToggle onSelect={(value) => void save(value)} />
      <div aria-live="polite" className="font-sans text-body text-text">
        {state.kind === 'saving' ? 'Saving to your profile.' : null}
        {state.kind === 'saved' ? 'Saved to your profile.' : null}
      </div>
      {state.kind === 'failed' ? (
        <AuthMessage
          tone="error"
          action={
            <div>
              <Button variant="secondary" onClick={() => void save(state.value)}>
                Retry saving
              </Button>
            </div>
          }
        >
          {`The theme is applied on this device, but it was not saved to your profile. ${state.text}`}
        </AuthMessage>
      ) : null}
    </div>
  );
}
