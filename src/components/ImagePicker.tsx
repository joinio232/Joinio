import { ImageUp, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { fileToCoverDataUrl, fileToSquareDataUrl } from '../lib/image';
import { Button } from './ui/Button';

/** Upload / replace / remove an image. Shows a preview via `children`. */
export function ImagePicker({
  label,
  value,
  onChange,
  children,
  hint = 'Square images work best. PNG or JPG, up to 5 MB.',
  shape = 'square',
  disabled = false,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  children: ReactNode;
  hint?: string;
  shape?: 'square' | 'cover';
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onFile = async (file: File | undefined) => {
    if (!file || disabled) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await (shape === 'cover' ? fileToCoverDataUrl(file) : fileToSquareDataUrl(file)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That image could not be used.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className={shape === 'cover' ? 'flex flex-col gap-4' : 'flex items-center gap-5'}>
      {children}
      <div className="min-w-0">
        <p id={`${id}-label`} className="text-sm font-medium">
          {label}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            ref={inputRef}
            id={id}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={disabled}
            className="sr-only"
            aria-labelledby={`${id}-label`}
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <Button variant="secondary" size="sm" loading={busy} disabled={disabled} onClick={() => inputRef.current?.click()}>
            {!busy && <ImageUp className="size-4" aria-hidden="true" />}
            {value ? 'Replace' : 'Upload image'}
          </Button>
          {value && (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onChange(null)}>
              <Trash2 className="size-4" aria-hidden="true" />
              Remove
            </Button>
          )}
        </div>
        <p className={error ? 'mt-1.5 text-[13px] text-danger' : 'mt-1.5 text-[13px] text-ink-3'} role={error ? 'alert' : undefined}>
          {error ?? hint}
        </p>
      </div>
    </div>
  );
}
