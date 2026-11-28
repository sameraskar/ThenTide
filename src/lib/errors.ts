// App error model and the central client message catalogue (design "Error Handling", Req 2.5 to 2.7, 2.14,
// 2.22; Req 11.22, 13.17, 16.11, 19.16). Every user-facing error string lives here, not in components.
// Pure TypeScript: no React, Next.js, DOM or @supabase imports; Supabase errors are read structurally.

export type AppErrorCode =
  | 'AUTH_SIGNUP_SENT'
  | 'AUTH_EMAIL_NOT_CONFIRMED'
  | 'AUTH_INVALID_CREDENTIALS'
  | 'AUTH_RATE_LIMITED'
  | 'AUTH_CAPTCHA_FAILED'
  | 'AUTH_ALREADY_REGISTERED'
  | 'TT_CONFIG_MISSING'
  | 'TT_VALIDATION'
  | 'TT_CONFLICT'
  | 'TT_FORBIDDEN'
  | 'TT_SERVICE_UNAVAILABLE'
  | 'TT_SIGN_IN_REQUIRED'
  | 'TT_NOT_FOUND'
  | 'TT_STATE'
  | 'TT_UNKNOWN'
  | `TT_${string}`;

/** Client messages (English for the MVP). Codes without an entry use the TT_UNKNOWN message. */
export const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  // Auth
  AUTH_SIGNUP_SENT: 'Check your email to confirm your account.',
  AUTH_EMAIL_NOT_CONFIRMED: 'Your email address is not verified yet. Check your inbox for the verification link, or send a new one.',
  AUTH_INVALID_CREDENTIALS: 'Email or password is incorrect.',
  AUTH_RATE_LIMITED: 'Too many attempts. Try again later.',
  AUTH_CAPTCHA_FAILED: 'The CAPTCHA check failed. Try again.',
  // Never shown for sign-up (the sign-up screen shows the identical confirmation instead, Req 2.3).
  AUTH_ALREADY_REGISTERED: 'This request could not be completed.',

  // General & Config
  TT_CONFIG_MISSING: 'The app is not configured correctly. Try again later.',
  TT_VALIDATION: 'Some values are not valid. Check the fields and try again.',
  TT_CONFLICT: 'That conflicts with existing data. Check your input and try again.',
  TT_FORBIDDEN: 'You are not allowed to do that.',
  TT_SERVICE_UNAVAILABLE: 'The service is unavailable. Try again.',
  TT_SIGN_IN_REQUIRED: 'Please sign in to continue.',
  TT_NOT_FOUND: 'The requested item was not found.',
  TT_STATE: 'The capsule is not in the required state for this operation.',

  // Profiles
  TT_HANDLE_TAKEN: 'That handle is unavailable.',
  TT_HANDLE_FORMAT: 'A handle has 3 to 30 characters: lowercase letters a to z, digits 0 to 9 and underscores.',
  TT_USER_NOT_FOUND: 'No user was found with that handle.',

  // Capsules lifecycle & personal
  TT_CAPSULE_SEALED: 'This capsule is sealed. Changes can no longer be made.',
  TT_CAPSULE_SEALED_DATES: 'Opening dates cannot be changed after sealing.',
  TT_CANNOT_CANCEL: 'This capsule can no longer be cancelled.',
  TT_CONFIRMATION_REQUIRED: 'Confirmation is required before proceeding.',
  TT_CONFIRMATION_STALE: 'The terms or dates have changed. Please confirm the latest details.',
  TT_NOT_AUTHOR: 'Only the contribution author can edit or delete this entry.',
  TT_NOT_OPENED: 'This capsule has not yet opened.',

  // Group capsules & contracts
  TT_GROUP_MANUAL_SEAL: 'Group capsules cannot be manually sealed. They seal automatically at their sealing deadline.',
  TT_NOT_CREATOR: 'Only the group creator can perform this action.',
  TT_NOT_MEMBER: 'You must be an accepted member on the frozen roster to perform this action.',
  TT_PROPOSAL_PENDING: 'A contract terms proposal is already pending approval by accepted members.',
  TT_DEADLINE_IMMUTABLE: 'The sealing deadline cannot be changed after contract version 1 is confirmed.',
  TT_VERSION_NOT_PENDING: 'The specified contract version is not currently pending acceptance.',
  TT_VERSION_STALE: 'The contract version has changed. Please review the current in-force terms.',
  TT_ALREADY_INVITED: 'This user is already an accepted member or has an open invitation.',
  TT_INVITATION_EXPIRED: 'This invitation has expired.',
  TT_INVITATION_CLOSED: 'This invitation is no longer open for responses.',

  // Contributions, media & content checks
  TT_TYPE_NOT_ALLOWED: 'This capsule does not accept this contribution type.',
  TT_MEDIA_TOO_LARGE: 'The uploaded file exceeds the 3 MB limit.',
  TT_MEDIA_TYPE: 'This file type is not supported. Use JPEG, PNG, or WebP.',
  TT_MEDIA_LIMIT: 'This capsule has reached the maximum photo limit.',
  TT_MEDIA_DIMENSIONS: 'The longest side of the image must be at most 2048 px.',
  TT_MEDIA_UNAVAILABLE: 'Image processing is unavailable.',
  TT_CONSENT_LOCKED: 'Consent settings are locked and can no longer be modified.',
  TT_CONTENT_CHECK: 'Content check failed. Please check your submission and try again.',

  // Early opening & voting
  TT_DATE_NOT_FUTURE: 'The proposed opening date must be in the future.',
  TT_DATE_PAST: 'The proposed opening date must be in the future.',
  TT_DATE_NOT_EARLIER: 'The proposed opening date must be earlier than the current scheduled opening date.',
  TT_REQUEST_PENDING: 'An early-opening request is already pending for this capsule.',
  TT_REQUEST_CLOSED: 'This early-opening request is closed or has reached its expiration deadline.',
  TT_DUPLICATE_VOTE: 'You have already submitted a vote on this early-opening request.',
  TT_WRONG_CAPSULE: 'This request does not belong to the specified capsule.',

  // Events
  TT_PREDICTION_CUTOFF: 'The early contribution cutoff time for this event has passed.',
  TT_PREDICTION_FROZEN: 'Contributions for this event are sealed and can no longer be submitted.',
  TT_EVENT_WINDOW: 'The live experience window is closed or not yet open.',
  TT_REFLECTION_NOT_OPEN: 'Reflections can only be submitted after the event has ended.',
  TT_PHASE_DISALLOWS: 'The current event room phase does not allow this record type.',
  TT_NOTICE_REQUIRED: 'Please review and acknowledge the public posting notice before submitting.',

  // Reports & moderation
  TT_REPORT_NOT_OPEN: 'This report is closed.',
  TT_REPORT_TARGET_MISMATCH: 'The report does not match this item.',
  TT_USE_INSPECT_RPC: 'Use the inspection function for reported contributions.',
  TT_ALREADY_REPORTED: 'You have already submitted a report for this content.',

  // Annual records & admin
  TT_NOT_ELIGIBLE: 'This item is not eligible for this action.',

  // Demo
  TT_DEMO_READ_ONLY: 'Showcase and template records are read-only.',
  TT_DEMO_NOT_OWNER: 'Fast-forward and reset are available only in your own demo sandbox.',
  TT_DEMO_TARGET_INVALID: 'The target time is invalid. It must be later than the current demo clock and within the sandbox limit.',
  TT_DEMO_CAPACITY: 'The interactive demo is currently at capacity. The read-only Showcase remains available.',
  TT_DEMO_UPLOADS_DISABLED: 'Uploads are unavailable in the demo.',
  TT_DEMO_NOT_PERSONA: 'Simulated actions are only available for demo personas.',
  TT_DEMO_EXPIRED: 'This demo sandbox has expired.',
  TT_DEMO_ACTIVE_EXISTS: 'An active sandbox already exists for this session.',

  // Fallback
  TT_UNKNOWN: 'Something went wrong. Try again.',
};

