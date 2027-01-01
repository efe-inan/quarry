interface IconProps {
  className?: string;
}

export function WasmEngineIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 4L18.5 4A1.5 1.5 0 0 1 20 5.5L20 18.5A1.5 1.5 0 0 1 18.5 20L5.5 20A1.5 1.5 0 0 1 4 18.5L4 5.5A1.5 1.5 0 0 1 5.5 4Z" />
      <path d="M8 9.5h8" />
      <path d="M8 14.5h8" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
    </svg>
  );
}

export function CrdtSyncIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
    >
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="12" cy="17.5" r="2.5" />
      <path d="M7.768 7.768L12 12L16.232 7.768M12 12V15" />
    </svg>
  );
}

export function ExplainTreeIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 3L15 3A1 1 0 0 1 16 4L16 6A1 1 0 0 1 15 7L9 7A1 1 0 0 1 8 6L8 4A1 1 0 0 1 9 3Z" />
      <path d="M6.5 16L9 16A1 1 0 0 1 10 17L10 20A1 1 0 0 1 9 21L4 21A1 1 0 0 1 3 20L3 17A1 1 0 0 1 4 16Z" />
      <path d="M17.5 16L20 16A1 1 0 0 1 21 17L21 20A1 1 0 0 1 20 21L15 21A1 1 0 0 1 14 20L14 17A1 1 0 0 1 15 16Z" />
      <path d="M12 7V11" />
      <path d="M6.5 16L6.5 12A1 1 0 0 1 7.5 11L16.5 11A1 1 0 0 1 17.5 12L17.5 16" />
    </svg>
  );
}

export function RlsShieldIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 4L18.5 4A1.5 1.5 0 0 1 20 5.5L20 12.379A1.5 1.5 0 0 1 19.561 13.439L13.28 19.72A1.811 1.811 0 0 1 10.72 19.72L4.439 13.439A1.5 1.5 0 0 1 4 12.379L4 5.5A1.5 1.5 0 0 1 5.5 4Z" />
      <path d="M9 8.5h6" />
      <path d="M9 12.5h4" />
    </svg>
  );
}
