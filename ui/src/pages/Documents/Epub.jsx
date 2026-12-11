import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LuCaseSensitive, LuChevronLeft, LuChevronRight, LuHighlighter, LuListTree, LuMinus, LuPlus, LuX,
} from "react-icons/lu";
import apiservice from "../../services/api.service";
import constants from "../../common/constants";
import { Popover, SegmentedControl } from "../../components/ui";
import { ownsKeys } from "./FileList";
import { readPrefs, savePrefs } from "./viewPrefs";
import {
  HighlightMenu, HighlightsPanel, download, locate, toMarkdown, useHighlights, useTabletMarks,
} from "./Highlights";
import s from "./Documents.module.scss";

const SIZES = [14, 28]; // px, min and max
const LEADING = { tight: 1.4, normal: 1.6, loose: 1.85 };
const SAVE_MS = 1500; // position writes share the sync DB lock: one per pause, not one per page
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
// ink, selection and link per paper; the paper itself is the stage's own background
const THEMES = {
  paper: { ink: "#1c1b19", sel: "rgba(255, 196, 0, .32)", link: "#2f5fa8" },
  sepia: { ink: "#3d3022", sel: "rgba(196, 140, 40, .30)", link: "#7a4b12" },
  dark: { ink: "#d8d4cb", sel: "rgba(255, 214, 102, .28)", link: "#9ab8e8" },
};
const DEFAULTS = { fontSize: 18, leading: "normal", flow: "paginated", sepia: false, night: false };
const posKey = (id) => `rmshelf.epubpos.${id}`;
const locKey = (file) => `rmshelf.epubloc.${file.id}.${file.lastModified}`;
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage full or blocked: the server copy remains */ } };
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const posUrl = (id) => `${constants.ROOT_URL}/documents/${encodeURIComponent(id)}/position`;

// Keys reach window only while focus is outside the book; inside it, epubjs hands them to us.
export const isFoldersKey = (e) => e.key === "[" && !e.metaKey && !e.ctrlKey && !e.altKey;

