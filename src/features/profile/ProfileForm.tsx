'use client';

// Profile edit form (task 7.6; Req 2.8 to 2.11, 2.14). Behaviour:
// - handle, display name, bio and avatar are validated on the client with validateProfileEdit and the avatar
//   pre-check, and the whole edit is rejected together: nothing is sent when any field is invalid (Req 2.11);
// - the avatar object is uploaded only after the other fields pass, then update_profile receives the whole edit
//   in one call; on any server error nothing is saved (an uploaded but unused avatar object stays in the
//   bucket because clients have no delete policy; it is not referenced by the profile);
// - server TT_VALIDATION `{fields}` detail is shown per field through src/lib/errors.ts;
// - service errors keep every entered value and allow a retry (Req 2.14).
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { normalizeHandle, trimSpaces, validateProfileEdit, type ProfileEdit } from '@/domain/validation';
import { AuthMessage } from '@/features/auth/AuthMessage';
import { messageFor, profileFieldMessagesFromDetail, PROFILE_FIELD_MESSAGES } from '@/lib/errors';

import { avatarPublicUrl, checkAvatarFile, updateProfile, uploadAvatar } from './profileApi';
import type { OwnProfile, ProfileFieldMessages } from './types';

const HANDLE_ID = 'profile-handle';
const NAME_ID = 'profile-display-name';
const BIO_ID = 'profile-bio';
const AVATAR_ID = 'profile-avatar';

type FieldKey = keyof ProfileFieldMessages;
const FIELD_ORDER: readonly FieldKey[] = ['handle', 'displayName', 'bio', 'avatarPath'];
const FIELD_IDS: Readonly<Record<string, string>> = { handle: HANDLE_ID, displayName: NAME_ID, bio: BIO_ID, avatarPath: AVATAR_ID };

export interface ProfileFormProps {
  profile: OwnProfile;
  /** Public URL of the current avatar (computed on the server), or null. */
  avatarUrl: string | null;
}

export function ProfileForm({ profile, avatarUrl }: ProfileFormProps) {
  const router = useRouter();
  const [baseline, setBaseline] = useState(profile);
  const [currentAvatarUrl, setCurrentAvatarUrl] = useState(avatarUrl);
  const [handle, setHandle] = useState(profile.handle);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio);
  const [file, setFile] = useState<File | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldMessages>({});
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  function fail(errors: ProfileFieldMessages, text: string | null) {
    setFieldErrors(errors);
    setMessage(text ? { tone: 'error', text } : null);
    setSaving(false);
    // Focus: first invalid field, otherwise the message region.
    const first = FIELD_ORDER.find((key) => errors[key]);
    queueMicrotask(() => {
      if (first) document.getElementById(FIELD_IDS[first] ?? '')?.focus();
      else messageRef.current?.focus();
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setMessage(null);
    setFieldErrors({});

    // Only changed fields are sent; unchanged ones keep their stored value.
    const edit: ProfileEdit = {};
    const nextHandle = normalizeHandle(handle.trim());
    if (nextHandle !== baseline.handle) edit.handle = nextHandle;
    if (trimSpaces(displayName) !== baseline.displayName) edit.displayName = displayName;
    if (bio !== baseline.bio) edit.bio = bio;

    const errors: { -readonly [K in FieldKey]?: string } = {};
    const checked = validateProfileEdit(edit);
    if (!checked.ok) {
      for (const [field, code] of Object.entries(checked.errors)) {
        const text = PROFILE_FIELD_MESSAGES[`${field}.${code}`];
        if (text) errors[field as FieldKey] = text;
      }
    }
    if (file) {
      const avatarCheck = checkAvatarFile(file);
      if (avatarCheck !== 'ok') errors.avatarPath = PROFILE_FIELD_MESSAGES[`avatarPath.${avatarCheck}`];
    }
    if (Object.keys(errors).length > 0) return fail(errors, null);
    if (!file && Object.keys(edit).length === 0) {
      setMessage({ tone: 'info', text: 'There is nothing to save.' });
      return;
    }

    setSaving(true);
    let uploadedPath: string | undefined;
    if (file) {
      const upload = await uploadAvatar(baseline.userId, file);
      if (!upload.ok) return fail({ avatarPath: messageFor(upload.error.code) }, null);
      uploadedPath = upload.value;
    }

    const result = await updateProfile({
      ...(checked.ok ? checked.value : {}),
      ...(uploadedPath ? { avatarPath: uploadedPath } : {}),
    });
    if (!result.ok) {
      return fail(profileFieldMessagesFromDetail(result.error.detail) as ProfileFieldMessages, messageFor(result.error.code));
    }

    setBaseline({
      ...baseline,
      handle: edit.handle ?? baseline.handle,
      displayName: edit.displayName !== undefined ? trimSpaces(edit.displayName) : baseline.displayName,
      bio: edit.bio ?? baseline.bio,
      avatarPath: uploadedPath ?? baseline.avatarPath,
    });
    if (edit.displayName !== undefined) setDisplayName(trimSpaces(edit.displayName));
    if (edit.handle !== undefined) setHandle(edit.handle);
    if (uploadedPath) setCurrentAvatarUrl(avatarPublicUrl(uploadedPath));
    setFile(null);
    if (fileInput.current) fileInput.current.value = '';
    setSaving(false);
    setMessage({ tone: 'info', text: 'Profile saved.' });
    router.refresh();
    queueMicrotask(() => messageRef.current?.focus());
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5" aria-label="Edit profile">
      <div className="flex items-center gap-4">
        {currentAvatarUrl ? (
          // Plain <img>: a small fixed-size avatar from the project's public Storage origin; next/image would need
          // a remotePatterns entry for the (env-dependent) Supabase host and adds an optimizer round trip for nothing.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={currentAvatarUrl} alt="Your current avatar" width={64} height={64} className="size-16 rounded-full border border-border object-cover" />
        ) : (
          <span className="flex size-16 items-center justify-center rounded-full border border-border bg-surface-alt font-display text-heading text-text" aria-hidden="true">
            {(baseline.displayName || baseline.handle).slice(0, 1).toUpperCase()}
          </span>
        )}
        <Field
          id={AVATAR_ID}
          ref={fileInput}
          className="min-w-0 flex-1"
          label="Avatar"
          hint="JPEG, PNG or WebP, at most 3 MB."
          type="file"
          name="avatar"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          error={fieldErrors.avatarPath}
        />
      </div>
      <Field
        id={HANDLE_ID}
        label="Handle"
        hint="3 to 30 characters: lowercase letters a to z, digits 0 to 9 and underscores."
        name="handle"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
        value={handle}
        onChange={(event) => setHandle(event.target.value)}
        error={fieldErrors.handle}
      />
      <Field
        id={NAME_ID}
        label="Display name"
        hint="1 to 50 characters."
        name="displayName"
        autoComplete="name"
        required
        value={displayName}
        onChange={(event) => setDisplayName(event.target.value)}
        error={fieldErrors.displayName}
      />
      <Field
        id={BIO_ID}
        multiline
        label="Bio"
        hint="Up to 280 characters."
        name="bio"
        rows={4}
        value={bio}
        onChange={(event) => setBio(event.target.value)}
        error={fieldErrors.bio}
      />
      <AuthMessage ref={messageRef} tone={message?.tone ?? 'error'}>
        {message?.text}
      </AuthMessage>
      <Button type="submit" fullWidth loading={saving} loadingLabel="Saving">
        Save profile
      </Button>
    </form>
  );
}
