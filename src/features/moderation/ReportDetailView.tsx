'use client';

// src/features/moderation/ReportDetailView.tsx
// Admin review detail view with audited inspection and moderation actions (Task 27.6)
// Requirements: 19.5-19.10, 27.36, 27.43, 27.44, 27.45

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type {
  ReportItem,
  TargetType,
  ModerationAction,
  InspectedContribution,
} from '@/domain/moderation/types';
import { REPORT_CATEGORY_LABELS } from '@/domain/moderation/types';
import {
  adminGetReportTarget,
  adminInspectReportedContribution,
  adminModerate,
  adminDismissReport,
} from './moderationApi';
import { Badge, Button, Card, Field, Heading, StatusLabel, Text } from '@/components/ui';
import { formatLocal } from '@/domain/dates/formatting';

export interface ReportDetailViewProps {
  reportId: string;
}

export function ReportDetailView({ reportId }: ReportDetailViewProps) {
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState<ReportItem | null>(null);
  const [targetType, setTargetType] = useState<TargetType | null>(null);
  const [useInspectRpc, setUseInspectRpc] = useState(false);
  const [targetData, setTargetData] = useState<any>(null);

  // Inspection state
  const [inspectReason, setInspectReason] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectedContent, setInspectedContent] = useState<InspectedContribution | null>(null);

  // Moderation action state
  const [moderationReason, setModerationReason] = useState('');
  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [isForbidden, setIsForbidden] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const loadReport = async () => {
    setLoading(true);
    const res = await adminGetReportTarget(reportId);
    setLoading(false);

    if (!res.ok) {
      if (res.error?.code === 'TT_FORBIDDEN') {
        setIsForbidden(true);
      } else if (res.error?.code === 'TT_NOT_FOUND') {
        setNotFound(true);
      } else {
        setActionError(res.error?.message || 'Failed to load report.');
      }
      return;
    }

    if (res.value) {
      setReport(res.value.report);
      setTargetType(res.value.targetType);
      setUseInspectRpc(res.value.useInspectRpc);
      setTargetData(res.value.target);
    }
  };

  useEffect(() => {
    loadReport();
  }, [reportId]);

  const handleInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inspectReason.trim();
    if (trimmed.length < 1 || inspectReason.length > 500) {
      setInspectError('Inspection reason must be 1 to 500 characters.');
      return;
    }

    setInspectError(null);
    setInspecting(true);

    const res = await adminInspectReportedContribution(reportId, inspectReason);
    setInspecting(false);

    if (res.ok && res.value) {
      setInspectedContent(res.value);
    } else {
      setInspectError(res.error?.message || 'Inspection failed or was rejected.');
    }
  };

  const handleModerate = async (action: ModerationAction) => {
    setActionError(null);
    if (action !== 'dismiss') {
      const trimmed = moderationReason.trim();
      if (trimmed.length < 1 || moderationReason.length > 500) {
        setActionError('A reason of 1 to 500 characters is required for restriction or quarantine.');
        return;
      }
    }

    setSubmittingAction(action);

    if (action === 'dismiss') {
      const res = await adminDismissReport(reportId);
      setSubmittingAction(null);
      if (res.ok) {
        setActionSuccess('Report has been dismissed.');
        setReport((prev) => (prev ? { ...prev, status: 'DISMISSED' } : null));
      } else {
        setActionError(res.error?.message || 'Failed to dismiss report.');
      }
    } else {
      const res = await adminModerate(reportId, action, moderationReason);
      setSubmittingAction(null);
      if (res.ok) {
        setActionSuccess(`Content has been ${action === 'restrict' ? 'restricted' : 'quarantined'} and report marked RESOLVED.`);
        setReport((prev) => (prev ? { ...prev, status: 'RESOLVED' } : null));
      } else {
        setActionError(res.error?.message || 'Failed to execute moderation action.');
      }
    }
  };

  if (isForbidden) {
    return (
      <Card className="p-8 text-center space-y-4 max-w-lg mx-auto bg-surface border-border">
        <Heading as="h2" tone="accent">
          Access Denied
        </Heading>
        <Text tone="muted">
          You must be an administrator to review this report.
        </Text>
        <div className="pt-2">
          <Link href="/home" className="text-teal hover:underline text-sm font-medium">
            Return to Home
          </Link>
        </div>
      </Card>
    );
  }

  if (notFound) {
    return (
      <Card className="p-8 text-center space-y-4 max-w-lg mx-auto bg-surface border-border">
        <Heading as="h2">Report Not Found</Heading>
        <Text tone="muted">The requested report could not be found.</Text>
        <div className="pt-2">
          <Link href="/admin/reports" className="text-teal hover:underline text-sm font-medium">
            Back to Queue
          </Link>
        </div>
      </Card>
    );
  }

  if (loading || !report) {
    return (
      <div className="p-8 text-center">
        <Text tone="muted">Loading report details...</Text>
      </div>
    );
  }

  const isResolved = report.status === 'RESOLVED' || report.status === 'DISMISSED';

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div className="flex items-center justify-between gap-4">
        <Link href="/admin/reports" className="text-teal text-sm font-medium hover:underline">
          &larr; Back to Report Queue
        </Link>
        <StatusLabel
          kind={report.status === 'OPEN' ? 'pending' : report.status === 'RESOLVED' ? 'success' : 'unavailable'}
          label={report.status}
        />
      </div>

      {actionSuccess && (
        <div
          role="status"
          className="p-4 rounded bg-teal/10 border border-teal/30 text-teal text-sm"
        >
          {actionSuccess}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="p-4 rounded bg-danger/10 border border-danger/30 text-danger text-sm"
        >
          {actionError}
        </div>
      )}

      {/* Report Summary Card */}
      <Card className="p-6 space-y-4 bg-surface border-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Heading as="h2">Report Overview</Heading>
          <Badge tone="accent">
            {REPORT_CATEGORY_LABELS[report.category] || report.category}
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <Text tone="muted" className="text-sm">
              Report ID
            </Text>
            <Text className="font-mono text-xs">{report.id}</Text>
          </div>
          <div>
            <Text tone="muted" className="text-sm">
              Target Type
            </Text>
            <Text className="font-medium uppercase tracking-wider">{report.target_type}</Text>
          </div>
          <div>
            <Text tone="muted" className="text-sm">
              Reporter
            </Text>
            <Text>
              {report.source === 'system_content_check'
                ? 'System Content Check'
                : report.reporter_handle
                ? `@${report.reporter_handle}`
                : report.reporter_id || 'Authenticated user'}
            </Text>
          </div>
          <div>
            <Text tone="muted" className="text-sm">
              Submitted
            </Text>
            <Text>{formatLocal(new Date(report.created_at))}</Text>
          </div>
        </div>

        {report.comment && (
          <div className="pt-2 border-t border-border">
            <Text tone="muted" className="text-sm">
              Reporter Comment
            </Text>
            <Text className="mt-1 p-3 bg-surface-alt rounded border border-border/50 text-sm">
              {report.comment}
            </Text>
          </div>
        )}
      </Card>

      {/* Target Content Section */}
      <Card className="p-6 space-y-4 bg-surface border-border">
        <Heading as="h3">Reported Content</Heading>

        {useInspectRpc ? (
          <div className="space-y-4">
            <div className="p-4 rounded bg-warning/10 border border-warning/30 text-sm text-ink space-y-2">
              <Text className="font-semibold text-warning">
                Sealed Content Barrier (Requirement 27.43)
              </Text>
              <Text className="text-sm">
                Contribution payloads and media remain sealed. Inspecting this content requires an
                OPEN report, administrator privilege, and a mandatory reason (1 to 500 characters).
                Each inspection is recorded in the immutable audit log before content is returned.
              </Text>
            </div>

            {inspectedContent ? (
              <div className="p-4 bg-surface-alt rounded border border-border space-y-3">
                <div className="flex items-center justify-between">
                  <Text className="text-sm" tone="muted">
                    Inspected Contribution
                  </Text>
                  <Badge tone="neutral">
                    {inspectedContent.contribution.moderation_state}
                  </Badge>
                </div>

                {inspectedContent.payload?.body_text && (
                  <div className="space-y-1">
                    <Text className="text-sm" tone="muted">
                      Payload Text
                    </Text>
                    <div className="p-3 bg-surface rounded border border-border text-sm whitespace-pre-wrap">
                      {inspectedContent.payload.body_text}
                    </div>
                  </div>
                )}

                {inspectedContent.payload?.video_url && (
                  <div className="space-y-1">
                    <Text className="text-sm" tone="muted">
                      Video URL
                    </Text>
                    <Text className="text-sm font-mono">{inspectedContent.payload.video_url}</Text>
                  </div>
                )}

                {inspectedContent.source_card && (
                  <div className="space-y-1">
                    <Text className="text-sm" tone="muted">
                      Source Card URL
                    </Text>
                    <Text className="text-sm font-mono">{inspectedContent.source_card.url}</Text>
                  </div>
                )}

                {inspectedContent.media && inspectedContent.media.length > 0 && (
                  <div className="space-y-1">
                    <Text className="text-sm" tone="muted">
                      Attached Media Assets ({inspectedContent.media.length})
                    </Text>
                    <ul className="text-xs font-mono space-y-1">
                      {inspectedContent.media.map((m) => (
                        <li key={m.asset_id}>
                          Asset {m.asset_id} ({m.mime}, {m.width}x{m.height})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={handleInspect} className="space-y-3 pt-2">
                {inspectError && (
                  <div role="alert" className="p-3 text-sm rounded bg-danger/10 border border-danger/30 text-danger">
                    {inspectError}
                  </div>
                )}

                <Field
                  type="textarea"
                  label="Inspection Reason (audited)"
                  value={inspectReason}
                  onChange={(e) => setInspectReason(e.target.value)}
                  maxLength={500}
                  hint={`${500 - inspectReason.length} characters remaining`}
                  placeholder="Explain why inspection of this sealed contribution is required..."
                  required
                  rows={2}
                />

                <Button
                  type="submit"
                  variant="primary"
                  loading={inspecting}
                  loadingLabel="Inspecting & Auditing..."
                  disabled={isResolved}
                >
                  Inspect Content (Audited)
                </Button>
              </form>
            )}
          </div>
        ) : (
          <div className="p-4 bg-surface-alt rounded border border-border text-sm">
            {targetData ? (
              <pre className="font-mono text-xs overflow-x-auto p-2 bg-surface rounded">
                {JSON.stringify(targetData, null, 2)}
              </pre>
            ) : (
              <Text tone="muted">Target data is unavailable or has been removed.</Text>
            )}
          </div>
        )}
      </Card>

      {/* Decision Actions Card */}
      {!isResolved && (
        <Card className="p-6 space-y-4 bg-surface border-border">
          <Heading as="h3">Moderation Decision</Heading>
          <Text tone="muted" className="text-sm">
            Restricting or quarantining content requires a reason (1 to 500 characters) and resolves the report.
          </Text>

          <Field
            type="textarea"
            label="Decision Reason"
            value={moderationReason}
            onChange={(e) => setModerationReason(e.target.value)}
            maxLength={500}
            hint={`${500 - moderationReason.length} characters remaining`}
            placeholder="Reason for restriction, quarantine, or dismissal..."
            rows={3}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => handleModerate('dismiss')}
              loading={submittingAction === 'dismiss'}
              loadingLabel="Dismissing..."
            >
              Dismiss Report
            </Button>

            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleModerate('restrict')}
                loading={submittingAction === 'restrict'}
                loadingLabel="Restricting..."
              >
                Restrict Content
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => handleModerate('quarantine')}
                loading={submittingAction === 'quarantine'}
                loadingLabel="Quarantining..."
              >
                Quarantine Content
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
