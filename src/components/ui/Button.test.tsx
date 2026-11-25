import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MIN_TARGET } from '@/theme/spacing';
import { Button, DEFAULT_LOADING_LABEL } from './Button';
import { LinkButton } from './LinkButton';

const root = resolve(import.meta.dirname, '../../..');

describe('Button', () => {
  it('renders a real <button type="button"> with its accessible name', () => {
    render(<Button>Seal capsule</Button>);
    const button = screen.getByRole('button', { name: 'Seal capsule' });
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toBeEnabled();
  });

  it('keeps an explicit submit type', () => {
    render(<Button type="submit">Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'submit');
  });

  it('uses the native disabled state and does not fire clicks', () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Request early opening
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Request early opening' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('treats aria-disabled as focusable but inert', () => {
    const onClick = vi.fn();
    render(
      <Button aria-disabled onClick={onClick}>
        Vote
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Vote' });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('shows the loading label as its accessible name, sets aria-busy and blocks clicks and submit', () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" loading loadingLabel="Sealing" onClick={onClick}>
          Seal capsule
        </Button>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Sealing' });
    expect(screen.queryByRole('button', { name: 'Seal capsule' })).toBeNull();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('has a default loading label', () => {
    render(<Button loading>Save</Button>);
    expect(screen.getByRole('button', { name: DEFAULT_LOADING_LABEL })).toBeInTheDocument();
  });

  it('calls onClick when enabled', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Continue</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('LinkButton', () => {
  it('renders an internal <a> with href through next/link', () => {
    render(<LinkButton href="/">Back to start</LinkButton>);
    const link = screen.getByRole('link', { name: 'Back to start' });
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', '/');
    expect(link).not.toHaveAttribute('rel');
  });

  it('adds rel="noopener noreferrer" to external links and keeps given rel tokens', () => {
    render(
      <LinkButton href="https://example.org/report" rel="external" variant="secondary">
        Read the report
      </LinkButton>,
    );
    const link = screen.getByRole('link', { name: 'Read the report' });
    expect(link).toHaveAttribute('href', 'https://example.org/report');
    expect(link.getAttribute('rel')?.split(' ').sort()).toEqual(['external', 'noopener', 'noreferrer']);
  });
});

describe('minimum target size (Req 18.16)', () => {
  it('Button and LinkButton carry the 44 px min-height and min-width utilities in every variant', () => {
    for (const variant of ['primary', 'secondary', 'quiet', 'danger'] as const) {
      const { unmount } = render(
        <>
          <Button variant={variant}>Act</Button>
          <LinkButton variant={variant} href="/">
            Go
          </LinkButton>
        </>,
      );
      for (const el of [screen.getByRole('button', { name: 'Act' }), screen.getByRole('link', { name: 'Go' })]) {
        expect(el).toHaveClass('min-h-target', 'min-w-target');
      }
      unmount();
    }
  });

  it('the target utility resolves to the 44 px token', () => {
    expect(MIN_TARGET).toBe(44);
    expect(readFileSync(resolve(root, 'src/theme/tokens.css'), 'utf8')).toContain('--tt-min-target: 44px;');
    expect(readFileSync(resolve(root, 'app/globals.css'), 'utf8')).toContain('--spacing-target: var(--tt-min-target);');
  });
});
