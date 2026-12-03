// Dropbox-style folder glyph. Colors come from tokens (--folder, --folder-dark) so dark mode follows.
export default function FolderIcon({ size = 40, shared = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" focusable="false" style={{ flex: 'none', display: 'block' }}>
      <path d="M4 10a2 2 0 0 1 2-2h9.17a2 2 0 0 1 1.42.59l2.24 2.24a2 2 0 0 0 1.41.58H34a2 2 0 0 1 2 2V31H4V10Z"
        fill="color-mix(in srgb, var(--folder) 82%, var(--folder-dark))" />
      <rect x="4" y="14" width="32" height="19" rx="2" fill="var(--folder)" />
      {shared && (
        <g fill="color-mix(in srgb, var(--folder-dark) 72%, var(--ink))">
          <circle cx="18" cy="21.5" r="2.1" />
          <path d="M13.8 28.6a4.2 4.2 0 0 1 8.4 0Z" />
          <circle cx="23.6" cy="22" r="1.8" />
          <path d="M23.4 25a3.8 3.8 0 0 1 4.1 3.6h-3.8a5.4 5.4 0 0 0-1.6-3.3Z" />
        </g>
      )}
    </svg>
  );
}
