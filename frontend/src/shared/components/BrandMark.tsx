interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="32" height="32" rx="8" fill="var(--color-storm-green)" />
      <path
        d="M9 12.5H20V18.5C20 21.5376 17.5376 24 14.5 24C11.4624 24 9 21.5376 9 18.5V12.5Z"
        stroke="var(--color-white)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M20 14H22C23.3807 14 24.5 15.1193 24.5 16.5C24.5 17.8807 23.3807 19 22 19H20"
        stroke="var(--color-white)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M14.5 6.5L15.6 8.9L18 10L15.6 11.1L14.5 13.5L13.4 11.1L11 10L13.4 8.9L14.5 6.5Z"
        fill="var(--color-vivid-cyan)"
      />
    </svg>
  );
}