/** Early-open specific error message catalogue (Req 7.2, 7.3, 7.4, 7.5, 7.10, 7.11, 7.12). */
export const EARLY_OPEN_ERROR_MESSAGES: Record<string, string> = {
  TT_DATE_PAST: 'The proposed opening date must be in the future.',
  TT_DATE_NOT_EARLIER: 'The proposed opening date must be earlier than the current scheduled opening date.',
  TT_REQUEST_PENDING: 'An early-opening request is already pending for this capsule.',
  TT_REQUEST_CLOSED: 'This early-opening request is closed or has reached its expiration deadline.',
  TT_DUPLICATE_VOTE: 'You have already submitted a vote on this early-opening request.',
  TT_NOT_MEMBER: 'Only accepted members on the frozen roster are eligible to request or vote.',
  TT_STATE: 'The capsule is not sealed or is not eligible for early-opening requests.',
  TT_NOT_FOUND: 'The requested early-opening record was not found.',
};

export function getEarlyOpenErrorMessage(code: string, fallback?: string): string {
  return EARLY_OPEN_ERROR_MESSAGES[code] ?? fallback ?? 'An unexpected error occurred with the early-opening request.';
}

/** Group capsule specific error message catalogue (Req 5.5, 5.12, 5.16, 5.17, 6.2, 6.7, 6.8). */
export const GROUP_ERROR_MESSAGES: Record<string, string> = {
  TT_GROUP_MANUAL_SEAL: 'Group capsules cannot be manually sealed. They seal automatically at their sealing deadline.',
  TT_NOT_CREATOR: 'Only the group creator can perform this action.',
  TT_NOT_MEMBER: 'You must be an accepted member of this group capsule.',
  TT_PROPOSAL_PENDING: 'A contract terms proposal is already pending approval by accepted members.',
  TT_DEADLINE_IMMUTABLE: 'The sealing deadline cannot be changed after contract version 1 is confirmed.',
  TT_VERSION_NOT_PENDING: 'The specified contract version is not currently pending acceptance.',
  TT_VERSION_STALE: 'The contract version has changed. Please review the current in-force terms.',
  TT_ALREADY_INVITED: 'This user is already an accepted member or has an open invitation.',
  TT_INVITATION_EXPIRED: 'This invitation has expired.',
  TT_INVITATION_CLOSED: 'This invitation is no longer open for responses.',
  TT_USER_NOT_FOUND: 'No user was found with that handle.',
  TT_CANNOT_CANCEL: 'This capsule can no longer be cancelled.',
  TT_CAPSULE_SEALED: 'This capsule is sealed. Changes can no longer be made.',
  TT_STATE: 'The capsule is not in the required state for this operation.',
};

