// Neutral placeholder imagery for stub screens. The approved concept uses photographs; until real media
// exists (uploads stay disabled, MEDIA_UPLOADS_ENABLED=false) these flat, gradient-free scenes stand in for
// them. Colours come only from token fill/stroke utilities, so they follow the theme. The accessible name
// always says "Placeholder illustration" so nobody mistakes it for a record's photo.
import { cx } from '@/components/ui/cx';

export type PlaceholderScene = 'horizon' | 'city' | 'stadium' | 'turbines' | 'group';
export type PlaceholderAspect = '4/3' | '16/9' | '1/1';

const ASPECT_CLASSES: Record<PlaceholderAspect, string> = {
  '4/3': 'aspect-4/3',
  '16/9': 'aspect-video',
  '1/1': 'aspect-square',
};

export const PLACEHOLDER_PREFIX = 'Placeholder illustration';

export interface PlaceholderArtProps {
  scene: PlaceholderScene;
  /** What the illustration stands in for, e.g. "city skyline at dusk". */
  description: string;
  aspect?: PlaceholderAspect;
  className?: string;
}

function Hills() {
  return (
    <>
      <path className="fill-border" d="M0 210 C 70 170 130 180 200 200 S 330 170 400 190 V300 H0 Z" />
      <path className="fill-accent" d="M0 240 C 90 205 160 225 230 240 S 350 215 400 230 V300 H0 Z" />
    </>
  );
}

function Scene({ scene }: { scene: PlaceholderScene }) {
  switch (scene) {
    case 'horizon':
      return (
        <>
          <circle className="fill-future" cx="290" cy="120" r="34" />
          <path className="fill-border" d="M0 190 L 70 140 L 130 175 L 200 120 L 270 170 L 330 135 L 400 165 V300 H0 Z" />
          <Hills />
          <path className="fill-text" d="M0 270 C 120 250 260 262 400 255 V300 H0 Z" />
        </>
      );
    case 'city':
      return (
        <>
          <circle className="fill-now" cx="300" cy="96" r="26" />
          <g className="fill-accent-text">
            <rect x="24" y="150" width="34" height="150" />
            <rect x="66" y="120" width="28" height="180" />
            <rect x="102" y="168" width="40" height="132" />
            <rect x="150" y="96" width="22" height="204" />
            <rect x="180" y="140" width="46" height="160" />
            <rect x="234" y="160" width="30" height="140" />
            <rect x="272" y="128" width="36" height="172" />
            <rect x="316" y="176" width="58" height="124" />
          </g>
          <path className="fill-text" d="M0 262 H400 V300 H0 Z" />
        </>
      );
    case 'stadium':
      return (
        <>
          <g className="fill-future">
            <circle cx="70" cy="56" r="8" />
            <circle cx="200" cy="40" r="8" />
            <circle cx="330" cy="56" r="8" />
          </g>
          <path className="fill-border" d="M0 120 C 100 80 300 80 400 120 V300 H0 Z" />
          <ellipse className="fill-accent" cx="200" cy="230" rx="170" ry="54" />
          <ellipse className="fill-none stroke-bg" cx="200" cy="230" rx="44" ry="16" strokeWidth="3" />
          <path className="stroke-bg" d="M200 176 V284" strokeWidth="3" />
          <path className="fill-text" d="M0 280 C 120 268 280 268 400 280 V300 H0 Z" />
        </>
      );
    case 'turbines':
      return (
        <>
          <circle className="fill-now" cx="80" cy="200" r="30" />
          <Hills />
          <g className="fill-none stroke-text" strokeWidth="3" strokeLinecap="round">
            {[150, 240, 320].map((x, i) => {
              const top = 110 + i * 14;
              return (
                <g key={x}>
                  <path d={`M${x} ${top} V250`} />
                  <path d={`M${x} ${top} L${x - 30} ${top + 18} M${x} ${top} L${x + 26} ${top + 20} M${x} ${top} L${x + 4} ${top - 34}`} />
                </g>
              );
            })}
          </g>
        </>
      );
    case 'group':
      return (
        <>
          <circle className="fill-future" cx="200" cy="140" r="40" />
          <Hills />
          <g className="fill-text">
            {[120, 175, 230, 285].map((x, i) => (
              <g key={x}>
                <circle cx={x} cy={190 - (i % 2) * 8} r="16" />
                <path d={`M${x - 24} 300 V${236 - (i % 2) * 8} Q ${x} ${206 - (i % 2) * 8} ${x + 24} ${236 - (i % 2) * 8} V300 Z`} />
              </g>
            ))}
          </g>
        </>
      );
  }
}

export function PlaceholderArt({ scene, description, aspect = '4/3', className }: PlaceholderArtProps) {
  return (
    <div className={cx('relative w-full overflow-hidden bg-surface-alt', ASPECT_CLASSES[aspect], className)}>
      <svg
        role="img"
        aria-label={`${PLACEHOLDER_PREFIX}: ${description}`}
        viewBox="0 0 400 300"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
        focusable="false"
      >
        <Scene scene={scene} />
      </svg>
    </div>
  );
}
