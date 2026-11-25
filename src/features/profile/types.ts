// Profile feature types (task 7.6; Req 2.8 to 2.11). Pure types, no framework imports.
import type { ThemePreference } from '@/domain/validation';

/** The caller's own profile: only columns granted to `authenticated` by migration 0005. */
export interface OwnProfile {
  /** Auth user id (profiles.auth_user_id), the first folder of avatar object names. */
  userId: string;
  handle: string;
  displayName: string;
  bio: string;
  /** Storage object name in bucket `avatars`, or null. */
  avatarPath: string | null;
  theme: ThemePreference;
}

/** Per-field messages, keyed like the TT_VALIDATION detail (`handle`, `displayName`, `bio`, `avatarPath`, `theme`). */
export type ProfileFieldMessages = Readonly<Partial<Record<'handle' | 'displayName' | 'bio' | 'avatarPath' | 'theme', string>>>;
