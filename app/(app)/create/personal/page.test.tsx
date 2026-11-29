import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));

vi.mock('@/features/capsules/capsuleApi', () => ({
  createPersonalCapsule: vi.fn(),
}));

import CreatePersonalPage from './page';

describe('CreatePersonalPage', () => {
  it('uses the explicit personal capsule heading and retains the supporting description', () => {
    render(<CreatePersonalPage />);

    expect(screen.getByRole('heading', { name: 'Create a Personal Capsule' })).toBeInTheDocument();
    expect(screen.getByText('Preserve what you think, expect and feel right now. It starts private and stays sealed until its opening date.')).toBeInTheDocument();
  });
});
