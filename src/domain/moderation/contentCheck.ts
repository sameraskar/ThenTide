// src/domain/moderation/contentCheck.ts
// Pure model for content check evaluation and public release filtering (Task 27.3, 27.5; Property 36)
// Requirements: 19.11, 19.12, 19.16

import type { ContentCheckFailure } from './types';

const DISALLOWED_SCHEME_PATTERN = /^\s*(javascript|data|file|blob|vbscript|ftp|about):/i;
const EMBEDDED_DISALLOWED_SCHEME_PATTERN = /\b(javascript|data|file|blob|vbscript):/i;

/**
 * Checks whether a URL or text contains any disallowed URL scheme (any scheme other than http or https).
 * Requirement 19.11.
 */
export function hasDisallowedUrlScheme(text?: string | null, url?: string | null): boolean {
  if (url !== null && url !== undefined && url.trim().length > 0) {
    const trimmed = url.trim();
    if (DISALLOWED_SCHEME_PATTERN.test(trimmed)) {
      return true;
    }
    // Any scheme other than http or https is disallowed
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
      return true;
    }
  }

  if (text !== null && text !== undefined && text.trim().length > 0) {
    if (EMBEDDED_DISALLOWED_SCHEME_PATTERN.test(text)) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether content exceeds an allowed character length limit.
 * Requirement 19.11.
 */
export function exceedsLengthLimit(text?: string | null, maxLength?: number | null): boolean {
  if (text === null || text === undefined || maxLength === null || maxLength === undefined) {
    return false;
  }
  return text.length > maxLength;
}

/**
 * Checks whether content contains any term from an admin-maintained blocklist (case-insensitive).
 * Requirement 19.11.
 */
export function matchesBlocklist(
  text?: string | null,
  url?: string | null,
  blocklist?: readonly string[]
): string | null {
  if (!blocklist || blocklist.length === 0) {
    return null;
  }

  const normalizedText = (text ?? '').toLowerCase();
  const normalizedUrl = (url ?? '').toLowerCase();

  for (const rawTerm of blocklist) {
    const term = rawTerm.trim().toLowerCase();
    if (term.length === 0) continue;

    if (normalizedText.includes(term) || normalizedUrl.includes(term)) {
      return term;
    }
  }

  return null;
}

export interface ContentCheckInput {
  text?: string | null;
  url?: string | null;
  maxLength?: number | null;
  blocklist?: readonly string[];
}

export interface ContentCheckResult {
  passed: boolean;
  failedCheck: ContentCheckFailure | null;
  matchedBlocklistTerm?: string;
}

/**
 * Evaluates all content checks in canonical priority order:
 * 1. Disallowed URL scheme (Req 19.11)
 * 2. Length limit exceeded (Req 19.11)
 * 3. Content blocklist match (Req 19.11)
 */
export function evaluateContentCheck(input: ContentCheckInput): ContentCheckResult {
  if (hasDisallowedUrlScheme(input.text, input.url)) {
    return { passed: false, failedCheck: 'disallowed_url_scheme' };
  }

  if (exceedsLengthLimit(input.text, input.maxLength)) {
    return { passed: false, failedCheck: 'length_limit_exceeded' };
  }

  const matchedTerm = matchesBlocklist(input.text, input.url, input.blocklist);
  if (matchedTerm !== null) {
    return { passed: false, failedCheck: 'blocklist_match', matchedBlocklistTerm: matchedTerm };
  }

  return { passed: true, failedCheck: null };
}

export interface PublicReleaseCheckInput {
  contribution: {
    id: string;
    authorId: string;
    capsuleId: string;
    bodyText?: string | null;
    videoUrl?: string | null;
    sourceUrl?: string | null;
  };
  blocklist?: readonly string[];
}

export interface PublicReleaseCheckOutcome {
  passed: boolean;
  withheldFromPublicOutput: boolean;
  systemReportCreated: boolean;
  authorNotified: boolean;
  failedCheck: ContentCheckFailure | null;
  notificationType?: 'content_check_notice';
}

/**
 * Evaluates public release check on a Contribution at or after capsule opening (Req 19.11, 19.12).
 * If check fails:
 * - Withhold failing Contribution from Public_Output.
 * - Retain it unmodified for author and Admin review.
 * - Create a report with status OPEN and source 'system_content_check'.
 * - Notify author with 'content_check_notice'.
 */
export function evaluatePublicReleaseCheck(input: PublicReleaseCheckInput): PublicReleaseCheckOutcome {
  const checkResult = evaluateContentCheck({
    text: input.contribution.bodyText,
    url: input.contribution.sourceUrl ?? input.contribution.videoUrl,
    maxLength: 10000,
    blocklist: input.blocklist,
  });

  if (!checkResult.passed) {
    return {
      passed: false,
      withheldFromPublicOutput: true,
      systemReportCreated: true,
      authorNotified: true,
      failedCheck: checkResult.failedCheck,
      notificationType: 'content_check_notice',
    };
  }

  return {
    passed: true,
    withheldFromPublicOutput: false,
    systemReportCreated: false,
    authorNotified: false,
    failedCheck: null,
  };
}
