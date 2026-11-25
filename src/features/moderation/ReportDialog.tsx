'use client';

// src/features/moderation/ReportDialog.tsx
// Accessible dialog for reporting readable content (Task 27.6)
// Requirements: 19.1, 19.2, 19.3, 19.4

import { useState, useId } from 'react';
import {
  type ReportCategory,
  REPORT_CATEGORIES,
  REPORT_CATEGORY_LABELS,
  type TargetType,
} from '@/domain/moderation/types';
import { reportContent } from './moderationApi';
import { Button, Card, Field, Heading, Text } from '@/components/ui';

export interface ReportDialogProps {
  targetType: TargetType | 'capsule_contribution';
  targetId: string;
  isOpen: boolean;
  onClose: () => void;
}

export function ReportDialog({ targetType, targetId, isOpen, onClose }: ReportDialogProps) {
  const [category, setCategory] = useState<ReportCategory | ''>('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const categorySelectId = useId();

  if (!isOpen) return null;

  const handleReset = () => {
    setCategory('');
    setComment('');
    setSubmitting(false);
    setSuccess(false);
    setErrorMsg(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!category) {
      setErrorMsg('Please select a report category.');
      return;
    }

    if (comment.length > 1000) {
      setErrorMsg('Comment must not exceed 1,000 characters.');
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);

    const res = await reportContent({
      targetType,
      targetId,
      category: category as ReportCategory,
      comment,
    });

    setSubmitting(false);

    if (res.ok) {
      setSuccess(true);
    } else {
      if (res.error?.code === 'TT_ALREADY_REPORTED') {
        setErrorMsg('You have already submitted a report for this content.');
      } else if (res.error?.code === 'TT_FORBIDDEN') {
        setErrorMsg('You cannot report this content or your own content.');
      } else {
        setErrorMsg(res.error?.message || 'Failed to submit report. Please try again.');
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
    >
      <Card className="w-full max-w-md p-6 space-y-5 bg-surface text-ink shadow-lg">
        {success ? (
          <div className="space-y-4">
            <Heading as="h3" id="report-dialog-title" tone="accent">
              Report received
            </Heading>
            <Text>
              Thank you for helping keep the community safe. An administrator will review this report.
            </Text>
            <div className="flex justify-end pt-2">
              <Button onClick={handleReset} variant="primary">
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <Heading as="h3" id="report-dialog-title">
                Report content
              </Heading>
              <Text tone="muted" className="text-sm">
                Select a reason for reporting this content. Reports are reviewed by administrators.
              </Text>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="p-3 text-sm rounded bg-danger/10 border border-danger/30 text-danger"
              >
                {errorMsg}
              </div>
            )}

            <div className="space-y-1">
              <label
                htmlFor={categorySelectId}
                className="block text-sm font-medium text-ink"
              >
                Category <span className="text-danger">*</span>
              </label>
              <select
                id={categorySelectId}
                value={category}
                onChange={(e) => setCategory(e.target.value as ReportCategory)}
                required
                className="w-full px-3 py-2 text-sm border rounded bg-surface border-border text-ink focus:outline-hidden focus:ring-2 focus:ring-teal"
              >
                <option value="">Select a category...</option>
                {REPORT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {REPORT_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <Field
              type="textarea"
              label="Additional comments (optional)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={1000}
              hint={`${1000 - comment.length} characters remaining`}
              rows={3}
            />

            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={handleReset}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={submitting}
                loadingLabel="Submitting..."
              >
                Submit Report
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
