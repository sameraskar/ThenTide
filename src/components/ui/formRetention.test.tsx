// UI component test: form error retention (Req 2.2, 2.14, 18.2).
// Ensures fields retain user-entered text when validation errors occur.
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';

function TestForm() {
  const [handle, setHandle] = useState('initial_handle');
  const [error, setError] = useState<string | undefined>(undefined);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (handle.length < 5) {
      setError('Handle too short');
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <Field
        id="handle-input"
        label="Handle"
        value={handle}
        onChange={(e) => setHandle(e.target.value)}
        error={error}
      />
      <Button type="submit">Save</Button>
    </form>
  );
}

describe('Form Error Retention (Req 2.14, 18.2)', () => {
  it('retains user-entered input when validation fails', () => {
    render(<TestForm />);

    const input = screen.getByLabelText('Handle') as HTMLInputElement;
    expect(input.value).toBe('initial_handle');

    // Type a short handle that causes error
    fireEvent.change(input, { target: { value: 'abc' } });
    expect(input.value).toBe('abc');

    // Submit form to trigger error
    const submitBtn = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(submitBtn);

    // Error is displayed
    expect(screen.getByText('Handle too short')).toBeInTheDocument();

    // Field value is RETAINED and not cleared
    expect(input.value).toBe('abc');
  });
});
