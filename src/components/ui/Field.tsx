import { AlertCircle } from 'lucide-react';
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cx } from '../../lib/cx';

export const inputClasses =
  'w-full rounded-xl border border-line-strong bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-3/70 ' +
  'transition-[border-color,box-shadow] hover:border-ink/30 focus:outline-none focus:border-ink focus:ring-4 focus:ring-ember/35 ' +
  'aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/30 disabled:bg-paper-2 disabled:text-ink-3';

interface ShellProps {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function FieldShell({ id, label, hint, error, optional, trailing, children, className }: ShellProps) {
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
          {optional && <span className="ml-1.5 font-normal text-ink-3">Optional</span>}
        </label>
        {trailing}
      </div>
      {children}
      {error ? (
        <p key={error} id={`${id}-error`} className="flex animate-rise items-start gap-1.5 text-[13px] text-danger">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[13px] text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function describedBy(id: string, error?: string | null, hint?: ReactNode) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  prefix?: ReactNode;
  trailing?: ReactNode;
  after?: ReactNode;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, hint, error, optional, prefix, trailing, after, className, id: idProp, ...input },
  ref,
) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const aria = { 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy(id, error, hint) };
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} trailing={trailing} className={className}>
      {prefix ? (
        <div
          className={cx(
            'flex h-11 items-center rounded-xl border border-line-strong bg-surface pl-3.5 transition-[border-color,box-shadow]',
            'hover:border-ink/30 focus-within:border-ink focus-within:ring-4 focus-within:ring-ember/35',
            error && 'border-danger',
          )}
        >
          <span className="shrink-0 pr-1.5 text-[15px] text-ink-3 select-none">{prefix}</span>
          <input ref={ref} id={id} className="h-full w-full min-w-0 bg-transparent pr-3.5 text-[15px] text-ink outline-none placeholder:text-ink-3/70" {...aria} {...input} />
          {after}
        </div>
      ) : (
        <div className="relative">
          <input ref={ref} id={id} className={cx(inputClasses, 'h-11', after ? 'pr-11' : undefined)} {...aria} {...input} />
          {after && <div className="absolute inset-y-0 right-1 flex items-center">{after}</div>}
        </div>
      )}
    </FieldShell>
  );
});

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
}

export function TextArea({ label, hint, error, optional, maxLength, value, className, id: idProp, ...rest }: TextAreaProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const length = typeof value === 'string' ? value.length : 0;
  return (
    <FieldShell
      id={id}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      className={className}
      trailing={
        maxLength ? (
          <span className={cx('text-xs tabular-nums', length > maxLength * 0.9 ? 'text-warn' : 'text-ink-3')}>
            {length}/{maxLength}
          </span>
        ) : undefined
      }
    >
      <textarea
        id={id}
        value={value}
        maxLength={maxLength}
        className={cx(inputClasses, 'min-h-32 resize-y py-3 leading-relaxed')}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...rest}
      />
    </FieldShell>
  );
}

export function FormError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    // Keyed on the message: a new error, or the same one after another try, gives a small shake so it's noticed.
    <div key={message} role="alert" className="flex animate-nudge items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-3 text-sm text-danger">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
