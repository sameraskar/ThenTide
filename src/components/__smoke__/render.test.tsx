// Harness smoke test for the Vitest `ui` project: jsdom, React 19 rendering through
// @testing-library/react, role queries and the jest-dom matchers from vitest.setup.ui.ts.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

function SmokeLandmark({ title }: { title: string }) {
  return (
    <main aria-labelledby="smoke-title">
      <h1 id="smoke-title">{title}</h1>
      <button type="button">Continue</button>
    </main>
  );
}

describe('ui test harness', () => {
  it('renders a semantic component that is accessible by role and name', () => {
    render(<SmokeLandmark title="Harness check" />);
    expect(screen.getByRole('main', { name: 'Harness check' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Harness check' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });
});
