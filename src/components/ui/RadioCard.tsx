import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

interface RadioCardProps<T extends string> {
  name: string;
  value: T;
  checked: boolean;
  onChange: (value: T) => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  compact?: boolean;
}

export function RadioCard<T extends string>({ name, value, checked, onChange, title, description, icon, compact }: RadioCardProps<T>) {
  return (
    <label
      className={cx(
        'group relative flex cursor-pointer gap-3 rounded-2xl border bg-surface transition-[border-color,box-shadow,background-color,scale] duration-200 active:scale-[0.985]',
        compact ? 'items-center p-3.5' : 'items-start p-4',
        checked ? 'border-ink shadow-[inset_0_0_0_1px_var(--color-ink)]' : 'border-line-strong hover:border-ink/35',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ember',
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onChange(value)} className="sr-only" />
      {icon && (
        <span
          className={cx(
            'grid size-10 shrink-0 place-items-center rounded-xl transition-colors',
            checked ? 'bg-ink text-paper' : 'bg-paper-2 text-ink-2 group-hover:text-ink',
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 pr-6">
        <span className="font-medium text-ink">{title}</span>
        {description && <span className="text-[13px] leading-snug text-ink-3">{description}</span>}
      </span>
      <span
        className={cx(
          'absolute right-3.5 top-3.5 grid size-5 place-items-center rounded-full border transition-colors',
          checked ? 'border-ink bg-ink text-paper' : 'border-line-strong bg-surface text-transparent',
        )}
        aria-hidden="true"
      >
        <Check className={cx('size-3 transition-[scale] duration-300 ease-spring', checked ? 'scale-100' : 'scale-0')} strokeWidth={3} />
      </span>
    </label>
  );
}
