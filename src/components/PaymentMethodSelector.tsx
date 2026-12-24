import { Banknote, CreditCard } from 'lucide-react';
import type { PaymentMethod } from '../lib/backend';
import { cx } from '../lib/cx';
import { DemoBadge } from './ui/Badge';

interface PaymentMethodSelectorProps {
  availableMethods: readonly PaymentMethod[];
  value: PaymentMethod | undefined;
  onChange: (method: PaymentMethod) => void;
  emptyMessage: string;
}

const METHOD_OPTIONS: ReadonlyArray<{
  method: PaymentMethod;
  title: string;
  subtitle: string;
  icon: typeof CreditCard;
  isDemo?: boolean;
}> = [
  {
    method: 'stripe_card',
    title: 'Card (Stripe)',
    subtitle: 'Simulated demo checkout — no real card details collected or charged',
    icon: CreditCard,
    isDemo: true,
  },
  {
    method: 'cash',
    title: 'Cash',
    subtitle: 'Manual confirmation by the host after in-person payment',
    icon: Banknote,
  },
  {
    method: 'payid',
    title: 'PayID',
    subtitle: 'Manual bank transfer confirmation by the host',
    icon: Banknote,
  },
];

/**
 * Shared Event & Class Drop-In payment method radio group.
 * Keeps simulated Stripe DEMO labeling consistent across all checkout entry points.
 */
export function PaymentMethodSelector({
  availableMethods,
  value,
  onChange,
  emptyMessage,
}: PaymentMethodSelectorProps) {
  const visibleOptions = METHOD_OPTIONS.filter((opt) => availableMethods.includes(opt.method));

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-ink">Payment method</legend>
      {visibleOptions.length === 0 ? (
        <p className="rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn">{emptyMessage}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {visibleOptions.map((opt) => {
            const Icon = opt.icon;
            const selected = value === opt.method;
            return (
              <label
                key={opt.method}
                className={cx(
                  'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors',
                  selected ? 'border-[var(--host)] bg-[var(--host-soft)]/50' : 'border-line hover:border-ink/30',
                )}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  checked={selected}
                  onChange={() => onChange(opt.method)}
                  className="mt-1 accent-ink"
                />
                <Icon className="mt-0.5 size-4 shrink-0 text-ink-2" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                    <span>{opt.title}</span>
                    {opt.isDemo && <DemoBadge className="h-5 px-2 text-[10px]" />}
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-3">{opt.subtitle}</span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}
