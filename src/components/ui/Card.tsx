// Surface card: surface fill, 1 px border, rounded-card (12 px), one restrained shadow token
// (blur 12, opacity 0.08), Req 18.10. No blur filters, translucency or gradients (Req 18.11).
import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

export type CardElement = 'div' | 'article' | 'section' | 'aside' | 'li';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: CardElement;
  /** `none` for edge-to-edge media (PhotoCard); `md` is 16 px on sm and 20 px from md up. */
  padding?: 'none' | 'md';
  children?: ReactNode;
}

export const CARD_CLASSES = 'rounded-card border border-border bg-surface text-text shadow-card';

export function Card({ as: Element = 'div', padding = 'md', className, children, ...rest }: CardProps) {
  return (
    <Element {...rest} className={cx(CARD_CLASSES, padding === 'md' && 'p-4 md:p-5', className)}>
      {children}
    </Element>
  );
}
