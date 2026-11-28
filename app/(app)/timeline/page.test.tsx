// Regression tests for the Timeline page (judge review 2026-11-26): the Now group was never rendered, future FILLING deadlines were labelled
// "Sealed", and an empty filtered view showed the "create your first capsule" state. The data API is mocked at the module boundary.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ fetchTimelineItems: vi.fn() }));
vi.mock('@/features/timeline/timelineApi', () => api);

import TimelinePage from './page';

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TimelinePage periods', () => {
  it('renders items of today in the Now group and labels future items by their status', async () => {
    api.fetchTimelineItems.mockResolvedValue({
      ok: true,
      items: [
        { id: 'today-1', kind: 'event_record', timestamp: iso(0), title: 'Today record', eventId: 'e1', isOwn: true },
        { id: 'sealed-1', kind: 'capsule_sealed', timestamp: iso(30 * DAY), title: 'Sealed capsule', capsuleKind: 'personal', isOwn: true },
        { id: 'filling-1', kind: 'capsule_created', timestamp: iso(5 * DAY), title: 'Filling capsule', capsuleKind: 'personal', isOwn: true },
        { id: 'past-1', kind: 'capsule_opened', timestamp: iso(-30 * DAY), title: 'Opened capsule', capsuleKind: 'personal', isOwn: true },
      ],
    });
    const { container } = render(<TimelinePage />);
    await screen.findByText('Today record');

    const now = container.querySelector('[data-period="now"]') as HTMLElement;
    expect(now).toBeTruthy();
    expect(within(now).getByText('Today record')).toBeTruthy();

    const future = container.querySelector('[data-period="future"]') as HTMLElement;
    expect(within(future).getByText('Sealed capsule')).toBeTruthy();
    expect(within(future).getByText('Filling capsule')).toBeTruthy();
    expect(within(future).getAllByText('Sealed')).toHaveLength(1);
    expect(within(future).getAllByText('Filling')).toHaveLength(1);

    const past = container.querySelector('[data-period="past"]') as HTMLElement;
    expect(within(past).getByText('Opened capsule')).toBeTruthy();
  });
});

describe('TimelinePage empty states', () => {
  it('shows an event-specific empty state for the Events filter', async () => {
    api.fetchTimelineItems.mockImplementation(async (filter: string) =>
      filter === 'Events'
        ? { ok: true, items: [] }
        : { ok: true, items: [{ id: 'c1', kind: 'capsule_sealed', timestamp: iso(10 * DAY), title: 'A capsule', capsuleKind: 'personal', isOwn: true }] },
    );
    render(<TimelinePage />);
    await screen.findByText('A capsule');

    fireEvent.click(screen.getByRole('button', { name: /^Events/ }));
    await waitFor(() => expect(api.fetchTimelineItems).toHaveBeenLastCalledWith('Events'));
    expect(await screen.findByText('No event records on your timeline.')).toBeTruthy();
    expect(
      screen.getByText('Early reflections, live experiences and after-event notes you add in an Event Room appear here, together with capsules linked to an event.'),
    ).toBeTruthy();
    expect(screen.queryByText('Your timeline is waiting.')).toBeNull();
  });

  it('keeps the create-your-first-capsule state for an empty All view', async () => {
    api.fetchTimelineItems.mockResolvedValue({ ok: true, items: [] });
    render(<TimelinePage />);
    expect(await screen.findByText('Your timeline is waiting.')).toBeTruthy();
    expect(
      screen.getByText('Create your first personal capsule to preserve your thoughts, expectations and reflections at this moment.'),
    ).toBeTruthy();
  });
});

describe('TimelinePage sandbox clock', () => {
  it('groups a sandbox-only timeline against the Demo_Clock and labels it as a simulation', async () => {
    const clock = '2026-06-01T12:00:00Z';
    api.fetchTimelineItems.mockResolvedValue({
      ok: true,
      items: [
        { id: 'sb-sealed', kind: 'capsule_sealed', timestamp: '2026-06-18T12:00:00Z', title: 'Sandbox sealed', capsuleKind: 'group', isOwn: true, sandboxClockAt: clock },
        { id: 'sb-opened', kind: 'capsule_opened', timestamp: '2026-05-15T12:00:00Z', title: 'Sandbox opened', capsuleKind: 'personal', isOwn: true, sandboxClockAt: clock },
      ],
    });
    const { container } = render(<TimelinePage />);
    await screen.findByText('Sandbox sealed');

    // Real time (November 2026) would put both in Past; the Demo_Clock (1 June 2026) puts the June 18 opening in Future.
    const future = container.querySelector('[data-period="future"]') as HTMLElement;
    expect(within(future).getByText('Sandbox sealed')).toBeTruthy();
    const past = container.querySelector('[data-period="past"]') as HTMLElement;
    expect(within(past).getByText('Sandbox opened')).toBeTruthy();
    expect(screen.getByText(/Simulation clock/)).toBeTruthy();
    expect(screen.getAllByText(/\(Simulation\)/).length).toBe(2);
  });

  it('keeps real time and the Today marker for normal items', async () => {
    api.fetchTimelineItems.mockResolvedValue({
      ok: true,
      items: [{ id: 'n1', kind: 'capsule_sealed', timestamp: iso(-3 * DAY), title: 'Normal sealed', capsuleKind: 'personal', isOwn: true, sandboxClockAt: null }],
    });
    const { container } = render(<TimelinePage />);
    await screen.findByText('Normal sealed');
    expect(within(container.querySelector('[data-period="past"]') as HTMLElement).getByText('Normal sealed')).toBeTruthy();
    expect(screen.getByText(/^Today,/)).toBeTruthy();
    expect(screen.queryByText(/Simulation/)).toBeNull();
  });
});
