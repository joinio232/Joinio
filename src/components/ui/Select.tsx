import { Check, ChevronDown } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { cx } from '../../lib/cx';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

interface SelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  size?: 'md' | 'sm';
  className?: string;
  ariaLabel?: string;
}

interface PanelPos {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placeAbove: boolean;
}

/**
 * Custom accessible dropdown matching Joinio's warm-paper, surface and shadow-pop visual system.
 * Uses viewport-measured fixed coordinates so menus align cleanly even inside overflow-scroll dialogs.
 */
export function Select({
  id: idProp,
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  disabled = false,
  invalid = false,
  describedBy,
  size = 'md',
  className,
  ariaLabel,
}: SelectProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const listboxId = `${id}-listbox`;

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pos, setPos] = useState<PanelPos | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeBuffer = useRef('');
  const typeTimer = useRef<number | undefined>(undefined);

  const selectedOption = options.find((o) => o.value === value);

  const firstEnabledIndex = (from = 0, step: 1 | -1 = 1) => {
    if (options.length === 0) return -1;
    for (let i = 0; i < options.length; i++) {
      const idx = (from + i * step + options.length) % options.length;
      if (!options[idx]?.disabled) return idx;
    }
    return -1;
  };

  const openMenu = (preferredIndex?: number) => {
    if (disabled || options.length === 0) return;
    const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
    const startIdx =
      preferredIndex !== undefined
        ? preferredIndex
        : selectedIdx >= 0
          ? selectedIdx
          : firstEnabledIndex(0, 1);
    setActiveIndex(startIdx);
    setOpen(true);
  };

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setPos(null);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const commit = (opt: SelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    closeMenu(true);
  };

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;

    const updatePosition = () => {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const pad = 12;
      const gap = 6;
      const spaceBelow = window.innerHeight - rect.bottom - pad;
      const spaceAbove = rect.top - pad;
      const placeAbove = spaceBelow < 210 && spaceAbove > spaceBelow;
      const available = placeAbove ? spaceAbove - gap : spaceBelow - gap;
      const maxHeight = Math.max(120, Math.min(264, available));
      const width = Math.min(rect.width, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));

      setPos(
        placeAbove
          ? { left, width, bottom: window.innerHeight - rect.top + gap, maxHeight, placeAbove: true }
          : { left, width, top: rect.bottom + gap, maxHeight, placeAbove: false },
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    const onScroll = (e: Event) => {
      if (listRef.current && e.target instanceof Node && listRef.current.contains(e.target)) return;
      updatePosition();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        closeMenu(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const el = optionRefs.current[activeIndex];
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        openMenu(firstEnabledIndex(options.length - 1, -1));
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const base = activeIndex >= 0 ? (activeIndex + 1) % options.length : 0;
      setActiveIndex(firstEnabledIndex(base, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const base = activeIndex >= 0 ? (activeIndex - 1 + options.length) % options.length : options.length - 1;
      setActiveIndex(firstEnabledIndex(base, -1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(firstEnabledIndex(0, 1));
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(firstEnabledIndex(options.length - 1, -1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const opt = options[activeIndex];
      if (opt && !opt.disabled) commit(opt);
    } else if (e.key === 'Tab') {
      closeMenu(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      window.clearTimeout(typeTimer.current);
      typeBuffer.current += e.key.toLowerCase();
      typeTimer.current = window.setTimeout(() => {
        typeBuffer.current = '';
      }, 500);
      const q = typeBuffer.current;
      const start = Math.max(0, activeIndex + 1);
      for (let i = 0; i < options.length; i++) {
        const idx = (start + i) % options.length;
        const opt = options[idx];
        if (!opt.disabled && opt.label.toLowerCase().startsWith(q)) {
          setActiveIndex(idx);
          break;
        }
      }
    }
  };

  return (
    <div ref={rootRef} className={cx('relative', className)}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={cx(
          'flex w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 text-left transition-[border-color,box-shadow,background-color]',
          size === 'md' ? 'h-11 text-[15px]' : 'h-10 text-sm',
          disabled
            ? 'cursor-not-allowed border-line bg-paper-2 text-ink-3'
            : cx(
                'cursor-pointer border-line-strong bg-surface text-ink hover:border-ink/30 focus:outline-none focus-visible:border-ink focus-visible:ring-4 focus-visible:ring-ember/35',
                open && 'border-ink ring-4 ring-ember/25',
                invalid && 'border-danger focus-visible:ring-danger/30',
              ),
        )}
      >
        <span className={cx('min-w-0 flex-1 truncate', !selectedOption && 'text-ink-3')}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={cx(
            'size-4 shrink-0 text-ink-3 transition-transform duration-200',
            open && 'rotate-180 text-ink',
          )}
          aria-hidden="true"
        />
      </button>

      {open && pos && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          style={{
            position: 'fixed',
            left: `${pos.left}px`,
            width: `${pos.width}px`,
            top: pos.top !== undefined ? `${pos.top}px` : undefined,
            bottom: pos.bottom !== undefined ? `${pos.bottom}px` : undefined,
            maxHeight: `${pos.maxHeight}px`,
          }}
          className={cx(
            'z-[70] animate-pop overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-1.5 shadow-pop',
            pos.placeAbove ? 'origin-bottom' : 'origin-top',
          )}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isActive = idx === activeIndex;
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                id={`${listboxId}-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled}
                onMouseEnter={() => {
                  if (!opt.disabled) setActiveIndex(idx);
                }}
                onClick={() => commit(opt)}
                className={cx(
                  'flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors',
                  opt.disabled
                    ? 'cursor-not-allowed text-ink-3/55'
                    : isSelected
                      ? 'bg-paper-2/75 font-semibold text-ink'
                      : isActive
                        ? 'bg-paper text-ink'
                        : 'text-ink-2 hover:bg-paper hover:text-ink',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{opt.label}</span>
                  {opt.description && (
                    <span className="mt-0.5 block truncate text-xs font-normal text-ink-3">{opt.description}</span>
                  )}
                </span>
                {isSelected && <Check className="size-4 shrink-0 text-ember" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