export function getGroupErrorMessage(code: string, fallback?: string): string {
  return GROUP_ERROR_MESSAGES[code] ?? fallback ?? 'An unexpected error occurred with the group capsule.';
}

/**
 * Per-field messages for a rejected profile edit (update_profile TT_VALIDATION detail `{"fields": {...}}`,
 * migration 0007; Req 2.9, 2.11). Keys are `<field>.<code>`.
 */
export const PROFILE_FIELD_MESSAGES: Readonly<Record<string, string>> = {
  'handle.format': 'A handle has 3 to 30 characters: lowercase letters a to z, digits 0 to 9 and underscores.',
  'handle.taken': 'That handle is unavailable.',
  'displayName.length': 'The display name must be 1 to 50 characters.',
  'bio.length': 'The bio must be at most 280 characters.',
  'avatarPath.path': 'The avatar image is not valid. Choose another image.',
  'avatarPath.missing': 'The avatar image was not uploaded. Try again.',
  'avatarPath.size': 'The avatar image must be at most 3 MB.',
  'avatarPath.type': 'The avatar image must be a JPEG, PNG or WebP file.',
  'theme.invalid': 'Choose system, light or dark.',
};

/**
 * Field-level messages from a TT_VALIDATION `detail` of update_profile. Unknown fields or codes are ignored
 * (the form-level TT_VALIDATION message still shows). Never throws.
 */
export function profileFieldMessagesFromDetail(detail: unknown): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  if (detail === null || typeof detail !== 'object') return out;
  const fields = (detail as { fields?: unknown }).fields;
  if (fields === null || typeof fields !== 'object') return out;
  for (const [field, code] of Object.entries(fields as Record<string, unknown>)) {
    if (typeof code !== 'string') continue;
    const message = PROFILE_FIELD_MESSAGES[`${field}.${code}`];
    if (message) out[field] = message;
  }
  return out;
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  /** Parsed `detail` of an app.fail error, when present. */
  readonly detail: unknown;
  /** Original provider code (for example the Auth `code`), kept for branching, never shown. */
  readonly sourceCode: string | undefined;

  constructor(code: AppErrorCode, options: { detail?: unknown; sourceCode?: string } = {}) {
    super(messageFor(code));
    this.name = 'AppError';
    this.code = code;
    this.detail = options.detail;
    this.sourceCode = options.sourceCode;
  }
}

