import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge } from './Badge';
import { STATUS_KINDS, STATUS_SPECS, StatusLabel } from './StatusLabel';

describe('StatusLabel (Req 18.20)', () => {
  it.each(STATUS_KINDS)('renders text and an icon for %s', (kind) => {
    const { container } = render(<StatusLabel kind={kind} />);
    const chip = container.querySelector(`[data-status="${kind}"]`);
    expect(chip).not.toBeNull();
    expect(chip).toHaveTextContent(STATUS_SPECS[kind].defaultLabel);
    const icon = chip?.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('data-icon', STATUS_SPECS[kind].icon);
  });

  it('covers the required status kinds with distinct icons', () => {
    expect(STATUS_KINDS).toEqual(expect.arrayContaining(['sealed', 'opened', 'filling', 'pending', 'unavailable', 'success', 'warning', 'danger']));
    const icons = STATUS_KINDS.map((k) => STATUS_SPECS[k].icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it('uses a custom label and falls back to the default for an empty one', () => {
    const { rerender } = render(<StatusLabel kind="success" label="Accepted" />);
    expect(screen.getByText('Accepted')).toBeInTheDocument();
    rerender(<StatusLabel kind="sealed" label="  " />);
    expect(screen.getByText('Sealed')).toBeInTheDocument();
  });
});

describe('Badge', () => {
  it('renders its text with an optional decorative icon', () => {
    const { container } = render(
      <Badge tone="now" icon="lock">
        Live event
      </Badge>,
    );
    expect(screen.getByText('Live event')).toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
