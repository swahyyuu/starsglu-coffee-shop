import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant =
  | 'primary'
  | 'highlight'
  | 'secondary'
  | 'ghost'
  | 'destructive'
  | 'quick-add';

export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-storm-green text-text-inverse border border-storm-green hover:bg-storm-green-800 disabled:bg-storm-green-200 disabled:border-storm-green-200 disabled:text-text-muted',
  highlight:
    'bg-vivid-cyan text-text-on-cyan border border-storm-green hover:bg-vivid-cyan-400 disabled:bg-surface-subtle disabled:border-border-subtle disabled:text-text-muted',
  secondary:
    'bg-surface text-text-primary border border-border-strong hover:bg-surface-subtle disabled:bg-surface-subtle disabled:border-border-subtle disabled:text-text-muted',
  ghost:
    'bg-transparent text-text-secondary border border-transparent hover:bg-surface-subtle hover:text-text-primary disabled:text-text-muted disabled:hover:bg-transparent',
  destructive:
    'bg-status-danger-bg text-status-danger-text border border-status-danger-border hover:bg-status-danger-text hover:text-text-inverse disabled:opacity-60',
  'quick-add':
    'w-9 h-9 p-0 rounded-full bg-storm-green text-text-inverse border border-storm-green hover:bg-storm-green-800 disabled:bg-surface-subtle disabled:border-border-subtle disabled:text-text-muted',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[36px] px-3 text-xs rounded-sm',
  md: 'min-h-[44px] px-4 text-sm rounded-md',
  lg: 'min-h-[48px] px-6 text-sm sm:text-base rounded-md',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    fullWidth = false,
    leftIcon,
    rightIcon,
    disabled,
    className = '',
    type = 'button',
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = Boolean(disabled || loading);
  const sizeClass = variant === 'quick-add' ? '' : SIZE_CLASSES[size];

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={[
        'inline-flex items-center justify-center gap-2 font-semibold transition-colors duration-150 ease-[var(--ease-operational)] select-none',
        'cursor-pointer disabled:cursor-not-allowed',
        VARIANT_CLASSES[variant],
        sizeClass,
        fullWidth ? 'w-full' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
      ) : (
        leftIcon
      )}
      {children}
      {!loading ? rightIcon : null}
    </button>
  );
});
