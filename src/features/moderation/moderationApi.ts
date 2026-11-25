// src/features/moderation/moderationApi.ts
// Client API operations for reporting and admin moderation review (Task 27.6)
// Requirements: 19.1-19.10, 27.30, 27.36, 27.43

import { createClient } from '@/lib/supabase/client';
import { toAppError, type AppError } from '@/lib/errors';
import type {
  ReportContentInput,
  ReportItem,
  TargetType,
  ModerationAction,
  InspectedContribution,
} from '@/domain/moderation/types';

export interface ApiResult<T> {
  ok: boolean;
  value?: T;
  error?: AppError;
}

/**
 * Submits a report on readable content not authored by the caller (Req 19.1, 19.2, 19.3, 19.4).
 */
export async function reportContent(
  input: ReportContentInput
): Promise<ApiResult<{ reportId: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('report_content', {
      p_target_type: input.targetType,
      p_target_id: input.targetId,
      p_category: input.category,
      p_comment: input.comment || '',
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const reportId = (data as any)?.report_id;
    return { ok: true, value: { reportId } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Lists OPEN reports for the Admin review queue, ordered oldest first (Req 19.5, 19.6).
 */
export async function adminListReports(
  cursor?: string | null,
  limit = 20
): Promise<ApiResult<{ items: ReportItem[]; hasMore: boolean; nextCursor?: string | null }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('admin_list_reports', {
      p_cursor: cursor || null,
      p_limit: limit,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as any;
    return {
      ok: true,
      value: {
        items: res?.items || [],
        hasMore: Boolean(res?.has_more),
        nextCursor: res?.next_cursor || null,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

export interface AdminReportTargetResult {
  report: ReportItem;
  targetType: TargetType;
  targetId: string;
  useInspectRpc: boolean;
  target?: any;
}

/**
 * Fetches the report and target record for review (Req 27.36, 27.37).
 * If the target is a contribution, tells the caller to use adminInspectReportedContribution.
 */
export async function adminGetReportTarget(
  reportId: string
): Promise<ApiResult<AdminReportTargetResult>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('admin_get_report_target', {
      p_report_id: reportId,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    const res = data as any;
    return {
      ok: true,
      value: {
        report: res?.report,
        targetType: res?.target_type,
        targetId: res?.target_id,
        useInspectRpc: Boolean(res?.use_inspect_rpc),
        target: res?.target,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Inspects a reported contribution through the dedicated audited report-review RPC (Req 27.43).
 */
export async function adminInspectReportedContribution(
  reportId: string,
  reason: string
): Promise<ApiResult<InspectedContribution>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('admin_inspect_reported_contribution', {
      p_report_id: reportId,
      p_reason: reason,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return { ok: true, value: data as InspectedContribution };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Restricts or quarantines content with a mandatory reason (Req 19.7, 19.9, 19.10).
 */
export async function adminModerate(
  reportId: string,
  action: ModerationAction,
  reason: string
): Promise<ApiResult<{ success: boolean; action: string; resultingState: string }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('admin_moderate', {
      p_report_id: reportId,
      p_action: action,
      p_reason: reason,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return {
      ok: true,
      value: {
        success: Boolean((data as any)?.success),
        action: (data as any)?.action,
        resultingState: (data as any)?.resulting_state,
      },
    };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}

/**
 * Dismisses a report, leaving target visibility unchanged (Req 19.8).
 */
export async function adminDismissReport(
  reportId: string
): Promise<ApiResult<{ success: boolean }>> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('admin_dismiss_report', {
      p_report_id: reportId,
    });

    if (error) {
      return { ok: false, error: toAppError(error) };
    }

    return { ok: true, value: { success: true } };
  } catch (err) {
    return { ok: false, error: toAppError(err) };
  }
}
