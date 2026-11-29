// UI component tests for Home and Archive Pulse (Req 1.8, 15.1 to 15.11, Task 33.7).
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BRAND } from '@/config/brand';
import { AppError, messageFor } from '@/lib/errors';
import { HomeDashboard } from './HomeDashboard';
import { getArchivePulseSection } from './homeApi';
import { listUserInvitations } from '@/features/invitations/invitationApi';
import type { HomeDashboardInitialData } from './types';

// Mock homeApi to control section loading and responses
vi.mock('./homeApi', () => ({
  getArchivePulseSection: vi.fn().mockImplementation(() => {
    return Promise.resolve({
      ok: true,
      value: {
        items: [],
        nextCursor: null,
      },
    });
  }),
}));

vi.mock('@/features/invitations/invitationApi', () => ({
  listUserInvitations: vi.fn().mockResolvedValue({
    ok: true,
    value: [],
  }),
}));

function makePopulatedInitialData(): HomeDashboardInitialData {
  return {
    filling: {
      ok: true,
      value: { items: [], nextCursor: null },
    },
    upcoming: {
      ok: true,
      value: {
        items: [
          {
            id: 'cap-upcoming-1',
            title: '2026 Autumn Forecast Capsule',
            description: 'Locked until next year.',
            kind: 'personal',
            opens_at: '2027-01-15T12:00:00Z',
            sealed_at: '2026-10-01T12:00:00Z',
          },
        ],
        nextCursor: null,
      },
    },
    groupActivity: {
      ok: true,
      value: { items: [], nextCursor: null },
    },
    invitations: {
      ok: true,
      value: [],
    },
    followedEvents: {
      ok: true,
      value: { items: [], nextCursor: null },
    },
    recentPublic: {
      ok: true,
      value: {
        items: [
          {
            id: 'cap-recent-1',
            title: 'Spring Reflections Archive',
            description: 'Opened to public.',
            kind: 'personal',
            opens_at: '2026-11-10T12:00:00Z',
            sealed_at: '2025-11-10T12:00:00Z',
            contribution_count: 3,
          },
        ],
        nextCursor: null,
      },
    },
  };
}

describe('HomeDashboard (Req 15.1 - 15.11, 1.8)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('renders the exact brand tagline and brand header (Req 1.8, 15.2)', async () => {
    render(<HomeDashboard />);

    expect(screen.getByText('Archive Pulse')).toBeInTheDocument();
    expect(screen.getByText('Welcome back.')).toBeInTheDocument();

    const taglineEl = screen.getByTestId('tagline');
    expect(taglineEl).toBeInTheDocument();
    expect(taglineEl.textContent).toBe('What we thought. What happened. What remains.');
    expect(taglineEl.textContent).toBe(BRAND.tagline);
  });

  it('renders a reflective prompt of at most 200 characters and allows dismissing it (Req 15.3)', async () => {
    render(<HomeDashboard />);

    const promptTitle = screen.getByText('A question for today');
    expect(promptTitle).toBeInTheDocument();

    const promptText = screen.getByText('What do you expect to be different by this time next year?');
    expect(promptText).toBeInTheDocument();
    expect(promptText.textContent?.length).toBeLessThanOrEqual(200);

    // Dismiss the prompt
    const dismissButton = screen.getByRole('button', { name: 'Dismiss prompt' });
    fireEvent.click(dismissButton);

    expect(screen.queryByText('A question for today')).not.toBeInTheDocument();
    expect(localStorage.getItem('thentide_home_prompt_dismissed')).toBe('true');
  });

  it('renders guided empty state when all sections have 0 items (Req 15.7, 15.8)', async () => {
    render(<HomeDashboard />);

    await waitFor(() => {
      expect(screen.getByText('Begin your personal archive')).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: /create a personal capsule/i })).toHaveAttribute(
      'href',
      '/create/personal',
    );
    expect(screen.getByRole('link', { name: /start a group capsule/i })).toHaveAttribute(
      'href',
      '/create/group',
    );
    expect(screen.getByRole('link', { name: /explore public archives/i })).toHaveAttribute(
      'href',
      '/explore',
    );
  });

  it('uses SSR initialData immediately without firing duplicate mount fetches and renders consistently across reloads', () => {
    const initialData = makePopulatedInitialData();

    const first = render(
      <HomeDashboard initialData={initialData} renderedAtIso="2026-11-28T12:00:00Z" />,
    );

    expect(screen.getByText('2026 Autumn Forecast Capsule')).toBeInTheDocument();
    expect(screen.getByText('Spring Reflections Archive')).toBeInTheDocument();
    expect(getArchivePulseSection).not.toHaveBeenCalled();
    expect(listUserInvitations).not.toHaveBeenCalled();

    const firstSnapshot = first.container.innerHTML;
    first.unmount();

    const second = render(
      <HomeDashboard initialData={initialData} renderedAtIso="2026-11-28T12:00:00Z" />,
    );

    expect(screen.getByText('2026 Autumn Forecast Capsule')).toBeInTheDocument();
    expect(screen.getByText('Spring Reflections Archive')).toBeInTheDocument();
    expect(second.container.innerHTML).toBe(firstSnapshot);
  });

  it('shows error state instead of masking single-source errors in Group Activity and Invitations', () => {
    const dataWithGroupError: HomeDashboardInitialData = {
      ...makePopulatedInitialData(),
      groupActivity: {
        ok: false,
        error: new AppError('TT_SIGN_IN_REQUIRED'),
      },
      invitations: {
        ok: true,
        value: [],
      },
    };

    render(<HomeDashboard initialData={dataWithGroupError} renderedAtIso="2026-11-28T12:00:00Z" />);

    expect(screen.getByText(messageFor('TT_SIGN_IN_REQUIRED'))).toBeInTheDocument();
    expect(screen.queryByText('No active group capsules or invitations.')).not.toBeInTheDocument();
  });

  it('shows invitations together with an inline alert if groupActivity fails while invitations succeed', () => {
    const partialErrorData: HomeDashboardInitialData = {
      ...makePopulatedInitialData(),
      groupActivity: {
        ok: false,
        error: new AppError('TT_SERVICE_UNAVAILABLE'),
      },
      invitations: {
        ok: true,
        value: [
          {
            id: 'inv-1',
            capsule_id: 'cap-g-1',
            inviter_id: 'user-2',
            status: 'INVITED',
            created_at: '2026-11-20T12:00:00Z',
            expires_at: '2026-12-01T12:00:00Z',
            capsules: null,
            inviter: null,
          },
        ],
      },
    };

    render(<HomeDashboard initialData={partialErrorData} renderedAtIso="2026-11-28T12:00:00Z" />);

    expect(screen.getByText('Pending Invitations (1)')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(messageFor('TT_SERVICE_UNAVAILABLE'));
  });
});
