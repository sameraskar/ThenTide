// Ported from the React Native ConfigErrorScreen test (task 3.11; Req 1.10, 1.11).
// ConfigError takes variable NAMES only. The value checks feed it the result of the real gate over an
// environment whose values are sentinels, so a regression that starts passing values through would show up.
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConfigError } from '@/components/ConfigError';
import { getEnvResult, REQUIRED_ENV_NAMES, validateEnv } from '@/config/env';

const SENTINEL_KEY = 'sb-sentinel-key-value-must-never-render';
const SENTINEL_URL = 'ftp://sentinel-url-value-must-never-render.example';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('ConfigError', () => {
  it('renders a main landmark and a level-1 heading', () => {
    render(<ConfigError missing={['NEXT_PUBLIC_SITE_URL']} invalid={[]} />);
    expect(screen.getByRole('main', { name: 'Configuration error' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Configuration error' })).toBeVisible();
  });

  it('names each missing variable and nothing else', () => {
    render(<ConfigError missing={['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SITE_URL']} invalid={[]} />);
    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('NEXT_PUBLIC_SUPABASE_URL');
    expect(items[0]).toHaveTextContent('missing');
    expect(items[1]).toHaveTextContent('NEXT_PUBLIC_SITE_URL');
    expect(screen.queryByText('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')).toBeNull();
  });

  it('names each invalid URL variable with its reason', () => {
    render(<ConfigError missing={[]} invalid={['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SITE_URL']} />);
    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    for (const [index, name] of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SITE_URL'].entries()) {
      expect(items[index]).toHaveTextContent(name);
      expect(items[index]).toHaveTextContent('not a valid http(s) URL');
    }
  });

  it('lists missing and invalid names together when both occur', () => {
    render(<ConfigError missing={['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']} invalid={['NEXT_PUBLIC_SITE_URL']} />);
    expect(screen.getByText('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')).toBeInTheDocument();
    expect(screen.getByText('NEXT_PUBLIC_SITE_URL')).toBeInTheDocument();
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2);
  });

  it('never renders a value from a failing environment (pure gate)', () => {
    const result = validateEnv({
      NEXT_PUBLIC_SUPABASE_URL: SENTINEL_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: SENTINEL_KEY,
      NEXT_PUBLIC_SITE_URL: '   ',
    });
    if (result.ok) throw new Error('expected the gate to fail');
    const { container } = render(<ConfigError missing={result.missing} invalid={result.invalid} />);

    expect(screen.getByText('NEXT_PUBLIC_SUPABASE_URL')).toBeInTheDocument();
    expect(screen.getByText('NEXT_PUBLIC_SITE_URL')).toBeInTheDocument();
    // The key is present and valid, so it is neither listed nor printed.
    expect(screen.queryByText('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')).toBeNull();
    const text = container.textContent ?? '';
    expect(text).not.toContain(SENTINEL_KEY);
    expect(text).not.toContain(SENTINEL_URL);
    expect(text).not.toContain('sentinel');
  });

  it('never renders a value read from process.env', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SENTINEL_URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', SENTINEL_KEY);
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    const result = getEnvResult();
    if (result.ok) throw new Error('expected the gate to fail');
    const { container } = render(<ConfigError missing={result.missing} invalid={result.invalid} />);

    const text = container.textContent ?? '';
    for (const name of [...result.missing, ...result.invalid]) expect(text).toContain(name);
    expect(text).not.toContain(SENTINEL_KEY);
    expect(text).not.toContain(SENTINEL_URL);
    expect(text).not.toContain('sentinel');
    // Only required names can appear as list entries.
    for (const item of within(screen.getByRole('list')).getAllByRole('listitem')) {
      expect(REQUIRED_ENV_NAMES.some((name) => item.textContent?.startsWith(name))).toBe(true);
    }
  });
});
