'use client';

// Theme preference control (Req 18.4): a native radio group (fieldset + legend), so arrow keys, focus and
// the checked state come from the browser and the selected option is shown by the radio mark and a bold
// label, not by colour alone. The stored preference is only known on the client (next-themes reads local
// storage), so the server render and the first client render show the same placeholder: all options
// disabled and none checked. After mount the real preference is checked; nothing mismatches on hydration.
import { useTheme } from 'next-themes';
import { useId, useSyncExternalStore } from 'react';

import { cx } from '@/components/ui/cx';
import { Icon, type IconName } from '@/components/ui/Icon';
import { useThemePersistence } from '@/features/profile/ThemePersistenceProvider';
import { THEME_PREFERENCES, type ThemePreference } from '@/theme/ThemeProvider';

const OPTIONS: Record<ThemePreference, { label: string; icon: IconName }> = {
  system: { label: 'System', icon: 'monitor' },
  light: { label: 'Light', icon: 'sun' },
  dark: { label: 'Dark', icon: 'moon' },
};

const noopSubscribe = () => () => {};

/** False during the server render and hydration, true afterwards. */
function useMounted(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

function isPreference(value: string | undefined): value is ThemePreference {
  return (THEME_PREFERENCES as readonly string[]).includes(value ?? '');
}

export interface ThemeToggleProps {
  className?: string;
  /** Called after the theme was applied locally. */
  onSelect?: (value: ThemePreference) => void;
  /** Optional override to disable profile persistence (e.g. for purely local toggles). */
  disablePersist?: boolean;
}

export function ThemeToggle({ className, onSelect, disablePersist }: ThemeToggleProps) {
  const { theme, setTheme } = useTheme();
  const { canPersist, saveTheme } = useThemePersistence();
  const mounted = useMounted();
  const name = useId();
  const current: ThemePreference | null = mounted ? (isPreference(theme) ? theme : 'system') : null;

  return (
    <fieldset className={cx('min-w-0', className)} aria-busy={mounted ? undefined : true} data-mounted={mounted ? 'true' : 'false'}>
      <legend className="mb-1 font-sans text-label text-text">Theme</legend>
      <div className="flex flex-wrap gap-1">
        {THEME_PREFERENCES.map((value) => {
          const option = OPTIONS[value];
          const checked = current === value;
          return (
            <label
              key={value}
              className={cx(
                'inline-flex min-h-target min-w-target cursor-pointer items-center gap-2 rounded-control border px-3 font-sans text-label text-text',
                'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus',
                checked ? 'border-accent-text font-bold' : 'border-border font-normal',
                !mounted && 'cursor-default',
              )}
            >
              <input
                type="radio"
                name={name}
                value={value}
                checked={checked}
                disabled={!mounted}
                onChange={() => {
                  setTheme(value);
                  if (onSelect) {
                    onSelect(value);
                  } else if (canPersist && !disablePersist) {
                    void saveTheme(value);
                  }
                }}
                className="size-4 accent-accent-text focus-visible:outline-none"
              />
              <Icon name={option.icon} size="sm" />
              <span>{option.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
