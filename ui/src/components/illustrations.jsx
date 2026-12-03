// Empty-state illustrations: flat, two-tone blue with an ink outline. 96px, token-driven.
const svg = { width: 96, height: 96, viewBox: "0 0 96 96", fill: "none", "aria-hidden": true, focusable: false };
const line = { stroke: "var(--ink)", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };

export function EmptyFolderIllustration() {
  return (
    <svg {...svg}>
      <path d="M14 30a4 4 0 0 1 4-4h20l6 6h34a4 4 0 0 1 4 4v38H14V30Z" fill="color-mix(in srgb, var(--folder) 82%, var(--folder-dark))" {...line} />
      <path d="M10 44a4 4 0 0 1 4-4h68a4 4 0 0 1 4 4l-4 30a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4l-4-30Z" fill="var(--folder)" {...line} />
    </svg>
  );
}

export function UploadIllustration() {
  return (
    <svg {...svg}>
      <path d="M24 14h32l16 16v48a4 4 0 0 1-4 4H24a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4Z" fill="var(--surface)" {...line} />
      <path d="M56 14v12a4 4 0 0 0 4 4h12" fill="var(--folder)" {...line} />
      <circle cx="46" cy="56" r="14" fill="var(--folder)" {...line} />
      <path d="M46 63V49m-6 6 6-6 6 6" {...line} />
    </svg>
  );
}

export function NothingFoundIllustration() {
  return (
    <svg {...svg}>
      <path d="M18 20h30l12 12v42a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V24a4 4 0 0 1 4-4Z" fill="var(--surface)" {...line} />
      <path d="M48 20v8a4 4 0 0 0 4 4h8" {...line} />
      <path d="M22 44h20M22 52h14" {...line} opacity=".35" />
      <circle cx="56" cy="58" r="14" fill="var(--folder)" {...line} />
      <path d="M66 68l12 12" {...line} strokeWidth="4" />
    </svg>
  );
}

export function TabletIllustration() {
  return (
    <svg {...svg}>
      <rect x="22" y="10" width="52" height="76" rx="6" fill="var(--surface)" {...line} />
      <path d="M32 30h32M32 40h24M32 50h28" {...line} opacity=".35" />
      <path d="M58 76l14-24 6 4-14 24-7 3 1-7Z" fill="var(--folder)" {...line} />
    </svg>
  );
}

// ---------- Faux product UI (skcriptshowcase style) ----------
// Quiet grays, real words only where the story is, filler bars elsewhere. Token colors, so light and dark follow.
const T = { fontFamily: "var(--font-sans)", fill: "var(--foreground)" };
const bar = (x, y, w, o = 1, h = 6) => <rect x={x} y={y} width={w} height={h} rx={h / 2} fill="var(--muted-foreground)" opacity={o * 0.35} />;
const Check = ({ x, y, r = 9 }) => (
  <g transform={`translate(${x} ${y})`}>
    <circle r={r} fill="var(--primary)" />
    <path d={`M${-r * .4} 0l${r * .28} ${r * .3} ${r * .5}-${r * .6}`} stroke="var(--primary-foreground)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </g>
);
// reMarkable-like slab: thin bezel, paper screen. Taller than its frame so it bleeds off the bottom.
const Tablet = ({ x, y, w, h, children }) => (
  <g transform={`translate(${x} ${y})`}>
    <rect x=".5" y=".5" width={w} height={h} rx="22" fill="var(--background)" stroke="var(--border)" />
    <rect x="14" y="14" width={w - 27} height={h - 14} rx="8" fill="var(--muted)" />
    <g transform="translate(14 14)">{children}</g>
  </g>
);
const Doc = ({ x, y, label, focus }) => (
  <g transform={`translate(${x} ${y})`}>
    <rect x=".5" y=".5" width="72" height="96" rx="4" fill="var(--background)" stroke={focus ? "var(--primary)" : "var(--border)"} strokeWidth={focus ? 1.5 : 1} />
    {focus
      ? <path d="M12 28c8-8 14 6 22-2s12-8 20 0M12 46c10-4 18 4 28-2M12 60h30" stroke="var(--primary)" strokeWidth="1.6" strokeLinecap="round" />
      : <>{bar(12, 22, 44, .7, 4)}{bar(12, 32, 36, .7, 4)}{bar(12, 42, 40, .7, 4)}</>}
    {label ? <text x="0" y="114" fontSize="11" fontWeight="500" {...T}>{label}</text> : bar(0, 108, 40, .8, 5)}
  </g>
);

