import { NotFoundContent } from '@/components/page/NotFoundContent';

// notFound() from a public page (malformed id, slug or handle): rendered inside the public shell.
export default function PublicNotFound() {
  return <NotFoundContent />;
}
