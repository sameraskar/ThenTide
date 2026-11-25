'use client';

// Action primitive: always a real <button> (design "Focus, targets, keyboard"); navigation uses LinkButton.
// - `type` defaults to "button" so a Button inside a form never submits by accident.
// - `disabled` uses the native attribute (not focusable, not clickable).
// - `loading` (and an explicit `aria-disabled`) keeps the button focusable but inert: clicks and form
//   submission are prevented, `aria-busy` is set and the visible label (the accessible name) becomes
//   `loadingLabel`. The loading icon is static: spinners are not one of the approved animations (Req 18.22).
// - At least 44 x 44 px (Req 18.16) through `min-h-target min-w-target`.
import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { buttonClasses, type ButtonVariant } from './buttonStyles';
import { Icon, type IconName } from './Icon';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  children: ReactNode;
  variant?: ButtonVariant;
  /** Leading decorative icon. */
  icon?: IconName;
  loading?: boolean;
  /** Visible and accessible label while loading. */
  loadingLabel?: string;
  fullWidth?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export const DEFAULT_LOADING_LABEL = 'Please wait';

export function Button({
  children,
  variant = 'primary',
  icon,
  loading = false,
  loadingLabel = DEFAULT_LOADING_LABEL,
  fullWidth = false,
  type = 'button',
  className,
  onClick,
  'aria-disabled': ariaDisabled,
  ref,
  ...rest
}: ButtonProps) {
  const inert = loading || ariaDisabled === true || ariaDisabled === 'true';
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (inert) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={buttonClasses({ variant, fullWidth, className })}
      aria-disabled={inert ? true : undefined}
      aria-busy={loading ? true : undefined}
      onClick={handleClick}
    >
      {loading ? (
        <>
          <Icon name="hourglass" />
          <span>{loadingLabel}</span>
        </>
      ) : (
        <>
          {icon ? <Icon name={icon} /> : null}
          {children}
        </>
      )}
    </button>
  );
}
