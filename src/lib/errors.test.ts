// Unit tests for the app error model (tasks 7.4, 7.5, 7.7; Req 2.5 to 2.7, 2.9, 2.11, 2.14, 2.22).
import { describe, expect, it } from 'vitest';

import { AppError, ERROR_MESSAGES, messageFor, PROFILE_FIELD_MESSAGES, profileFieldMessagesFromDetail, toAppError } from './errors';

describe('toAppError mapping', () => {
  const table: Array<[string, unknown, string]> = [
    ['CONFIG_INVALID', { code: 'CONFIG_INVALID', message: 'x' }, 'TT_CONFIG_MISSING'],
    ['email_not_confirmed code', { code: 'email_not_confirmed' }, 'AUTH_EMAIL_NOT_CONFIRMED'],
    ['Email not confirmed message', { message: 'Email not confirmed' }, 'AUTH_EMAIL_NOT_CONFIRMED'],
    ['invalid_credentials code', { code: 'invalid_credentials' }, 'AUTH_INVALID_CREDENTIALS'],
    ['Invalid login credentials message', { message: 'Invalid login credentials' }, 'AUTH_INVALID_CREDENTIALS'],
    ['captcha_failed code', { code: 'captcha_failed' }, 'AUTH_CAPTCHA_FAILED'],
    ['captcha message', { message: 'captcha verification process failed' }, 'AUTH_CAPTCHA_FAILED'],
    ['over_request_rate_limit', { code: 'over_request_rate_limit' }, 'AUTH_RATE_LIMITED'],
    ['over_email_send_rate_limit', { code: 'over_email_send_rate_limit' }, 'AUTH_RATE_LIMITED'],
    ['over_sms_send_rate_limit', { code: 'over_sms_send_rate_limit' }, 'AUTH_RATE_LIMITED'],
    ['too_many_requests', { code: 'too_many_requests' }, 'AUTH_RATE_LIMITED'],
    ['status 429', { status: 429, message: 'x' }, 'AUTH_RATE_LIMITED'],
    ['user_already_exists', { code: 'user_already_exists' }, 'AUTH_ALREADY_REGISTERED'],
    ['email_exists', { code: 'email_exists' }, 'AUTH_ALREADY_REGISTERED'],
    ['weak_password', { code: 'weak_password' }, 'TT_VALIDATION'],
    ['validation_failed', { code: 'validation_failed' }, 'TT_VALIDATION'],
    ['SQLSTATE 23505', { code: '23505', message: 'duplicate key' }, 'TT_CONFLICT'],
    ['SQLSTATE 23514', { code: '23514', message: 'check violation' }, 'TT_VALIDATION'],
    ['SQLSTATE 42501', { code: '42501', message: 'permission denied' }, 'TT_FORBIDDEN'],
    ['SQLSTATE P0002', { code: 'P0002', message: 'record not found' }, 'TT_NOT_FOUND'],
    ['AuthRetryableFetchError', { name: 'AuthRetryableFetchError', message: 'x' }, 'TT_SERVICE_UNAVAILABLE'],
    ['AuthUnknownError', { name: 'AuthUnknownError', message: 'x' }, 'TT_SERVICE_UNAVAILABLE'],
    ['AbortError', { name: 'AbortError', message: 'x' }, 'TT_SERVICE_UNAVAILABLE'],
    ['TimeoutError', { name: 'TimeoutError', message: 'x' }, 'TT_SERVICE_UNAVAILABLE'],
    ['status 0', { status: 0, message: 'x' }, 'TT_SERVICE_UNAVAILABLE'],
    ['status 503', { status: 503, message: 'x' }, 'TT_SERVICE_UNAVAILABLE'],
    ['Failed to fetch message', { message: 'Failed to fetch' }, 'TT_SERVICE_UNAVAILABLE'],
    ['unknown object', { message: 'something odd' }, 'TT_UNKNOWN'],
    ['empty object', {}, 'TT_UNKNOWN'],
  ];

  it.each(table)('%s -> %s', (_label, input, code) => {
    expect(toAppError(input).code).toBe(code);
  });

  it('maps a real TypeError("Failed to fetch") to TT_SERVICE_UNAVAILABLE', () => {
    expect(toAppError(new TypeError('Failed to fetch')).code).toBe('TT_SERVICE_UNAVAILABLE');
  });

  it('maps non-objects to TT_UNKNOWN without throwing', () => {
    for (const value of [null, undefined, 'x', 42, true]) expect(toAppError(value).code).toBe('TT_UNKNOWN');
  });

  it('returns an AppError unchanged', () => {
    const original = new AppError('TT_FORBIDDEN');
    expect(toAppError(original)).toBe(original);
  });

  it('passes TT_* codes through with JSON-parsed details', () => {
    const err = toAppError({ message: 'TT_HANDLE_TAKEN', code: 'P0001', details: '{"fields":{"handle":"taken"}}' });
    expect(err.code).toBe('TT_HANDLE_TAKEN');
    expect(err.detail).toEqual({ fields: { handle: 'taken' } });
    expect(err.sourceCode).toBe('P0001');
  });

  it('keeps non-JSON details as a string and accepts object details', () => {
    expect(toAppError({ message: 'TT_X', details: 'not json' }).detail).toBe('not json');
    expect(toAppError({ message: 'TT_X', details: { a: 1 } }).detail).toEqual({ a: 1 });
  });

  it('passes an Edge Function { error: "TT_..." } through', () => {
    expect(toAppError({ error: 'TT_MEDIA_UNAVAILABLE' }).code).toBe('TT_MEDIA_UNAVAILABLE');
  });

  it('does not treat lowercase or partial TT_ text as a passthrough code', () => {
    expect(toAppError({ message: 'tt_x' }).code).toBe('TT_UNKNOWN');
    expect(toAppError({ message: 'error TT_X happened' }).code).toBe('TT_UNKNOWN');
  });
});

