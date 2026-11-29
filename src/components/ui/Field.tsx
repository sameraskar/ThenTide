// Labelled form control (design "Focus, targets, keyboard"): a visible <label> bound by id, optional
// hint and error linked through aria-describedby, aria-invalid while an error is shown, and a visible
// "(required)" marker (hidden from assistive technology, which hears the native `required` state).
// Hint, marker and error text use the body colour (text-muted is only 4.21:1 on the light page
// background). Error text adds a danger icon and a visually hidden "Error:" prefix, so it never relies
// on colour and keeps >= 4.5:1 in both themes (dark coral on surface is only 3.93:1).
// Inputs: 16 px text (no iOS zoom), at least 44 px tall, border in text-muted for >= 3:1 against the
// surface (WCAG 1.4.11; the decorative border token is 1.42:1).
import { useId, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { cx } from './cx';
import { Icon } from './Icon';

interface FieldBaseProps {
  label: ReactNode;
  hint?: ReactNode;
  /** Error message; when present the control gets aria-invalid="true". */
  error?: ReactNode;
  required?: boolean;
  /** Visible required marker text. */
  requiredLabel?: string;
  className?: string;
}

export type FieldInputProps = FieldBaseProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'required' | 'children'> & {
    multiline?: false;
    ref?: Ref<HTMLInputElement>;
  };

export type FieldTextareaProps = FieldBaseProps &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className' | 'required' | 'children'> & {
    multiline: true;
    ref?: Ref<HTMLTextAreaElement>;
  };

export type FieldProps = FieldInputProps | FieldTextareaProps;

const CONTROL_CLASSES =
  'block w-full min-h-target rounded-control border border-text-muted bg-surface px-3 py-2 font-sans text-body text-text ' +
  'placeholder:text-text-muted aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-60';

function joinIds(...ids: Array<string | undefined | false>): string | undefined {
  const joined = ids.filter(Boolean).join(' ');
  return joined === '' ? undefined : joined;
}

export function Field(props: FieldProps) {
  const autoId = useId();
  const { label, hint, error, required = false, requiredLabel = '(required)', className, id: idProp } = props;
  const id = idProp ?? `field-${autoId}`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const hasError = Boolean(error);
  const describedBy = joinIds(props['aria-describedby'], hintId, errorId);

  const shared = {
    id,
    required,
    'aria-describedby': describedBy,
    'aria-invalid': hasError ? true : undefined,
  } as const;

  let control: ReactNode;
  if (props.multiline) {
    const {
      label: _l,
      hint: _h,
      error: _e,
      required: _r,
      requiredLabel: _rl,
      className: _c,
      multiline: _m,
      id: _i,
      'aria-describedby': _d,
      rows = 4,
      ...textareaRest
    } = props;
    // Strip any untyped children prop before spreading onto <textarea> / <input>.
    if ('children' in textareaRest) delete (textareaRest as Record<string, unknown>).children;
    control = <textarea {...textareaRest} {...shared} rows={rows} className={cx(CONTROL_CLASSES, 'resize-y')} />;
  } else {
    const {
      label: _l,
      hint: _h,
      error: _e,
      required: _r,
      requiredLabel: _rl,
      className: _c,
      multiline: _m,
      id: _i,
      'aria-describedby': _d,
      type = 'text',
      ...inputRest
    } = props;
    if ('children' in inputRest) delete (inputRest as Record<string, unknown>).children;
    control = <input {...inputRest} {...shared} type={type} className={CONTROL_CLASSES} />;
  }

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="font-sans text-label text-text">
        {label}
        {required ? (
          <span aria-hidden="true" className="ms-1 font-sans text-body text-text">
            {requiredLabel}
          </span>
        ) : null}
      </label>
      {hint ? (
        <p id={hintId} className="font-sans text-body text-text">
          {hint}
        </p>
      ) : null}
      {control}
      {error ? (
        <p id={errorId} className="flex items-start gap-1.5 font-sans text-body text-text">
          <Icon name="circle-alert" className="mt-0.5 text-danger" />
          <span>
            <span className="sr-only">Error:</span> {error}
          </span>
        </p>
      ) : null}
    </div>
  );
}