const UNKNOWN_MESSAGE = 'Something went wrong. Try again.';

export function messageFor(code: string): string {
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.TT_UNKNOWN ?? UNKNOWN_MESSAGE;
}

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  status?: unknown;
  details?: unknown;
  error?: unknown;
}

const TT_CODE = /^TT_[A-Z0-9_]+$/;

const RATE_LIMIT_CODES: ReadonlySet<string> = new Set([
  'over_request_rate_limit',
  'over_email_send_rate_limit',
  'over_sms_send_rate_limit',
  'too_many_requests',
]);

function parseDetail(details: unknown): unknown {
  if (typeof details !== 'string') return details;
  try {
    return JSON.parse(details);
  } catch {
    return details;
  }
}

function isNetworkFailure(e: ErrorLike): boolean {
  const name = typeof e.name === 'string' ? e.name : '';
  const message = typeof e.message === 'string' ? e.message : '';
  if (name === 'AuthRetryableFetchError' || name === 'AuthUnknownError' || name === 'AbortError' || name === 'TimeoutError') return true;
  if (name === 'TypeError' && /failed to fetch|network|load failed|fetch failed/i.test(message)) return true;
  return e.status === 0 || /failed to fetch|networkerror|fetch failed/i.test(message);
}

/**
 * Maps any thrown value or Supabase error object to an AppError (never throws).
 * Order: AppError, config, TT_* passthrough, Auth codes, SQLSTATE, HTTP status, network, TT_UNKNOWN.
 */
export function toAppError(input: unknown): AppError {
  if (input instanceof AppError) return input;
  if (input === null || typeof input !== 'object') return new AppError('TT_UNKNOWN');
  const e = input as ErrorLike;
  const message = typeof e.message === 'string' ? e.message : '';
  const code = typeof e.code === 'string' ? e.code : undefined;
  const status = typeof e.status === 'number' ? e.status : undefined;

  if (code === 'CONFIG_INVALID') return new AppError('TT_CONFIG_MISSING', { sourceCode: code });

  // RPC errors: message = 'TT_<CODE>', detail = JSON. Edge Functions: { error: 'TT_<CODE>' }.
  const ttSource = TT_CODE.test(message) ? message : typeof e.error === 'string' && TT_CODE.test(e.error) ? e.error : undefined;
  if (ttSource) return new AppError(ttSource as AppErrorCode, { detail: parseDetail(e.details), sourceCode: code });

  // Supabase Auth.
  if (code === 'email_not_confirmed' || /^email not confirmed$/i.test(message)) {
    return new AppError('AUTH_EMAIL_NOT_CONFIRMED', { sourceCode: code });
  }
  if (code === 'invalid_credentials' || /^invalid login credentials$/i.test(message)) {
    return new AppError('AUTH_INVALID_CREDENTIALS', { sourceCode: code });
  }
  if (code === 'captcha_failed' || /captcha/i.test(message)) return new AppError('AUTH_CAPTCHA_FAILED', { sourceCode: code });
  if ((code !== undefined && RATE_LIMIT_CODES.has(code)) || status === 429) {
    return new AppError('AUTH_RATE_LIMITED', { sourceCode: code });
  }
  if (code === 'user_already_exists' || code === 'email_exists') return new AppError('AUTH_ALREADY_REGISTERED', { sourceCode: code });
  if (code === 'weak_password' || code === 'validation_failed') return new AppError('TT_VALIDATION', { sourceCode: code });

  // Constraint and trigger errors that escaped an RPC, by SQLSTATE.
  if (code === '23505') return new AppError('TT_CONFLICT', { sourceCode: code });
  if (code === '23514') return new AppError('TT_VALIDATION', { sourceCode: code });
  if (code === '42501') return new AppError('TT_FORBIDDEN', { sourceCode: code });
  if (code === 'P0002') return new AppError('TT_NOT_FOUND', { sourceCode: code });

  if (isNetworkFailure(e) || (status !== undefined && status >= 500)) {
    return new AppError('TT_SERVICE_UNAVAILABLE', { sourceCode: code });
  }
  return new AppError('TT_UNKNOWN', { sourceCode: code });
}