describe('messageFor', () => {
  it('returns a non-empty string for every catalogue code', () => {
    for (const code of Object.keys(ERROR_MESSAGES)) {
      const text = messageFor(code);
      expect(typeof text).toBe('string');
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('falls back to the TT_UNKNOWN message for an unknown code', () => {
    expect(messageFor('TT_DOES_NOT_EXIST')).toBe(ERROR_MESSAGES.TT_UNKNOWN);
    expect(messageFor('')).toBe(ERROR_MESSAGES.TT_UNKNOWN);
  });

  it('AppError.message uses the catalogue', () => {
    expect(new AppError('AUTH_CAPTCHA_FAILED').message).toBe(ERROR_MESSAGES.AUTH_CAPTCHA_FAILED);
  });

  it('uses contribution sealing copy for event cutoff and frozen errors', () => {
    expect(messageFor('TT_PREDICTION_CUTOFF')).toBe('The early contribution cutoff time for this event has passed.');
    expect(messageFor('TT_PREDICTION_FROZEN')).toBe('Contributions for this event are sealed and can no longer be submitted.');
  });
});

describe('profileFieldMessagesFromDetail', () => {
  const keys: Array<[string, string]> = [
    ['handle', 'format'],
    ['handle', 'taken'],
    ['displayName', 'length'],
    ['bio', 'length'],
    ['avatarPath', 'path'],
    ['avatarPath', 'missing'],
    ['avatarPath', 'size'],
    ['avatarPath', 'type'],
    ['theme', 'invalid'],
  ];

  it.each(keys)('maps %s.%s to a message', (field, code) => {
    const out = profileFieldMessagesFromDetail({ fields: { [field]: code } });
    expect(out[field]).toBe(PROFILE_FIELD_MESSAGES[`${field}.${code}`]);
    expect(out[field]).toBeTruthy();
  });

  it('collects several fields and ignores unknown ones', () => {
    const out = profileFieldMessagesFromDetail({ fields: { handle: 'taken', bio: 'length', nope: 'x', theme: 'weird' } });
    expect(Object.keys(out).sort()).toEqual(['bio', 'handle']);
  });

  it('never throws on malformed detail', () => {
    for (const detail of [null, undefined, 'x', 3, [], {}, { fields: null }, { fields: 'x' }, { fields: { handle: 5 } }]) {
      expect(profileFieldMessagesFromDetail(detail)).toEqual({});
    }
  });
});

describe('Task 33.2: Consolidated Error Catalogue Safety', () => {
  const LEAKED_INTERNAL_TOKENS = [
    'public.',
    'postgres',
    'sqlstate',
    'syntax error',
    'foreign key',
    'pg_',
    'relation "',
    'table "',
    'column "',
  ];

  it('ensures every mapped error code has a non-empty user-facing message', () => {
    for (const [code, msg] of Object.entries(ERROR_MESSAGES)) {
      expect(typeof msg).toBe('string');
      expect(msg.trim().length).toBeGreaterThan(0);
      expect(messageFor(code)).toBe(msg);
    }
  });

  it('ensures no user-facing error message leaks internal implementation details', () => {
    for (const [code, msg] of Object.entries(ERROR_MESSAGES)) {
      const lower = msg.toLowerCase();
      for (const token of LEAKED_INTERNAL_TOKENS) {
        expect(lower.includes(token), `Message for ${code} contains technical token "${token}": ${msg}`).toBe(false);
      }
    }
  });
});
