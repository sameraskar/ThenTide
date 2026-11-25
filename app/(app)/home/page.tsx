import type { Metadata } from 'next';
import { HomeDashboard } from '@/features/home/HomeDashboard';

export const metadata: Metadata = {
  title: 'Home',
  description: 'Your archive pulse: filling capsules, upcoming openings, group activity, followed events, and recently opened public records.',
};

/**
 * Home screen and Archive Pulse (Req 15.1 to 15.11, Task 33.1).
 * Replaces the skeleton from task 3.8.
 */
export default function HomePage() {
  return <HomeDashboard />;
}
