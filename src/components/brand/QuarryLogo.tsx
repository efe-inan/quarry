interface QuarryLogoProps {
  className?: string;
}

/**
 * 4-strata octagonal Quarry emblem (Swiss geometric drafting style).
 */
export function QuarryLogo({ className = 'h-7 w-7' }: QuarryLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path d="M 19 10 H 45 L 54 19 H 10 Z" fill="currentColor" />
      <path d="M 10 21.5 H 25.5 L 21.5 25.5 V 31 H 10 Z" fill="currentColor" />
      <path d="M 38.5 21.5 H 54 V 31 H 42.5 V 25.5 Z" fill="currentColor" />
      <path d="M 10 33.5 H 21.5 V 39 L 25.5 43 H 10 Z" fill="currentColor" />
      <path d="M 42.5 33.5 H 54 V 43 H 38.5 L 42.5 39 Z" fill="currentColor" />
      <path d="M 10 45.5 H 36 L 45 54.5 H 19 Z" fill="currentColor" />
      <path
        d="M 39.5 45.5 H 53.5 L 52 47 L 57.5 52.5 L 52 58 Z"
        fill="var(--accent-cobalt)"
      />
    </svg>
  );
}
