// Typography roles (Req 18.6): Newsreader for display/title/heading, Source Sans 3 for body and
// labels, IBM Plex Mono for dates and metadata. Sizes, line heights and weights come from the
// text-* role utilities mapped in app/globals.css (src/theme/typography.ts).
// `as` picks the semantic element; the visual role is independent of it.
import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

export type TextVariant = 'display' | 'title' | 'heading' | 'body' | 'body-strong' | 'label' | 'meta';

/**
 * Text colour roles (TEXT_UTILITY_RULES in src/theme/contrast.ts; same in both themes):
 * `muted` only on surface / cards (light 4.76:1, dark 7.67:1), never on the page background (light
 * 4.21:1) or surface-alt (light 3.85:1). `now` only on the page background (light 4.88:1, dark 4.75:1),
 * never on surface (dark 3.93:1) or surface-alt. `default` and `accent` pass on every surface.
 */
export type TextTone = 'inherit' | 'default' | 'muted' | 'accent' | 'now';

export const VARIANT_CLASSES: Record<TextVariant, string> = {
  display: 'font-display text-display text-balance',
  title: 'font-display text-title text-balance',
  heading: 'font-display text-heading',
  body: 'font-sans text-body',
  'body-strong': 'font-sans text-body-strong',
  label: 'font-sans text-label',
  meta: 'font-mono text-meta',
};

export const TONE_CLASSES: Record<TextTone, string> = {
  inherit: '',
  default: 'text-text',
  muted: 'text-text-muted',
  accent: 'text-accent-text',
  now: 'text-now-text',
};

type TextElement = 'p' | 'span' | 'div' | 'strong' | 'em' | 'small' | 'time' | 'label' | 'dt' | 'dd' | 'li' | 'figcaption';

export interface TextProps extends HTMLAttributes<HTMLElement> {
  as?: TextElement;
  variant?: TextVariant;
  tone?: TextTone;
  /** For `as="time"`. */
  dateTime?: string;
  /** For `as="label"`. */
  htmlFor?: string;
  children?: ReactNode;
}

const DEFAULT_ELEMENT: Record<TextVariant, TextElement> = {
  display: 'p',
  title: 'p',
  heading: 'p',
  body: 'p',
  'body-strong': 'p',
  label: 'span',
  meta: 'span',
};

export function Text({ as, variant = 'body', tone = 'inherit', className, children, ...rest }: TextProps) {
  const Element = as ?? DEFAULT_ELEMENT[variant];
  return (
    <Element {...rest} className={cx(VARIANT_CLASSES[variant], TONE_CLASSES[tone], className)}>
      {children}
    </Element>
  );
}

export type HeadingLevel = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

export interface HeadingProps extends HTMLAttributes<HTMLHeadingElement> {
  /** Semantic level; required so the outline is always a deliberate choice. */
  as: HeadingLevel;
  variant?: Extract<TextVariant, 'display' | 'title' | 'heading'>;
  tone?: TextTone;
  children: ReactNode;
}

export function Heading({ as: Element, variant = 'heading', tone = 'inherit', className, children, ...rest }: HeadingProps) {
  return (
    <Element {...rest} className={cx(VARIANT_CLASSES[variant], TONE_CLASSES[tone], className)}>
      {children}
    </Element>
  );
}
