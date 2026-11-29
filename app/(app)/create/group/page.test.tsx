import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
}));

const createGroupCapsuleMock = vi.fn();
const confirmGroupContractMock = vi.fn();

vi.mock('@/features/groups/groupApi', () => ({
  createGroupCapsule: (...args: unknown[]) => createGroupCapsuleMock(...args),
  confirmGroupContract: (...args: unknown[]) => confirmGroupContractMock(...args),
}));

import CreateGroupPage from './page';

describe('CreateGroupPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createGroupCapsuleMock.mockResolvedValue({
      ok: true,
      value: { capsuleId: 'group-cap-1' },
    });
    confirmGroupContractMock.mockResolvedValue({ ok: true });
  });

  it('renders Field controls cleanly without throwing a void-element children error and submits to review', async () => {
    render(<CreateGroupPage />);

    const titleInput = screen.getByLabelText(/Capsule Title/i) as HTMLInputElement;
    const descriptionTextarea = screen.getByLabelText(/Description \(optional\)/i) as HTMLTextAreaElement;

    expect(titleInput.tagName).toBe('INPUT');
    expect(descriptionTextarea.tagName).toBe('TEXTAREA');

    fireEvent.change(titleInput, { target: { value: 'Weekend Time Capsule' } });
    fireEvent.change(descriptionTextarea, { target: { value: 'Notes from this autumn.' } });

    fireEvent.click(screen.getByRole('button', { name: /Review Contract Terms/i }));

    expect(screen.getByText('Capsule Contract Summary')).toBeInTheDocument();
    expect(screen.getByText('Weekend Time Capsule')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Contract & Create/i }));

    await waitFor(() => {
      expect(createGroupCapsuleMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Weekend Time Capsule',
          description: 'Notes from this autumn.',
        }),
      );
      expect(confirmGroupContractMock).toHaveBeenCalledWith('group-cap-1');
      expect(pushMock).toHaveBeenCalledWith('/groups/group-cap-1');
    });
  });
});
