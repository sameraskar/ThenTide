// src/domain/notifications/recipients.property.test.ts
// Property 21: Notification recipients and idempotency
// Property 22: Notification payloads carry identifiers only
// Validates: Requirements 7.7, 16.3, 16.4, 16.5, 16.17, 21.9, 26.12, 26.13, 26.14, 26.16, 27.26, 23.22

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  NOTIFICATION_TYPES,
  ALLOWED_PAYLOAD_KEYS,
  type NotificationType,
} from './types';
import { resolveNotificationRecipients } from './recipientsModel';
import { validateNotificationPayload } from './payloadModel';

const notificationTypeArb = fc.constantFrom<NotificationType>(...NOTIFICATION_TYPES);

describe('Property 21: Notification recipients and idempotency', () => {
  it('Actor is excluded from recipients for all types except early_open_request (Req 7.7, 16.4)', () => {
    fc.assert(
      fc.property(
        notificationTypeArb,
        fc.uuid(),
        fc.array(fc.uuid(), { minLength: 0, maxLength: 10 }),
        (type, actorId, otherCandidates) => {
          const candidateSet = [actorId, ...otherCandidates];
          const resolved = resolveNotificationRecipients({
            type,
            actorId,
            candidateRecipients: candidateSet,
          });

          if (type === 'early_open_request') {
            // Requester is included (Req 7.7)
            expect(resolved).toContain(actorId);
          } else {
            // Actor is strictly excluded (Req 16.4, 26.14)
            expect(resolved).not.toContain(actorId);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it('Candidates holding unread notifications are excluded for dedupe-while-unread types (Req 16.17, 26.13)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<NotificationType>('group_contributions', 'event_activity'),
        fc.uuid(),
        fc.uniqueArray(fc.uuid(), { minLength: 2, maxLength: 6 }),
        (type, actorId, candidates) => {
          const existingUnread = new Set<string>([candidates[0]!]);

          const resolved = resolveNotificationRecipients({
            type,
            actorId,
            candidateRecipients: candidates,
            existingUnreadForScope: existingUnread,
          });

          // candidates[0] had an unread notification, so it must not be notified again
          expect(resolved).not.toContain(candidates[0]);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Recipient resolution is idempotent: repeating candidates produces exact same recipient set', () => {
    fc.assert(
      fc.property(
        notificationTypeArb,
        fc.uuid(),
        fc.array(fc.uuid(), { minLength: 1, maxLength: 8 }),
        (type, actorId, candidates) => {
          const once = resolveNotificationRecipients({
            type,
            actorId,
            candidateRecipients: candidates,
          });

          const duplicated = [...candidates, ...candidates, ...candidates];
          const twice = resolveNotificationRecipients({
            type,
            actorId,
            candidateRecipients: duplicated,
          });

          expect(twice).toEqual(once);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Property 22: Notification payloads carry identifiers only', () => {
  it('Valid payloads containing only permitted keys pass validation (Req 16.5)', () => {
    fc.assert(
      fc.property(notificationTypeArb, (type) => {
        const allowedKeys = ALLOWED_PAYLOAD_KEYS[type];
        const payload: Record<string, unknown> = {};
        for (const k of allowedKeys) {
          payload[k] = `sample-${k}`;
        }

        const res = validateNotificationPayload(type, payload);
        expect(res.valid).toBe(true);
        expect(res.disallowedKeys).toBeUndefined();
      }),
      { numRuns: 100 }
    );
  });

  it('Payloads containing prohibited keys (text, media, body, ai_content) are rejected (Req 16.5, 27.26)', () => {
    fc.assert(
      fc.property(
        notificationTypeArb,
        fc.constantFrom('text', 'body', 'payload', 'media', 'media_path', 'ai_content', 'ai_summary'),
        fc.string(),
        (type, leakedKey, leakedValue) => {
          const allowedKeys = ALLOWED_PAYLOAD_KEYS[type];
          const payload: Record<string, unknown> = {};
          for (const k of allowedKeys) {
            payload[k] = `sample-${k}`;
          }
          // Inject leaked content
          payload[leakedKey] = leakedValue;

          const res = validateNotificationPayload(type, payload);
          expect(res.valid).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('Nested objects are rejected to prevent embedding complex payload bodies (Req 16.5)', () => {
    fc.assert(
      fc.property(notificationTypeArb, (type) => {
        const allowedKeys = ALLOWED_PAYLOAD_KEYS[type];
        const payload: Record<string, unknown> = {};
        for (const k of allowedKeys) {
          payload[k] = `sample-${k}`;
        }
        if (allowedKeys.length > 0) {
          payload[allowedKeys[0]!] = { nested: 'object' };
          const res = validateNotificationPayload(type, payload);
          expect(res.valid).toBe(false);
        }
      }),
      { numRuns: 50 }
    );
  });
});
