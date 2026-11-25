// src/domain/sources/htmlMeta.ts
// Pure TypeScript HTML metadata extraction model (Task 23.3, 23.7)
// Validates: Property 20 (Metadata extraction round trip)
// Requirements: 11.20, 4.17

export interface ExtractedMetadata {
  title: string | null;
  publisher: string | null;
  description: string | null;
  publishedAt: string | null;
  thumbnailUrl: string | null;
  canonicalUrl: string | null;
}

export function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return '';
      }
    });
}

export function extractMetadata(html: string): ExtractedMetadata {
  let headSlice = html.slice(0, 512 * 1024);
  const headEndIdx = headSlice.toLowerCase().indexOf('</head>');
  if (headEndIdx !== -1) {
    headSlice = headSlice.slice(0, headEndIdx + 7);
  }

  // Strip script and style blocks completely (Req 11.20)
  headSlice = headSlice.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
  headSlice = headSlice.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '');

  let title: string | null = null;
  let ogTitle: string | null = null;
  let ogSiteName: string | null = null;
  let ogDescription: string | null = null;
  let metaDescription: string | null = null;
  let publishedAt: string | null = null;
  let thumbnailUrl: string | null = null;
  let canonicalUrl: string | null = null;

  const titleMatch = headSlice.match(/<title[^>]*>([^<]*)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    title = decodeHtmlEntities(titleMatch[1].trim());
  }

  const metaRegex = /<meta\b([^>]+)>/gi;
  let metaMatch: RegExpExecArray | null;

  while ((metaMatch = metaRegex.exec(headSlice)) !== null) {
    const attrs = metaMatch[1]!;

    const getAttr = (name: string): string | null => {
      const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(attrs);
      if (match && match[1] !== undefined) return decodeHtmlEntities(match[1].trim());
      const unquoted = new RegExp(`(?:^|\\s)${name}\\s*=\\s*([^\\s"'>]+)`, 'i').exec(attrs);
      return unquoted && unquoted[1] ? decodeHtmlEntities(unquoted[1].trim()) : null;
    };

    const prop = (getAttr('property') || getAttr('name') || '').toLowerCase();
    const content = getAttr('content');

    if (!prop || !content) continue;

    if (prop === 'og:title') {
      ogTitle = content;
    } else if (prop === 'og:site_name') {
      ogSiteName = content;
    } else if (prop === 'og:description') {
      ogDescription = content;
    } else if (prop === 'description') {
      metaDescription = content;
    } else if (prop === 'og:image' || prop === 'og:image:url') {
      thumbnailUrl = content;
    } else if (
      prop === 'article:published_time' ||
      prop === 'datepublished' ||
      prop === 'pubdate' ||
      prop === 'date'
    ) {
      if (!publishedAt) publishedAt = content;
    }
  }

  const linkRegex = /<link\b([^>]+)>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkRegex.exec(headSlice)) !== null) {
    const attrs = linkMatch[1]!;
    const relMatch = /rel\s*=\s*["']?canonical["']?/i.exec(attrs);
    if (relMatch) {
      const hrefMatch = /href\s*=\s*["']([^"']*)["']/i.exec(attrs);
      if (hrefMatch && hrefMatch[1]) {
        canonicalUrl = decodeHtmlEntities(hrefMatch[1].trim());
      }
    }
  }

  const finalTitle = ogTitle || title;
  const description = ogDescription || metaDescription;
  const truncatedDesc = description ? description.slice(0, 500) : null;
  const truncatedTitle = finalTitle ? finalTitle.slice(0, 300) : null;
  const truncatedPub = ogSiteName ? ogSiteName.slice(0, 200) : null;

  return {
    title: truncatedTitle,
    publisher: truncatedPub,
    description: truncatedDesc,
    publishedAt,
    thumbnailUrl,
    canonicalUrl,
  };
}
