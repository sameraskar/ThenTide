'use client';

import React, { useRef, useState } from 'react';
import { computeTargetSize } from '@/domain/media/computeTargetSize';
import { createClient } from '@/lib/supabase/client';

export interface ImagePickerProps {
  capsuleId: string;
  contributionId?: string;
  currentCount?: number;
  maxPhotos?: number;
  onUploaded?: (asset: { assetId: string; storagePath: string }) => void;
  onError?: (error: string) => void;
  disabled?: boolean;
}

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_FILE_BYTES = 3 * 1024 * 1024; // 3,145,728 bytes (3 MB)
const DEFAULT_MAX_PHOTOS = 5;

/**
 * Re-encodes an image file on the client before upload (Req 4.8):
 * - Reads orientation via createImageBitmap({ imageOrientation: 'from-image' })
 * - Scales down so longest side <= 2048 px
 * - Strips all metadata
 * - Drops alpha for opaque PNGs -> JPEG
 */
async function processClientImage(file: File): Promise<{ blob: Blob; mime: string }> {
  if (typeof window === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error('Photos are unavailable on this device (client re-encoding unsupported).');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Photos are unavailable on this device (client re-encoding unsupported).');
  }

  const { width: targetWidth, height: targetHeight } = computeTargetSize(
    bitmap.width,
    bitmap.height,
    2048
  );

  let blob: Blob;
  let targetMime = 'image/jpeg';

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    if (file.type === 'image/png') {
      const imgData = ctx.getImageData(0, 0, targetWidth, targetHeight);
      let hasAlpha = false;
      for (let i = 3; i < imgData.data.length; i += 4) {
        if (imgData.data[i]! < 255) {
          hasAlpha = true;
          break;
        }
      }
      targetMime = hasAlpha ? 'image/png' : 'image/jpeg';
    } else if (file.type === 'image/webp') {
      targetMime = 'image/webp';
    }

    blob = await canvas.convertToBlob({ type: targetMime, quality: 0.85 });
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    if (file.type === 'image/png') {
      const imgData = ctx.getImageData(0, 0, targetWidth, targetHeight);
      let hasAlpha = false;
      for (let i = 3; i < imgData.data.length; i += 4) {
        if (imgData.data[i]! < 255) {
          hasAlpha = true;
          break;
        }
      }
      targetMime = hasAlpha ? 'image/png' : 'image/jpeg';
    } else if (file.type === 'image/webp') {
      targetMime = 'image/webp';
    }

    blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode image'))),
        targetMime,
        0.85
      );
    });
  }

  return { blob, mime: targetMime };
}

export function ImagePicker({
  capsuleId,
  contributionId,
  currentCount = 0,
  maxPhotos = DEFAULT_MAX_PHOTOS,
  onUploaded,
  onError,
  disabled = false,
}: ImagePickerProps) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadsEnabled =
    typeof process !== 'undefined' &&
    process.env.NEXT_PUBLIC_MEDIA_UPLOADS_ENABLED === 'true';

  // Gate: while MEDIA_UPLOADS_ENABLED is false, photo attachment is disabled and TT_MEDIA_UNAVAILABLE is shown (Req 4.25)
  if (!uploadsEnabled) {
    return (
      <div
        data-testid="media-unavailable-notice"
        className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900/40 p-4 text-sm text-neutral-600 dark:text-neutral-400"
      >
        <span className="font-semibold text-neutral-800 dark:text-neutral-200">
          TT_MEDIA_UNAVAILABLE:
        </span>{' '}
        Photos are currently unavailable. Photo attachment is disabled.
      </div>
    );
  }

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    setErrorMessage(null);

    // 1. Five-photo cap check (Req 4.7)
    if (currentCount + files.length > maxPhotos) {
      const err = `A contribution can have at most ${maxPhotos} photos (${maxPhotos}-photo limit).`;
      setErrorMessage(err);
      onError?.(err);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    // 2. Validate allowed MIME types (Req 4.10)
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      if (!ALLOWED_MIME_TYPES.has(file.type)) {
        const err = 'Only JPEG, PNG, and WebP images are allowed.';
        setErrorMessage(err);
        onError?.(err);
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
    }

    setIsProcessing(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        throw new Error('Authentication is required to upload images.');
      }

      for (let i = 0; i < files.length; i++) {
        const file = files[i]!;

        // 3. Client re-encoding and metadata removal (Req 4.8)
        const { blob, mime } = await processClientImage(file);

        // 4. Bounded size check (Req 4.9)
        if (blob.size > MAX_FILE_BYTES) {
          throw new Error('Photo exceeds the 3 MB limit after compression.');
        }

        // 5. Upload re-encoded blob to capsule-staging
        const objectUuid = crypto.randomUUID();
        const stagingPath = `staging/${capsuleId}/${user.id}/${objectUuid}`;

        const { error: uploadError } = await supabase.storage
          .from('capsule-staging')
          .upload(stagingPath, blob, { contentType: mime });

        if (uploadError) {
          throw new Error(uploadError.message);
        }

        // 6. Call finalize-media Edge Function if contributionId is provided
        if (contributionId) {
          const { data: finalizeData, error: finalizeError } =
            await supabase.functions.invoke('finalize-media', {
              body: { contribution_id: contributionId, staging_path: stagingPath },
            });

          if (finalizeError || finalizeData?.error) {
            const code = finalizeData?.error || finalizeError?.message || 'TT_MEDIA_UNAVAILABLE';
            throw new Error(`Media finalization failed: ${code}`);
          }

          onUploaded?.({
            assetId: finalizeData.asset_id,
            storagePath: finalizeData.storage_path,
          });
        }
      }
    } catch (err) {
      // Draft is retained on error (Req 4.9, 4.10, 4.23)
      const message = err instanceof Error ? err.message : String(err);
      setErrorMessage(message);
      onError?.(message);
    } finally {
      setIsProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <label
          htmlFor="thentide-image-input"
          className={`cursor-pointer inline-flex items-center px-4 py-2 rounded-md text-sm font-medium transition-colors ${
            disabled || isProcessing
              ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-400 cursor-not-allowed'
              : 'bg-primary-600 hover:bg-primary-700 text-white shadow-sm'
          }`}
        >
          {isProcessing ? 'Processing...' : 'Attach Photos'}
        </label>
        <input
          id="thentide-image-input"
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={disabled || isProcessing}
          onChange={handleFiles}
          className="sr-only"
        />
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          {currentCount}/{maxPhotos} attached
        </span>
      </div>

      {/* Explanatory notes (Req 4.14) */}
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Allowed formats: JPEG, PNG, WebP. Maximum 5 photos per contribution, up to 3 MB each.
        Images are automatically rescaled to 2048 px and metadata is removed before upload.
      </p>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 p-3 text-xs text-red-700 dark:text-red-300"
        >
          {errorMessage}
        </div>
      )}
    </div>
  );
}
