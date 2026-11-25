// Navigation styled as a button: a real <a> (design "Focus, targets, keyboard"). Internal hrefs go
// through next/link (typed routes); external URLs (scheme or protocol-relative) render a plain <a>
// with rel="noopener noreferrer". Same variants and 44 x 44 px minimum target as Button (Req 18.16).
import type { Route } from 'next';
import Link from 'next/link';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { buttonClasses, type ButtonVariant } from './buttonStyles';
import { Icon, type IconName } from './Icon';

export interface LinkButtonProps<T extends string> extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'children'> {
  href: Route<T>;
  children: ReactNode;
  variant?: ButtonVariant;
  /** Leading decorative icon. */
  icon?: IconName;
  fullWidth?: boolean;
}

const EXTERNAL = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

export function isExternalHref(href: string): boolean {
  return EXTERNAL.test(href);
}

/** Merges rel tokens and guarantees noopener + noreferrer. */
function externalRel(rel: string | undefined): string {
  const tokens = new Set((rel ?? '').split(/\s+/).filter(Boolean));
  tokens.add('noopener');
  tokens.add('noreferrer');
  return [...tokens].join(' ');
}

export function LinkButton<T extends string>({
  href,
  children,
  variant = 'primary',
  icon,
  fullWidth = false,
  className,
  rel,
  ...rest
}: LinkButtonProps<T>) {
  const classes = buttonClasses({ variant, fullWidth, className });
  const content = (
    <>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </>
  );
  if (isExternalHref(href)) {
    return (
      <a {...rest} href={href} rel={externalRel(rel)} className={classes}>
        {content}
      </a>
    );
  }
  return (
    <Link {...rest} href={href} rel={rel} className={classes}>
      {content}
    </Link>
  );
}
