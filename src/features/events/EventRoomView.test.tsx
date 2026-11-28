import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('./eventApi', () => ({
  addEventRecord: vi.fn(),
  editPrediction: vi.fn(),
  deletePrediction: vi.fn(),
  addEventPost: vi.fn(),
  savePostToRecord: vi.fn(),
  followEvent: vi.fn(),
  unfollowEvent: vi.fn(),
  acknowledgeEventRoomNotice: vi.fn(),
}));

vi.mock('@/features/sources', () => ({
  listEventSourceCards: vi.fn().mockResolvedValue({ ok: true, value: [] }),
  SourceCardForm: () => null,
  SourceCardView: () => null,
}));

import { EventRoomView } from './EventRoomView';
import type { EventRoomData } from './eventApi';

function makeData(overrides: Partial<EventRoomData['event']> = {}, extra: Partial<EventRoomData> = {}): EventRoomData {
  return {
    event: {
      id: 'ev-1',
      slug: 'solar-eclipse-2026',
      title: 'Solar Eclipse 2026',
      category: 'Science and research',
      starts_at: '2026-08-12T17:00:00.000Z',
      ends_at: '2026-08-12T20:00:00.000Z',
      prediction_cutoff_at: '2026-08-12T16:00:00.000Z',
      phase: 'BEFORE',
      predictions_frozen: false,
      is_following: false,
      outcome_summary: null,
      ...overrides,
    },
    posts: [],
    records: [],
    userPrediction: null,
    userNoticeAck: true,
    currentUserId: 'user-1',
    ...extra,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('EventRoomView terminology', () => {
  it('uses reflection and expectation terminology during open BEFORE phase', () => {
    render(<EventRoomView initialData={makeData({ phase: 'BEFORE', predictions_frozen: false })} />);

    expect(screen.getByText('Record Your Thoughts')).toBeInTheDocument();
    expect(screen.getByText(/Contribution Cutoff:/)).toBeInTheDocument();
    expect(screen.getByText('Early reflection')).toBeInTheDocument();
    expect(screen.getByText('Expectation')).toBeInTheDocument();
    expect(screen.queryByText(/Predictions frozen/i)).toBeNull();
    expect(screen.queryByText(/Record Your Prediction/i)).toBeNull();
  });

  it('displays Contributions sealed instead of Predictions frozen once sealed', () => {
    render(
      <EventRoomView
        initialData={makeData(
          { phase: 'BEFORE', predictions_frozen: true },
          {
            records: [
              {
                id: 'rec-1',
                event_id: 'ev-1',
                author_id: 'user-1',
                author_name: 'Maya',
                kind: 'prediction',
                prediction_subkind: 'prediction',
                body: 'Clear skies across the coast.',
                created_at: '2026-08-01T10:00:00.000Z',
                is_own: true,
              },
            ],
          },
        )}
      />,
    );

    expect(screen.getAllByText('Contributions sealed').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Contributions Sealed')).toBeInTheDocument();
    expect(screen.getByText(/Early contributions for this event sealed at/)).toBeInTheDocument();
    expect(screen.getByText('The cutoff for early reflections has passed. You may participate in the discussion below.')).toBeInTheDocument();
    expect(screen.getByText('Early reflection')).toBeInTheDocument();
    expect(screen.queryByText(/Predictions frozen/i)).toBeNull();
  });

  it('displays What Actually Happened and Your Original Reflection in AFTER phase', () => {
    const rec = {
      id: 'rec-1',
      event_id: 'ev-1',
      author_id: 'user-1',
      author_name: 'Maya',
      kind: 'prediction' as const,
      prediction_subkind: 'prediction' as const,
      body: 'Hoping for clear skies.',
      created_at: '2026-08-01T10:00:00.000Z',
      is_own: true,
    };

    render(
      <EventRoomView
        initialData={makeData(
          {
            phase: 'AFTER',
            predictions_frozen: true,
            outcome_summary: 'The eclipse was clearly visible.',
          },
          {
            records: [rec],
            userPrediction: rec,
          },
        )}
      />,
    );

    expect(screen.getByText('What Actually Happened & Your Reflection')).toBeInTheDocument();
    expect(screen.getByText('What Actually Happened')).toBeInTheDocument();
    expect(screen.getByText('Your Original Reflection')).toBeInTheDocument();
    expect(screen.getByText(/\(Sealed\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Official Outcome/i)).toBeNull();
    expect(screen.queryByText(/Your Original Prediction/i)).toBeNull();
  });
});
