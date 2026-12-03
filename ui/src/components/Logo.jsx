// rmshelf mark: tablet, an "r" and the shelf it sits on. Keep in sync with public/logo.svg.
export default function Logo({ size = 24, ...props }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" {...props}>
      <rect x="12" y="6" width="40" height="52" rx="8" stroke="currentColor" strokeWidth="4" />
      <path d="M26.2 38.3V21.8M26.2 29.5c0-4.95 3.3-7.7 8.25-7.7h3.3" stroke="currentColor" strokeWidth="3.85" strokeLinecap="round" />
      <rect x="22" y="44" width="20" height="3.5" rx="1.75" fill="currentColor" />
    </svg>
  );
}
