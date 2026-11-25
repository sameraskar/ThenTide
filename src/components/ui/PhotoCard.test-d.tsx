// Compile-only type fixture, checked by `pnpm typecheck` (tsc over the whole project); never rendered
// and not matched by the Vitest include patterns. Each @ts-expect-error fails the typecheck if the
// line ever compiles, so these lines prove PhotoCard requires meaningful alt text by type.
import { PhotoCard } from './PhotoCard';

declare const runtimeAlt: string;

export const typeFixtures = [
  <PhotoCard key="ok-literal" src="/a.jpg" alt="Friends on a hillside at sunset" />,
  <PhotoCard key="ok-runtime" src="/a.jpg" alt={runtimeAlt} />,
  <PhotoCard key="ok-decorative" src="/a.jpg" decorative />,
  <PhotoCard key="ok-decorative-empty" src="/a.jpg" alt="" decorative />,
  // @ts-expect-error alt is required
  <PhotoCard key="missing-alt" src="/a.jpg" />,
  // @ts-expect-error an empty alt needs the explicit decorative flag
  <PhotoCard key="empty-alt" src="/a.jpg" alt="" />,
  // @ts-expect-error a decorative image cannot carry alt text
  <PhotoCard key="decorative-with-alt" src="/a.jpg" alt="A photo" decorative />,
];
