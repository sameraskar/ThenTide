import { NotFoundContent } from '@/components/page/NotFoundContent';

// notFound() from a protected page (malformed id or slug): rendered inside the app shell.
export default function AppNotFound() {
  return <NotFoundContent />;
}
