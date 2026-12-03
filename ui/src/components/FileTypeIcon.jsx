// Page glyphs for documents. Same 40-unit grid, 2-unit corner radius family as FolderIcon.

// 1 device px outline at every size, so small pages never dissolve into white.
const EDGE = "color-mix(in srgb, var(--ink) 26%, transparent)";

function Page({ children }) {
  return (
    <>
      <path d="M11 4h12.5L31 11.5V34a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" fill="var(--surface)" stroke={EDGE} vectorEffect="non-scaling-stroke" />
      <path d="M23.5 4v5.5a2 2 0 0 0 2 2H31" fill="var(--panel)" stroke={EDGE} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      {children}
    </>
  );
}

const glyphs = {
  pdf: (
    <Page>
      <rect x="5" y="21" width="21" height="10" rx="2" fill="var(--maroon)" />
      <text x="15.5" y="28.6" textAnchor="middle" fontFamily="var(--font)" fontSize="7.2" fontWeight="700" letterSpacing=".3" fill="#fff">PDF</text>
    </Page>
  ),
  epub: (
    <>
      <path d="M11 4h18a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" fill="#2f7d6d" />
      <rect x="9" y="4" width="4" height="32" rx="1" fill="#1f5c50" />
      <path d="M22 4h5v10l-2.5-2-2.5 2V4Z" fill="var(--lime)" />
      <rect x="16" y="20" width="11" height="1.6" rx=".8" fill="#fff" opacity=".7" />
      <rect x="16" y="24" width="7" height="1.6" rx=".8" fill="#fff" opacity=".7" />
    </>
  ),
  notebook: (
    <Page>
      <g stroke="#8794ab" strokeWidth="1.4" strokeLinecap="round">
        <path d="M13 17h14M13 21.5h14M13 26h14M13 30.5h9" opacity=".5" />
      </g>
      <path d="M13.5 22.5c2-3 3.5-3.6 4.4-2.2.9 1.4-.6 4 .9 4.4 1.6.4 3-3.6 4.7-3.2 1.2.3.6 2.6 2 2.6" stroke="color-mix(in srgb, #5b7099 72%, var(--ink))" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </Page>
  ),
  unknown: (
    <Page>
      <g stroke="var(--ink-3)" strokeWidth="1.8" strokeLinecap="round" opacity=".7">
        <path d="M14 19h12M14 23.5h12M14 28h7" />
      </g>
    </Page>
  ),
};

export default function FileTypeIcon({ type, size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" focusable="false" style={{ flex: 'none', display: 'block' }}>
      {glyphs[type] || glyphs.unknown}
    </svg>
  );
}
