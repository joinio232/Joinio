import { Eye, EyeOff } from 'lucide-react';

export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="grid size-9 place-items-center rounded-lg text-ink-3 transition-colors hover:text-ink"
      aria-label={shown ? 'Hide password' : 'Show password'}
      aria-pressed={shown}
    >
      {shown ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
    </button>
  );
}
