// Route parameter checks (pure; no React, Next.js or Supabase). Cheap format checks run before any query so
// malformed URLs never reach the Backend. Formats follow the schema in design.md: ids are uuid, Event slugs
// match ^[a-z0-9-]{1,100}$, Profile handles ^[a-z0-9_]{3,30}$ compared case-insensitively (Req 2.8), and an
// Annual_Record year is a four-digit integer (Req 22.11).
import { parseAnnualRecordYear } from '@/domain/validation/reference';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_SLUG = /^[a-z0-9-]{1,100}$/;
const PROFILE_HANDLE = /^[a-z0-9_]{3,30}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

export function isEventSlug(value: string): boolean {
  return EVENT_SLUG.test(value);
}

export function isProfileHandle(value: string): boolean {
  return PROFILE_HANDLE.test(value);
}

export { parseAnnualRecordYear };
