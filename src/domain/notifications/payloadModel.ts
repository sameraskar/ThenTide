// Pure reference model for notification payload validation (Task 21.4, Property 22)
// Requirements: 16.5, 27.26

import { ALLOWED_PAYLOAD_KEYS, type NotificationType } from './types';

export interface PayloadValidationResult {
  valid: boolean;
  disallowedKeys?: string[];
  disallowedContent?: string[];
}

/** Prohibited keys that must never appear in notification payloads */
const PROHIBITED_KEYS = new Set([
  'body',
  'text',
  'payload',
  'media',
  'media_path',
  'storage_path',
  'ai_content',
  'ai_summary',
  'snapshot_content',
  'token',
  'secret',
]);

/**
 * Validates that a notification payload contains only the keys permitted for its type,
 * and contains no sensitive contribution text, media paths, or AI content (Req 16.5, 27.26).
 */
export function validateNotificationPayload(
  type: NotificationType,
  payload: Record<string, unknown>
): PayloadValidationResult {
  const allowed = new Set(ALLOWED_PAYLOAD_KEYS[type]);
  const disallowedKeys: string[] = [];
  const disallowedContent: string[] = [];

  for (const [key, value] of Object.entries(payload)) {
    // Check 1: Allowed keys
    if (!allowed.has(key)) {
      disallowedKeys.push(key);
    }

    // Check 2: Prohibited key names
    if (PROHIBITED_KEYS.has(key.toLowerCase())) {
      disallowedContent.push(`Prohibited key: ${key}`);
    }

    // Check 3: Value inspection for leaked text/media/AI structures
    if (typeof value === 'object' && value !== null) {
      disallowedContent.push(`Nested object not allowed in field ${key}`);
    }
  }

  const valid = disallowedKeys.length === 0 && disallowedContent.length === 0;
  return {
    valid,
    disallowedKeys: disallowedKeys.length > 0 ? disallowedKeys : undefined,
    disallowedContent: disallowedContent.length > 0 ? disallowedContent : undefined,
  };
}
