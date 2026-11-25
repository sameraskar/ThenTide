import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { ImagePicker } from './ImagePicker';

describe('ImagePicker Component', () => {
  const originalEnv = process.env.NEXT_PUBLIC_MEDIA_UPLOADS_ENABLED;

  afterEach(() => {
    process.env.NEXT_PUBLIC_MEDIA_UPLOADS_ENABLED = originalEnv;
    vi.restoreAllMocks();
  });

  describe('When MEDIA_UPLOADS_ENABLED is false (Default Gate)', () => {
    beforeEach(() => {
      process.env.NEXT_PUBLIC_MEDIA_UPLOADS_ENABLED = 'false';
    });

    it('renders TT_MEDIA_UNAVAILABLE notice and does not render file input', () => {
      render(
        <ImagePicker
          capsuleId="11111111-1111-1111-1111-111111111111"
          contributionId="22222222-2222-2222-2222-222222222222"
        />
      );

      const notice = screen.getByTestId('media-unavailable-notice');
      expect(notice).toBeInTheDocument();
      expect(notice).toHaveTextContent('TT_MEDIA_UNAVAILABLE');
      expect(notice).toHaveTextContent('Photos are currently unavailable.');

      const fileInput = screen.queryByLabelText(/attach photos/i);
      expect(fileInput).not.toBeInTheDocument();
    });
  });

  describe('When MEDIA_UPLOADS_ENABLED is true', () => {
    beforeEach(() => {
      process.env.NEXT_PUBLIC_MEDIA_UPLOADS_ENABLED = 'true';
    });

    it('renders file input with correct accept and multiple attributes', () => {
      render(
        <ImagePicker
          capsuleId="11111111-1111-1111-1111-111111111111"
          contributionId="22222222-2222-2222-2222-222222222222"
          currentCount={1}
        />
      );

      const input = document.getElementById('thentide-image-input') as HTMLInputElement;
      expect(input).toBeInTheDocument();
      expect(input).toHaveAttribute('type', 'file');
      expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
      expect(input).toHaveAttribute('multiple');

      expect(screen.getByText('1/5 attached')).toBeInTheDocument();
      expect(screen.getByText(/Allowed formats: JPEG, PNG, WebP/i)).toBeInTheDocument();
    });

    it('enforces 5-photo limit when user selects too many files', async () => {
      const onError = vi.fn();
      render(
        <ImagePicker
          capsuleId="11111111-1111-1111-1111-111111111111"
          contributionId="22222222-2222-2222-2222-222222222222"
          currentCount={4}
          onError={onError}
        />
      );

      const input = document.getElementById('thentide-image-input') as HTMLInputElement;
      const file1 = new File(['a'], 'photo1.jpg', { type: 'image/jpeg' });
      const file2 = new File(['b'], 'photo2.jpg', { type: 'image/jpeg' });

      fireEvent.change(input, { target: { files: [file1, file2] } });

      expect(await screen.findByRole('alert')).toHaveTextContent('5-photo limit');
      expect(onError).toHaveBeenCalledWith(expect.stringContaining('5-photo limit'));
    });

    it('rejects disallowed file types (e.g. GIF)', async () => {
      const onError = vi.fn();
      render(
        <ImagePicker
          capsuleId="11111111-1111-1111-1111-111111111111"
          contributionId="22222222-2222-2222-2222-222222222222"
          onError={onError}
        />
      );

      const input = document.getElementById('thentide-image-input') as HTMLInputElement;
      const gifFile = new File(['gif'], 'anim.gif', { type: 'image/gif' });

      fireEvent.change(input, { target: { files: [gifFile] } });

      expect(await screen.findByRole('alert')).toHaveTextContent('Only JPEG, PNG, and WebP images are allowed');
      expect(onError).toHaveBeenCalledWith('Only JPEG, PNG, and WebP images are allowed.');
    });
  });
});
