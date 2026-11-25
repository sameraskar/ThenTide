import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Field } from './Field';

describe('Field', () => {
  it('associates the label with the input', () => {
    render(<Field label="Display name" name="displayName" />);
    const input = screen.getByRole('textbox', { name: 'Display name' });
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveAttribute('type', 'text');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it('links hint and error through aria-describedby and sets aria-invalid', () => {
    render(<Field label="Handle" hint="3 to 30 characters" error="That handle is already in use." />);
    const input = screen.getByRole('textbox', { name: 'Handle' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('3 to 30 characters Error: That handle is already in use.');
    const ids = input.getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();
    expect(screen.getByText('That handle is already in use.').closest('p')?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps a caller-supplied aria-describedby id', () => {
    render(
      <>
        <p id="extra">Shown on your profile.</p>
        <Field label="Bio" multiline aria-describedby="extra" hint="Up to 280 characters" />
      </>,
    );
    const textarea = screen.getByRole('textbox', { name: 'Bio' });
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea.getAttribute('aria-describedby')?.split(' ')[0]).toBe('extra');
    expect(textarea).toHaveAccessibleDescription('Shown on your profile. Up to 280 characters');
  });

  it('shows required marker text and sets the native required state', () => {
    render(<Field label="Email" type="email" required />);
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input).toBeRequired();
    expect(screen.getByText('(required)')).toBeVisible();
  });

  it('uses the given id and the 44 px target class', () => {
    render(<Field id="capsule-title" label="Title" />);
    const input = screen.getByLabelText('Title');
    expect(input).toHaveAttribute('id', 'capsule-title');
    expect(input).toHaveClass('min-h-target');
  });
});
