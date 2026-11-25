// Typed client wrappers for the profile screens (task 7.6; Req 2.9 to 2.11, 2.14). Browser Supabase client
// only. Writes go through the `update_profile` RPC (migration 0007); the only direct write is the avatar
// object upload into bucket `avatars` under `<uid>/<uuid>.<ext>` (INSERT policy avatars_insert_own).
// Every failure is converted with toAppError.
import type { ValidProfileEdit } from '@/domain/validation';
import { AppError, toAppError } from '@/lib/errors';
import { createClient } from '@/lib/supabase/client';

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_MAX_BYTES = 3 * 1024 * 1024;

/** Allowed avatar MIME types and the object-name extension used for each (matches 0007 and the bucket). */
const AVATAR_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export type ProfileApiResult<T = void> = { ok: true; value: T } | { ok: false; error: AppError };

/** Client-side avatar pre-check (type and 3 MB). The server re-checks size and type from storage metadata. */
export function checkAvatarFile(file: { type: string; size: number }): 'ok' | 'type' | 'size' {
  if (!(file.type in AVATAR_EXTENSIONS)) return 'type';
  if (file.size < 1 || file.size > AVATAR_MAX_BYTES) return 'size';
  return 'ok';
}

/** Public URL of an avatar object (the bucket is public; no signed URL needed). */
export function avatarPublicUrl(path: string): string {
  return createClient().storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Uploads a new avatar object (never overwrites) and returns its path `<uid>/<uuid>.<ext>`. */
export async function uploadAvatar(userId: string, file: File): Promise<ProfileApiResult<string>> {
  const extension = AVATAR_EXTENSIONS[file.type];
  if (!extension) return { ok: false, error: new AppError('TT_VALIDATION', { detail: { fields: { avatarPath: 'type' } } }) };
  const path = `${userId}/${crypto.randomUUID()}.${extension}`;
  try {
    const { error } = await createClient().storage.from(AVATAR_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    return error ? { ok: false, error: toAppError(error) } : { ok: true, value: path };
  } catch (thrown) {
    return { ok: false, error: toAppError(thrown) };
  }
}

/**
 * Calls public.update_profile with the fields present in `edit` (absent fields keep the stored value; an empty
 * `avatarPath` removes the avatar). The server validates the whole edit and stores nothing on any error.
 */
export async function updateProfile(edit: ValidProfileEdit): Promise<ProfileApiResult> {
  const args: Record<string, string> = {};
  if (edit.handle !== undefined) args.p_handle = edit.handle;
  if (edit.displayName !== undefined) args.p_display_name = edit.displayName;
  if (edit.bio !== undefined) args.p_bio = edit.bio;
  if (edit.avatarPath !== undefined) args.p_avatar_path = edit.avatarPath;
  if (edit.theme !== undefined) args.p_theme = edit.theme;
  try {
    const { error } = await createClient().rpc('update_profile', args);
    return error ? { ok: false, error: toAppError(error) } : { ok: true, value: undefined };
  } catch (thrown) {
    return { ok: false, error: toAppError(thrown) };
  }
}
