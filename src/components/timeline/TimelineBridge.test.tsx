import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { BRIDGE_DEFAULT_LABELS, TimelineBridge } from './TimelineBridge';
import { TimelineGroup } from './TimelineGroup';

describe('TimelineBridge (Req 17.3, 17.15, 18.20)', () => {
  it('draws a dashed bridge while sealed and says so in text', () => {
    const { container } = render(<TimelineBridge variant="sealed" />);
    const bridge = container.querySelector('[data-bridge]');
    expect(bridge).toHaveAttribute('data-bridge', 'sealed');
    expect(bridge?.className).toContain('border-dashed');
    expect(bridge?.className).not.toContain('border-solid');
    expect(screen.getByText(BRIDGE_DEFAULT_LABELS.sealed)).toBeInTheDocument();
  });

  it('draws a solid connection once opened', () => {
    const { container } = render(<TimelineBridge variant="opened" />);
    const bridge = container.querySelector('[data-bridge]');
    expect(bridge?.className).toContain('border-solid');
    expect(bridge?.className).not.toContain('border-dashed');
    expect(screen.getByText(BRIDGE_DEFAULT_LABELS.opened)).toBeInTheDocument();
  });

  it('animates only when motion is allowed', () => {
    const { container } = render(<TimelineBridge variant="opened" label="Opened 1 Jan 2026" />);
    const bridge = container.querySelector('[data-bridge]');
    expect(bridge?.className).toContain('motion-safe:transition-colors');
    expect(bridge?.className).toContain('motion-reduce:transition-none');
    expect(screen.getByText('Opened 1 Jan 2026')).toBeInTheDocument();
  });
});

describe('TimelineGroup (Req 17.1)', () => {
  it('names each period in a heading and uses a dashed bridge only for the future', () => {
    const { container } = render(
      <>
        <TimelineGroup period="past" />
        <TimelineGroup period="now" present={{ dateTime: '2025-12-20', dateLabel: 'Today, 20 Dec 2025' }} />
        <TimelineGroup period="future" />
      </>,
    );
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Past', 'Now', 'Future']);
    expect(screen.getByText('Today, 20 Dec 2025').tagName).toBe('TIME');
    const bridges = container.querySelectorAll('[data-bridge]');
    expect(bridges).toHaveLength(1);
    expect(bridges[0]?.closest('[data-period]')).toHaveAttribute('data-period', 'future');
  });
});