export default function EpubReader({ file, parent, onOpen, onFolders, fallback }) {
  const host = useRef(null);
  const [book, setBook] = useState(null);
  const [rendition, setRendition] = useState(null);
  const [state, setState] = useState("loading"); // loading | ready | error
  const [toc, setToc] = useState([]);
  const [loc, setLoc] = useState(null); // { cfi, pct, chapter, atStart, atEnd }
  const [located, setLocated] = useState(false); // locations ready: percentages mean something
  const [prefs, setPrefs] = useState(() => ({ ...DEFAULTS, ...readPrefs() }));
  const [tocOpen, setTocOpen] = useState(false);
  const [hlOpen, setHlOpen] = useState(false);
  const reader = useRef(null);
  const cfiCmp = useRef(null);
  const start = useRef(undefined); // where to open: server, then local, then the cover
  const where = useRef(null); // current cfi, survives a rendition swap
  const pending = useRef(null);
  const timer = useRef(0);
  const css = useRef("");
  const reflow = useRef(null);

  const { fontSize, leading, flow, sepia, night } = prefs;
  const theme = night ? "dark" : sepia ? "sepia" : "paper";
  const set = (patch) => setPrefs((p) => { savePrefs(patch); return { ...p, ...patch }; });

  // ---- position: localStorage at once, the server after a pause, and on the way out
  const flush = useCallback((keepalive) => {
    clearTimeout(timer.current);
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    fetch(posUrl(file.id), { method: "PUT", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) })
      .catch(() => { /* offline: localStorage keeps it */ });
  }, [file.id]);
  const remember = useCallback((cfi, pct) => {
    store(posKey(file.id), JSON.stringify({ cfi, pct }));
    pending.current = { cfi, pct };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(false), SAVE_MS);
  }, [file.id, flush]);
  useEffect(() => {
    const out = () => flush(true);
    window.addEventListener("pagehide", out);
    return () => { window.removeEventListener("pagehide", out); out(); };
  }, [flush]);

  // ---- the book: download, parse, contents, saved position
  useEffect(() => {
    let b, gone = false;
    const saved = fetch(posUrl(file.id)).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((p) => p?.cfi || JSON.parse(load(posKey(file.id)) || "null")?.cfi);
    Promise.all([import("epubjs"), apiservice.download(file.id, "epub").then((x) => x.arrayBuffer()), saved])
      .then(([{ default: ePub }, buf, cfi]) => {
        if (gone) return undefined;
        b = ePub(buf);
        cfiCmp.current = (x, y) => new ePub.CFI().compare(x, y);
        start.current = cfi || undefined;
        return b.ready.then(() => {
          if (gone) return;
          if (!b.spine.length) throw new Error("empty book");
          setToc(flat(b.navigation?.toc || []));
          setBook(b);
        });
      })
      .catch(() => !gone && setState("error"));
    return () => { gone = true; b?.destroy(); };
  }, [file.id]);

  // Percentages need the whole book walked once; the result is cached per file version.
  useEffect(() => {
    if (!book) return undefined;
    let gone = false;
    const cached = load(locKey(file));
    if (cached) {
      try { book.locations.load(cached); setLocated(true); return undefined; } catch { /* stale cache: rebuild */ }
    }
    book.locations.generate(1600).then(() => {
      if (gone) return;
      store(locKey(file), book.locations.save());
      setLocated(true);
    }).catch(() => {});
    return () => { gone = true; };
  }, [book, file]);

  // ---- the rendition: rebuilt when the layout changes, reopened where you were
  useEffect(() => {
    if (!book || !host.current) return undefined;
    const r = book.renderTo(host.current, {
      width: "100%", height: "100%", spread: "none", allowScriptedContent: false,
      // shortcut: scroll mode scrolls one chapter at a time (next/arrows continue into the next). The
      // continuous manager loses its place on jumps; upgrade when epubjs fixes its prepend counter.
      flow: flow === "scrolled" ? "scrolled-doc" : "paginated",
    });
    // Marks are laid out when a chapter is first drawn, before our type is applied: lay them out
    // again once the type (and its webfonts) settle, and after every move.
    r.hooks.content.register((c) => {
      paint(c, css.current);
      requestAnimationFrame(() => relayMarks(r));
      c.document.fonts?.ready.then(() => relayMarks(r));
    });
    r.on("rendered", () => requestAnimationFrame(() => relayMarks(r)));
    setRendition(r);
    r.on("relocated", (l) => {
      where.current = l.start.cfi;
      setLoc({
        cfi: l.start.cfi, pct: l.start.percentage, atStart: l.atStart, atEnd: l.atEnd,
        chapter: chapterOf(book, l.start.index),
      });
    });
    let shown = false, raf = 0;
    r.display(where.current || start.current).catch(() => r.display()).then(
      () => { shown = true; setState("ready"); },
      () => setState("error"),
    );
    // panels and window size change the page box; paginated text must re-flow to it
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => shown && r.resize()); // before the first page there is nothing to re-flow
    });
    ro.observe(host.current);
    reflow.current = () => shown && r.resize();
    return () => { ro.disconnect(); cancelAnimationFrame(raf); reflow.current = null; r.destroy(); setRendition(null); };
  }, [book, flow]);

  // Remember progress once percentages exist; before that the cfi alone is still worth keeping.
  useEffect(() => {
    if (!loc || !book) return;
    const pct = located ? book.locations.percentageFromCfi(loc.cfi) : loc.pct || 0;
    remember(loc.cfi, pct || 0);
  }, [loc, located, book, remember]);

  // ---- type and paper: one constructed sheet per page, repainted in place, then the pages re-flow
  css.current = bookCss(THEMES[theme], fontSize, LEADING[leading] || LEADING.normal);
  useEffect(() => {
    if (!rendition) return;
    rendition.getContents().forEach((c) => paint(c, css.current));
    reflow.current?.();
    requestAnimationFrame(() => relayMarks(rendition));
  }, [rendition, theme, fontSize, leading]);

  // ---- highlights
  const hl = useHighlights({ file, book, rendition, reader, theme });
  const items = useMemo(() => {
    if (!book) return [];
    const v = hl.list.map((h) => ({ ...h, chapter: chapterOf(book, book.spine.get(h.cfi)?.index) }));
    try { v.sort((x, y) => cfiCmp.current(x.cfi, y.cfi)); } catch { /* unparsable cfi: keep saved order */ }
    return v;
  }, [book, hl.list]);
  // Tablet highlights: read once, then found in the text so they can be painted and jumped to.
  const [tablet, setTablet] = useState(null); // null while loading
  useEffect(() => {
    if (!book) return undefined;
    let gone = false;
    fetch(`${constants.ROOT_URL}/documents/${encodeURIComponent(file.id)}/tablet-highlights`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
      .then((raw) => (raw.length ? locate(book, raw) : raw))
      .then((v) => {
        if (gone) return;
        // book order for the ones the text placed; the rest keep tablet page order, last
        const order = (x, y) => (!x.cfi || !y.cfi ? !x.cfi - !y.cfi : cfiCmp.current(x.cfi, y.cfi));
        try { v.sort(order); } catch { /* keep page order */ }
        setTablet(v.map((h) => ({ ...h, tablet: true, chapter: h.cfi ? chapterOf(book, book.spine.get(h.cfi)?.index) : "" })));
      })
      .catch(() => !gone && setTablet([]));
    return () => { gone = true; };
  }, [book, file.id]);
  useTabletMarks(rendition, tablet || []);

  const exportMd = () => {
    const meta = book?.packaging?.metadata || {};
    const title = (meta.title || file.name).trim();
    // tablet passages join the web ones in book order; any the book could not place go last
    const placed = [...items, ...(tablet || []).filter((h) => h.cfi)];
    try { placed.sort((x, y) => cfiCmp.current(x.cfi, y.cfi)); } catch { /* keep as is */ }
    const lost = (tablet || []).filter((h) => !h.cfi).map((h) => ({ ...h, chapter: "Highlighted on the tablet" }));
    download(`${title.replace(/[\\/:*?"<>|]+/g, " ").trim()} highlights.md`, toMarkdown({ title, author: meta.creator, items: [...placed, ...lost] }));
  };

  // ---- keys: the same map whether focus is in the page or in the book
  const go = useCallback((dir) => (dir > 0 ? rendition?.next() : rendition?.prev()), [rendition]);
  useEffect(() => {
    const onKey = (e) => {
      if (ownsKeys(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (k === "ArrowRight" || k === "PageDown" || (k === " " && !e.shiftKey && flow !== "scrolled")) { e.preventDefault(); go(1); }
      else if (k === "ArrowLeft" || k === "PageUp" || (k === " " && e.shiftKey && flow !== "scrolled")) { e.preventDefault(); go(-1); }
      else if (isFoldersKey(e)) onFolders?.();
      else if (k === "Escape") {
        if (hl.menu) { hl.setMenu(null); hl.clearSelection(); }
        else if (tocOpen) setTocOpen(false);
        else if (hlOpen) setHlOpen(false);
        else if (parent) onOpen(parent.id);
      }
    };
    window.addEventListener("keydown", onKey);
    rendition?.on("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); rendition?.off("keydown", onKey); };
  }, [rendition, go, flow, tocOpen, hlOpen, hl, parent, onOpen, onFolders]);

  const jump = (target) => {
    rendition?.display(target).catch(() => {});
    if (matchMedia("(max-width: 1099px)").matches) { setTocOpen(false); setHlOpen(false); }
  };
  const scrub = (pct) => located && jump(book.locations.cfiFromPercentage(pct));

  if (state === "error") return fallback;
  const loading = state === "loading";
  const pct = loc && located ? Math.round(book.locations.percentageFromCfi(loc.cfi) * 100) : null;

  return (
    <>
      <div className={s.toolbar} role="toolbar" aria-label="Reader">
        <button type="button" className={s.iconBtn} aria-pressed={tocOpen} disabled={!toc.length}
          aria-label="Contents" title="Contents" onClick={() => setTocOpen((v) => !v)}>
          <LuListTree size={17} />
        </button>
        <span className={s.toolSep} aria-hidden="true" />
        <Popover align="start" className={s.typePop} trigger={
          <button type="button" className={s.iconBtn} aria-label="Text and layout" title="Text and layout">
            <LuCaseSensitive size={19} />
          </button>
        }>
          <div className={s.typePanel}>
            <div className={s.typeRow}>
              <span className={s.typeLabel}>Size</span>
              <div className={s.stepper}>
                <button type="button" className={s.iconBtn} aria-label="Smaller text" disabled={fontSize <= SIZES[0]}
                  onClick={() => set({ fontSize: fontSize - 1 })}><LuMinus size={15} /></button>
                <span className={s.stepValue} aria-live="polite">{fontSize}</span>
                <button type="button" className={s.iconBtn} aria-label="Larger text" disabled={fontSize >= SIZES[1]}
                  onClick={() => set({ fontSize: fontSize + 1 })}><LuPlus size={15} /></button>
              </div>
            </div>
            <div className={s.typeRow}>
              <span className={s.typeLabel}>Spacing</span>
              <SegmentedControl className={s.typeSeg} aria-label="Line spacing" value={leading} onValueChange={(v) => set({ leading: v })}
                options={[{ value: "tight", label: "Tight" }, { value: "normal", label: "Normal" }, { value: "loose", label: "Loose" }]} />
            </div>
            <div className={s.typeRow}>
              <span className={s.typeLabel}>Paper</span>
              <div className={s.swatches} role="radiogroup" aria-label="Paper">
                {[["paper", "White"], ["sepia", "Sepia"], ["dark", "Dark"]].map(([t, label]) => (
                  <button key={t} type="button" role="radio" aria-checked={theme === t} aria-label={label} title={label}
                    className={`${s.swatch} ${s[`swatch_${t}`]}`}
                    onClick={() => set({ night: t === "dark", sepia: t === "sepia" })}>Aa</button>
                ))}
              </div>
            </div>
            <div className={s.typeRow}>
              <span className={s.typeLabel}>Layout</span>
              <SegmentedControl className={s.typeSeg} aria-label="Layout" value={flow} onValueChange={(v) => set({ flow: v })}
                options={[{ value: "paginated", label: "Pages" }, { value: "scrolled", label: "Scroll" }]} />
            </div>
          </div>
        </Popover>

        <span className={s.toolGrow} />

        <button type="button" className={s.iconBtn} aria-pressed={hlOpen} aria-label="Highlights" title="Highlights"
          disabled={loading} onClick={() => setHlOpen((v) => !v)}>
          <LuHighlighter size={17} />
          {items.length + (tablet?.length || 0) > 0 && <span className={s.hlCount}>{items.length + (tablet?.length || 0)}</span>}
        </button>
        <span className={s.toolSep} aria-hidden="true" />
        <span className={s.where} aria-live="polite">
          {loc?.chapter && <span className={s.whereChapter}>{loc.chapter}</span>}
          {pct !== null && <span className={s.wherePct}>{pct}%</span>}
        </span>
        <div className={s.pager}>
          <button type="button" className={s.iconBtn} aria-label="Previous page" disabled={loading || loc?.atStart} onClick={() => go(-1)}>
            <LuChevronLeft size={18} />
          </button>
          <button type="button" className={s.iconBtn} aria-label="Next page" disabled={loading || loc?.atEnd} onClick={() => go(1)}>
            <LuChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className={s.viewerBody}>
        {tocOpen && (
          <nav className={`${s.sidePanel} ${s.sideLeft}`} aria-label="Contents">
            <div className={s.sideHead}>
              <span>Contents</span>
              <button type="button" className={s.iconBtn} aria-label="Close contents" onClick={() => setTocOpen(false)}><LuX size={16} /></button>
            </div>
            <ol className={s.tocList}>
              {toc.map((t) => (
                <li key={t.id + t.href}>
                  <button type="button" className={s.tocItem} style={{ paddingLeft: 16 + t.depth * 14 }}
                    aria-current={loc?.chapter === t.label ? "location" : undefined} onClick={() => jump(t.href)}>
                    {t.label}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        )}

        <div ref={reader} className={`${s.reader} ${s[`reader_${theme}`]}`}>
          <div className={s.readerPaper} data-flow={flow} data-loading={loading || undefined}
            role={loading ? "status" : undefined} aria-label={loading ? "Loading book" : undefined}>
            <div ref={host} className={s.readerHost} />
          </div>
          {flow !== "scrolled" && !loading && (
            <>
              <button type="button" className={`${s.turn} ${s.turnPrev}`} aria-label="Previous page" tabIndex={-1}
                disabled={loc?.atStart} onClick={() => go(-1)}><LuChevronLeft size={22} /></button>
              <button type="button" className={`${s.turn} ${s.turnNext}`} aria-label="Next page" tabIndex={-1}
                disabled={loc?.atEnd} onClick={() => go(1)}><LuChevronRight size={22} /></button>
            </>
          )}
          <input type="range" className={s.progress} min={0} max={1000} step={1} disabled={!located}
            aria-label="Position in book" aria-valuetext={pct !== null ? `${pct}%` : "Calculating"}
            value={pct !== null ? Math.round(book.locations.percentageFromCfi(loc.cfi) * 1000) : 0}
            style={{ "--p": `${pct ?? 0}%` }}
            onChange={(e) => scrub(Number(e.target.value) / 1000)} />
          <HighlightMenu hl={hl} />
        </div>

        {hlOpen && (
          <HighlightsPanel fileId={file.id} hl={hl} items={items} tablet={tablet} onJump={jump} onClose={() => setHlOpen(false)} onExport={exportMd} />
        )}
      </div>
    </>
  );
}

// Nested navigation as one list with a depth, which is all a sidebar needs.
function flat(items, depth = 0, out = []) {
  for (const t of items) {
    out.push({ id: t.id || "", href: t.href, label: (t.label || "").trim() || "Untitled", depth });
    if (t.subitems?.length) flat(t.subitems, depth + 1, out);
  }
  return out;
}

// The last contents entry that lives in this spine item names where you are.
function chapterOf(book, index) {
  let name = "";
  for (const t of flat(book.navigation?.toc || [])) {
    if (book.spine.get(t.href)?.index === index) name = t.label;
  }
  return name;
}

// The CSP (style-src 'self') drops the <style> tags epubjs themes inject, so the reader's type lives
// in a constructed stylesheet, which CSP does not govern.
function bookCss(t, size, leading) {
  return `html, body { background: transparent !important; }
body { color: ${t.ink} !important; font-family: ${SERIF} !important; font-size: ${size}px !important;
  line-height: ${leading} !important; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
  hanging-punctuation: first; font-kerning: normal; }
body * { color: inherit !important; line-height: inherit !important; font-family: inherit !important; }
a, a * { color: ${t.link} !important; }
p { orphans: 2; widows: 2; }
h1, h2, h3, h4 { line-height: 1.25 !important; text-wrap: balance; }
img, svg, video { max-width: 100%; height: auto; }
::selection { background: ${t.sel}; }`;
}

function paint(contents, css) {
  const d = contents.document;
  if (!d?.defaultView?.CSSStyleSheet) return;
  let sheet = d.rmshelfSheet;
  if (!sheet) {
    sheet = d.rmshelfSheet = new d.defaultView.CSSStyleSheet();
    d.adoptedStyleSheets = [...d.adoptedStyleSheets, sheet];
  }
  sheet.replaceSync(css);
}


// marks-pane only re-measures when the iframe changes size, not when the text inside re-flows.
function relayMarks(r) {
  r.manager?.views?.all().forEach((v) => v.pane?.render());
}
