// Shared Button / LinkButton classes. Token utilities only (app/globals.css @theme), no literal colours.
// Contrast of label on fill (WCAG 2.x, recomputed from src/theme/tokens.ts):
//   primary   accentText fill + bg label   light 6.17:1, dark 6.78:1
//   danger    danger fill + bg label       light 4.81:1, dark 4.75:1
//   secondary text on surfaceAlt           light 10.90:1, dark >= 9:1
//   quiet     accentText on any surface    >= 5.6:1 (light), >= 4.88:1 (dark)
// Solid, familiar controls: rounded-control (10 px), no pill, no gradient, no translucency.
// Hover only adds a cue (underline or border); every action works by tap, click or keyboard (Req 18.17).
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

const BASE =
  'inline-flex min-h-target min-w-target items-center justify-center gap-2 rounded-control border px-4 py-2 font-sans text-label select-none ' +
  'disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'border-accent-text bg-accent-text text-bg hover:underline underline-offset-4',
  secondary: 'border-border bg-surface-alt text-text hover:border-text-muted',
  quiet: 'border-transparent bg-transparent text-accent-text underline-offset-4 hover:underline',
  danger: 'border-danger bg-danger text-bg hover:underline underline-offset-4',
};

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  fullWidth?: boolean;
  className?: string;
}

export function buttonClasses({ variant = 'primary', fullWidth = false, className }: ButtonStyleOptions = {}): string {
  return cx(BASE, VARIANTS[variant], fullWidth && 'w-full', className);
}
