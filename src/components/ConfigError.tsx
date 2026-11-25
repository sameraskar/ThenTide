import type { EnvName } from '@/config/env';

type Props = {
  missing: readonly EnvName[];
  invalid: readonly EnvName[];
};

// Rendered alone by app/layout.tsx when the configuration gate fails (Req 1.11): no shell, no providers,
// no Backend request. Lists variable NAMES only and never prints a value.
export function ConfigError({ missing, invalid }: Props) {
  return (
    <main
      aria-labelledby="config-error-title"
      className="mx-auto flex min-h-dvh w-full max-w-column flex-col justify-center gap-4 bg-bg px-gutter-sm py-8 text-text md:px-gutter-md"
    >
      <h1 id="config-error-title" className="font-display text-title">
        Configuration error
      </h1>
      <p className="text-body">
        The app cannot start because required public environment variables are missing or invalid. Set them as
        described in <code className="font-mono text-meta">.env.example</code>, then rebuild and restart the
        server.
      </p>
      <ul className="flex flex-col gap-2 rounded-card border border-border bg-surface p-4">
        {missing.map((name) => (
          <li key={name} className="flex flex-wrap items-baseline gap-2">
            <code className="font-mono text-meta">{name}</code>
            <span className="text-label text-text-muted">missing</span>
          </li>
        ))}
        {invalid.map((name) => (
          <li key={name} className="flex flex-wrap items-baseline gap-2">
            <code className="font-mono text-meta">{name}</code>
            <span className="text-label text-text-muted">not a valid http(s) URL</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
