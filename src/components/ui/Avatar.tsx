import type { HostColor } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { HOST_COLOR_TOKENS } from '../../lib/hostColors';

type MarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const hostSizes: Record<MarkSize, string> = {
  xs: 'size-6 rounded-[7px] text-[10px]',
  sm: 'size-8 rounded-[9px] text-xs',
  md: 'size-10 rounded-xl text-sm',
  lg: 'size-14 rounded-2xl text-lg',
  xl: 'size-24 rounded-[28px] text-[34px] sm:size-28 sm:text-[40px]',
};

/** A host's logo, or a monogram in its workspace colour. */
export function HostMark({
  name,
  logoUrl,
  color,
  size = 'md',
  className,
}: {
  name: string;
  logoUrl: string | null;
  color: HostColor;
  size?: MarkSize;
  className?: string;
}) {
  if (logoUrl) {
    return <img src={logoUrl} alt="" className={cx(hostSizes[size], 'shrink-0 bg-surface object-cover ring-1 ring-ink/10', className)} />;
  }
  return (
    <span
      aria-hidden="true"
      className={cx(hostSizes[size], 'inline-grid shrink-0 place-items-center font-display font-semibold tracking-tight text-white', className)}
      style={{ backgroundColor: (HOST_COLOR_TOKENS[color] ?? HOST_COLOR_TOKENS.ember).strong }}
    >
      {initials(name)}
    </span>
  );
}

const userSizes: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'size-6 text-[10px]',
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-20 text-2xl',
};

/** People are always round; hosts are rounded squares. */
export function UserAvatar({
  name,
  avatarUrl,
  size = 'md',
  className,
}: {
  name: string;
  avatarUrl: string | null;
  size?: keyof typeof userSizes;
  className?: string;
}) {
  if (avatarUrl) {
    return <img src={avatarUrl} alt="" className={cx(userSizes[size], 'shrink-0 rounded-full object-cover ring-1 ring-ink/10', className)} />;
  }
  return (
    <span
      aria-hidden="true"
      className={cx(userSizes[size], 'inline-grid shrink-0 place-items-center rounded-full bg-ink font-medium text-paper', className)}
    >
      {initials(name)}
    </span>
  );
}
