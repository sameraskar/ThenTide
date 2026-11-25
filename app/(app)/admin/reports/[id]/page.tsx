import type { Metadata } from 'next';
import { uuidOrNotFound } from '@/features/routing/guards';
import { ReportDetailView } from '@/features/moderation/ReportDetailView';

export const metadata: Metadata = { title: 'Review Report' };

export default async function AdminReportPage({ params }: PageProps<'/admin/reports/[id]'>) {
  const id = uuidOrNotFound((await params).id);
  return (
    <div className="py-6 px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto">
      <ReportDetailView reportId={id} />
    </div>
  );
}
