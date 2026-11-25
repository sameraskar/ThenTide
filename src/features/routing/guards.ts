// Route parameter guards for pages: a malformed parameter renders the not-found page before any data
// request (cheap format checks from ./params). The Annual_Record year is handled by its page instead,
// because Req 22.11 asks for the empty state rather than a 404.
import { notFound } from 'next/navigation';

import { isEventSlug, isProfileHandle, isUuid } from './params';

export function uuidOrNotFound(value: string): string {
  if (!isUuid(value)) notFound();
  return value;
}

export function eventSlugOrNotFound(value: string): string {
  if (!isEventSlug(value)) notFound();
  return value;
}

export function profileHandleOrNotFound(value: string): string {
  if (!isProfileHandle(value)) notFound();
  return value;
}
