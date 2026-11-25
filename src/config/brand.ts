// Single source of the product name and tagline (Req 1.7, 1.8).
// Only this file under app/ or src/ (besides tests) may contain these literals.
// Keep syntax erasable (no enums, no parameter properties) and framework-free so Node type stripping and a
// future native client can import it. HTML metadata reads it through the Next.js Metadata API.
export const BRAND = Object.freeze({
  productName: 'ThenTide',
  tagline: 'What we thought. What happened. What remains.',
  shortDescription:
    'A time-based social archive that preserves what people thought, expected and felt at a moment, then sets those records beside what happened later.',
});

export type Brand = typeof BRAND;
