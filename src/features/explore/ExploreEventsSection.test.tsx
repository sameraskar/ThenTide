import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const api = vi.hoisted(() => ({
  listExploreEvents: vi.fn(),
}));
vi.mock('./exploreApi', () => api);

import { ExploreEventsSection } from './ExploreEventsSection';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ExploreEventsSection terminology', () => {
  it('renders Contributions sealed badge and aligned intro copy', async () => {
    api.listExploreEvents.mockResolvedValue({
      ok: true,
      value: [
        {
          id: 'ev-1',
          slug: 'aurora-watch',
          title: 'Aurora Watch',
          category: 'SCIENCE_RESEARCH',
          starts_at: '2026-09-01T18:00:00.000Z',
          ends_at: '2026-09-02T06:00:00.000Z',
          prediction_cutoff_at: '2026-09-01T17:00:00.000Z',
          phase: 'DURING',
          predictions_frozen: true,
          is_following: false,
          demo_scope: 'none',
        },
      ],
    });

    render(<ExploreEventsSection />);

    expect(await screen.findByText('Aurora Watch')).toBeInTheDocument();
    expect(
      screen.getByText('Shared moments in history. Record your thoughts before they happen, share experiences live, and preserve reflections after.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Contributions sealed')).toBeInTheDocument();
    expect(screen.getByText('Science and research', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Science and research' })).toHaveValue('science_research');
    expect(screen.queryByText(/Predictions frozen/i)).toBeNull();
  });
});
