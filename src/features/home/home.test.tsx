// UI component tests for Home and Archive Pulse (Req 1.8, 15.1 to 15.11, Task 33.7).
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BRAND } from '@/config/brand';
import { HomeDashboard } from './HomeDashboard';

// Mock homeApi to control section loading and responses
vi.mock('./homeApi', () => ({
  getArchivePulseSection: vi.fn().mockImplementation((section: string) => {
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
});
