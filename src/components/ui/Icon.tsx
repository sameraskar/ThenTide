// The only lucide-react importer (Req 18.9; enforced by eslint.config.mjs `thentide/icons`).
// One line-icon family, one stroke width (1.75), three sizes (16/20/24). Icons inherit `currentColor`,
// so colour comes from a `text-*` token utility on the icon or its parent.
// Decorative by default (`aria-hidden`); pass `label` when the icon alone carries meaning.
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Ban,
  Bell,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleExclamationPoint,
  CirclePlay,
  CircleSlash,
  CircleUser,
  Clock,
  Compass,
  ExternalLink,
  GitCommitVertical,
  Hourglass,
  House,
  Info,
  Lock,
  LockOpen,
  Menu,
  Monitor,
  Moon,
  OctagonExclamationPoint,
  PencilLine,
  Plus,
  Quote,
  Radio,
  Search,
  Settings,
  SquarePlus,
  Sun,
  TriangleExclamationPoint,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { ICON_STROKE_WIDTH, iconSizes, type IconSize } from '@/theme/icons';
import { cx } from './cx';

/** Registered icons. Add entries here instead of importing lucide-react elsewhere. */
const ICONS = {
  archive: Archive,
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  ban: Ban,
  bell: Bell,
  calendar: Calendar,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'circle-check': CircleCheck,
  'circle-alert': CircleExclamationPoint,
  'circle-slash': CircleSlash,
  clock: Clock,
  compass: Compass,
  'external-link': ExternalLink,
  timeline: GitCommitVertical,
  hourglass: Hourglass,
  home: House,
  info: Info,
  lock: Lock,
  'lock-open': LockOpen,
  menu: Menu,
  monitor: Monitor,
  moon: Moon,
  'octagon-alert': OctagonExclamationPoint,
  pencil: PencilLine,
  'play-circle': CirclePlay,
  plus: Plus,
  quote: Quote,
  radio: Radio,
  search: Search,
  settings: Settings,
  'square-plus': SquarePlus,
  sun: Sun,
  'triangle-alert': TriangleExclamationPoint,
  user: CircleUser,
  users: Users,
  x: X,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

export interface IconProps {
  name: IconName;
  size?: IconSize;
  /** Accessible name. Without it the icon is decorative and hidden from assistive technology. */
  label?: string;
  className?: string;
}

export function Icon({ name, size = 'md', label, className }: IconProps) {
  const Glyph = ICONS[name];
  const px = iconSizes[size];
  const a11y = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const };
  return (
    <Glyph
      {...a11y}
      size={px}
      strokeWidth={ICON_STROKE_WIDTH}
      focusable="false"
      data-icon={name}
      className={cx('shrink-0', className)}
    />
  );
}
