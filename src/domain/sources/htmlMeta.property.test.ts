// src/domain/sources/htmlMeta.property.test.ts
// Property test for metadata extraction round trip (Task 23.7)
// Validates: Property 20 (Requirement 11.20)

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { extractMetadata, decodeHtmlEntities } from './htmlMeta';

describe('Property 20: Metadata extraction round trip', () => {
  it('extracts title, Open Graph properties, and date from HTML head, independent of script tags', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 80 }).map((s) => s.replace(/[<>&"']/g, ' ').trim() || 'Sample Title'),
        fc.string({ minLength: 1, maxLength: 60 }).map((s) => s.replace(/[<>&"']/g, ' ').trim() || 'Sample Publisher'),
        fc.string({ minLength: 1, maxLength: 120 }).map((s) => s.replace(/[<>&"']/g, ' ').trim() || 'Sample Description'),
        fc.constantFrom('2026-05-15T12:00:00Z', '2025-11-01', '2024-01-01T00:00:00.000Z'),
        fc.string({ minLength: 5, maxLength: 100 }), // arbitrary script content
        (rawTitle, rawPublisher, rawDesc, rawDate, scriptContent) => {
          const html = `
            <!DOCTYPE html>
            <html lang="en">
            <head>
              <meta charset="utf-8">
              <script>
                // Script block should never be evaluated or leak into metadata
                var title = "${scriptContent}";
                var ogTitle = "Fake Title from JS";
              </script>
              <title>${rawTitle}</title>
              <meta property="og:title" content="${rawTitle}">
              <meta property="og:site_name" content="${rawPublisher}">
              <meta property="og:description" content="${rawDesc}">
              <meta property="article:published_time" content="${rawDate}">
              <meta property="og:image" content="https://example.com/thumb.jpg">
              <link rel="canonical" href="https://example.com/canonical">
              <style>
                body { color: red; }
              </style>
            </head>
            <body>
              <h1>Article</h1>
              <script>console.log("body script");</script>
            </body>
            </html>
          `;

          const meta = extractMetadata(html);

          expect(meta.title).toBe(rawTitle.slice(0, 300));
          expect(meta.publisher).toBe(rawPublisher.slice(0, 200));
          expect(meta.description).toBe(rawDesc.slice(0, 500));
          expect(meta.publishedAt).toBe(rawDate);
          expect(meta.thumbnailUrl).toBe('https://example.com/thumb.jpg');
          expect(meta.canonicalUrl).toBe('https://example.com/canonical');
        }
      ),
      { numRuns: 100 }
    );
  });

  it('correctly decodes standard and numeric HTML entities', () => {
    const rawWithEntities = '&quot;World&apos;s Best News&quot; &amp; &lt;Updates&gt; &#39;Special&#39;';
    const decoded = decodeHtmlEntities(rawWithEntities);
    expect(decoded).toBe('"World\'s Best News" & <Updates> \'Special\'');

    const html = `
      <html>
      <head>
        <title>&quot;Breaking News&quot; &amp; Analysis</title>
        <meta property="og:site_name" content="The Daily &amp; Herald">
      </head>
      <body></body>
      </html>
    `;

    const meta = extractMetadata(html);
    expect(meta.title).toBe('"Breaking News" & Analysis');
    expect(meta.publisher).toBe('The Daily & Herald');
  });

  it('never extracts content from script tags even if formatted like metadata', () => {
    const htmlWithFakeMetaInScript = `
      <html>
      <head>
        <script>
          const fakeMeta = '<meta property="og:title" content="Malicious Script Title">';
          document.write(fakeMeta);
        </script>
        <title>Real Clean Title</title>
      </head>
      <body></body>
      </html>
    `;

    const meta = extractMetadata(htmlWithFakeMetaInScript);
    expect(meta.title).toBe('Real Clean Title');
    expect(meta.title).not.toContain('Malicious');
  });
});
