import type { Metadata } from 'next';
import { ReportsQueueView } from '@/features/moderation/ReportsQueueView';

export const metadata: Metadata = { title: 'Report Queue' };

export default function AdminReportsPage() {
  return (
    <div className="py-6 px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto">
      <ReportsQueueView />
    </div>
  );
}
