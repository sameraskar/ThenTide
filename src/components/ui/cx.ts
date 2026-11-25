/** Joins class names, skipping falsy values. No merging logic: primitives own their base classes. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