// Login hero: the library on the tablet, one notebook just synced.
export function LibraryHeroArt({ className }) {
  const rows = [76, 214, 352, 490];
  return (
    <svg className={className} viewBox="0 0 520 560" fill="none" aria-hidden="true" focusable="false">
      <Tablet x={70} y={40} w={340} h={560}>
        <text x="22" y="40" fontSize="16" fontWeight="500" {...T}>My files</text>
        {bar(222, 31, 52, 1, 8)}{bar(282, 31, 8, 1, 8)}
        <rect x="22" y="56" width="268" height="1" fill="var(--border)" />
        {rows.map((y, r) => [22, 120, 218].map((x, c) => <Doc key={`${r}${c}`} x={x} y={y} label={!r && !c ? "Ideas" : undefined} focus={!r && !c} />))}
      </Tablet>
      {/* satellite: the sync receipt, straddling the tablet's right edge */}
      <g transform="translate(330 128)" style={{ filter: "drop-shadow(0 8px 20px rgb(0 0 0 / .12))" }}>
        <rect x=".5" y=".5" width="172" height="52" rx="14" fill="var(--background)" stroke="var(--border)" />
        <Check x={26} y={26} />
        <text x="44" y="23" fontSize="12" fontWeight="500" {...T}>Ideas synced</text>
        <text x="44" y="39" fontSize="11" {...T} fill="var(--muted-foreground)">rM Shelf · just now</text>
      </g>
      {/* the Marker */}
      <g transform="translate(36 170) rotate(-8)">
        <rect width="9" height="210" rx="4.5" fill="var(--foreground)" />
        <path d="M1 210h7l-3.5 14z" fill="var(--foreground)" />
      </g>
    </svg>
  );
}

// Pair page: the tablet's own "enter code" screen, filled with the live code.
export function PairTabletArt({ code = "", className }) {
  const chars = code.padEnd(8, " ").slice(0, 8).split("");
  return (
    <svg className={className} viewBox="0 0 360 330" fill="none" aria-hidden="true" focusable="false">
      <Tablet x={24} y={24} w={312} h={340}>
        {bar(20, 22, 40, 1, 6)}{bar(244, 22, 20, 1, 6)}
        <text x="142" y="92" textAnchor="middle" fontSize="17" fontWeight="500" {...T}>Connect to cloud</text>
        <text x="142" y="114" textAnchor="middle" fontSize="11" {...T} fill="var(--muted-foreground)">Enter the one-time code</text>
        {chars.map((c, i) => (
          <g key={i} transform={`translate(${22 + i * 31} 136)`}>
            <rect x=".5" y=".5" width="26" height="34" rx="5" fill="var(--background)" stroke={c.trim() ? "var(--muted-foreground)" : "var(--border)"} />
            <text x="13" y="23" textAnchor="middle" fontSize="15" fontWeight="500" fontFamily="var(--font-mono)" fill="var(--foreground)">{c}</text>
          </g>
        ))}
        <rect x="92" y="196" width="100" height="32" rx="16" fill="var(--foreground)" />
        <text x="142" y="216" textAnchor="middle" fontSize="12" fontWeight="500" fontFamily="var(--font-sans)" fill="var(--background)">Connect</text>
        {bar(62, 262, 160, .6)}{bar(92, 278, 100, .6)}
      </Tablet>
    </svg>
  );
}

// Empty list: a card of ghost rows ending in a dashed "add" slot that holds `icon`.
export function EmptyListArt({ icon }) {
  return (
    <svg width="220" height="132" viewBox="0 0 220 132" fill="none" aria-hidden="true" focusable="false">
      <rect x=".5" y=".5" width="219" height="131" rx="14" fill="var(--background)" stroke="var(--border)" />
      {[0, 1].map((i) => (
        <g key={i} transform={`translate(16 ${16 + i * 36})`} opacity={1 - i * .35}>
          <rect width="24" height="24" rx="7" fill="var(--muted)" />
          {bar(36, 5, 96 - i * 24, 1, 5)}{bar(36, 15, 56, .6, 4)}
        </g>
      ))}
      <g transform="translate(16 88)">
        <rect x=".5" y=".5" width="187" height="27" rx="8" fill="color-mix(in oklab, var(--primary) 8%, transparent)" stroke="var(--primary)" strokeDasharray="3 3" />
        <foreignObject x="6" y="5" width="18" height="18" style={{ color: "var(--primary)" }}>{icon}</foreignObject>
        {bar(32, 11, 64, 1, 5)}
      </g>
    </svg>
  );
}
