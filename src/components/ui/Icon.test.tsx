import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ICON_STROKE_WIDTH, iconSizes } from '@/theme/icons';
import { Icon, ICON_NAMES } from './Icon';

describe('Icon (Req 18.9)', () => {
  it('is aria-hidden and not focusable by default', () => {
    const { container } = render(<Icon name="lock" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
    expect(svg).not.toHaveAttribute('role');
  });

  it('exposes role img with the label when labelled', () => {
    render(<Icon name="bell" label="Notifications" />);
    const img = screen.getByRole('img', { name: 'Notifications' });
    expect(img).not.toHaveAttribute('aria-hidden');
  });

  it('uses one stroke width and the size tokens for every registered icon', () => {
    expect(ICON_STROKE_WIDTH).toBe(1.75);
    for (const name of ICON_NAMES) {
      for (const size of ['sm', 'md', 'lg'] as const) {
        const { container, unmount } = render(<Icon name={name} size={size} />);
        const svg = container.querySelector('svg');
        expect(svg).toHaveAttribute('stroke-width', String(ICON_STROKE_WIDTH));
        expect(svg).toHaveAttribute('width', String(iconSizes[size]));
        expect(svg).toHaveAttribute('stroke', 'currentColor');
        unmount();
      }
    }
  });
});
