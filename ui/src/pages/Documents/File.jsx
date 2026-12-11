import { useCallback, useEffect, useRef, useState } from "react";
import { Dropdown } from "react-bootstrap";
import { Page, pdfjs } from "react-pdf";
import {
  LuArrowLeft, LuChevronDown, LuChevronLeft, LuChevronRight, LuDownload, LuMaximize,
  LuMinus, LuMoon, LuPanelLeftClose, LuPanelLeftOpen, LuPlus, LuRotateCw, LuSun,
  LuFolderClosed, LuFolderOpen,
} from "react-icons/lu";
import { FileX } from "lucide-react";
import apiservice from "../../services/api.service";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import constants from "../../common/constants";
import FileTypeIcon from "../../components/FileTypeIcon";
import { downloadDoc, ownsKeys } from "./FileList";
import { Button, EmptyState } from "../../components/ui";
import { readPrefs, savePrefs } from "./viewPrefs";
import s from "./Documents.module.scss";

// The worker must match the bundled pdf.js version, so Vite ships it from node_modules.
pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

const PAD = 24; // stage padding, matches .pdf
const MAX_W = 880; // readable line length on wide screens
const DPR = Math.min(window.devicePixelRatio || 1, 2); // sharper than 2x costs canvas memory and paint time
const QUICK = 3; // notebook pages the server renders first, while it builds the whole PDF
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]; // 100% is fit to width
const THUMB = 84; // rail thumbnail width

// Parsed documents by file version (last 4), so going back to a file skips the download and the parse.
const docs = new Map();
function loadPdf(url) {
  let p = docs.get(url);
  if (p) docs.delete(url);
  else (p = pdfjs.getDocument(url).promise).catch(() => docs.delete(url));
  docs.set(url, p);
  if (docs.size > 4) {
    const [k, old] = docs.entries().next().value;
    docs.delete(k);
    old.then((d) => d.destroy(), () => {});
  }
  return p;
}

// Zoom, rotation, night paper and the rail stay as they were for the next document.
const DEFAULTS = { zoom: 1, rotate: 0, night: false, rail: true };
const readView = () => ({ ...DEFAULTS, ...readPrefs() });
const noMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// "[" folds the Folders column away (Cmd+B and Cmd+K belong to the app shell).
export const isFoldersKey = (e) => e.key === "[" && !e.metaKey && !e.ctrlKey && !e.altKey;

export default function FileView({ file, parent, onOpen, folders, onFolders }) {
  const epub = file.type === "epub";
  const [ratios, setRatios] = useState([]); // height / width per page, unrotated
  const [page, setPage] = useState(1);
  const [near, setNear] = useState([1, 2]); // first and last page kept rendered
  const [fit, setFit] = useState(0); // width the stage gives a page at 100%
  const [pdf, setPdf] = useState({}); // { quick, full, failed }
  const [view, setView] = useState(readView);
  const stage = useRef(null);
  const rail = useRef(null);
  const slots = useRef([]);
  const thumbs = useRef([]);
  const pages = ratios.length;

  const { zoom, rotate, night, rail: railOpen } = view;
  const set = (k, v) => setView((o) => ({ ...o, [k]: v }));
  useEffect(() => savePrefs({ zoom, rotate, night, rail: railOpen }), [zoom, rotate, night, railOpen]);

  const swap = rotate % 180 !== 0; // a quarter turn swaps the page's shape
  const shape = useCallback((r) => (swap ? 1 / r : r), [swap]);
  const width = Math.round(fit * zoom);
  const dpr = zoom > 1.5 ? 1 : DPR; // a 200% canvas at 2x is far more memory than the eye needs

  useEffect(() => {
    if (epub) return undefined; // an EPUB has no stage to measure
    const ro = new ResizeObserver(([e]) => setFit(Math.min(Math.floor(e.contentRect.width) - 2 * PAD, MAX_W)));
    ro.observe(stage.current);
    return () => ro.disconnect();
  }, [epub]);

  useEffect(() => {
    setRatios([]);
    setPage(1);
    setNear([1, 2]);
    if (stage.current) {
      stage.current.scrollTop = 0;
      stage.current.scrollLeft = 0;
    }
  }, [file.id]);

  useEffect(() => {
    if (epub) return undefined;
    let gone = false, quick;
    setPdf({});
    const url = `${constants.ROOT_URL}/documents/${file.id}?v=${encodeURIComponent(file.lastModified)}`;
    if (file.type === "notebook" && !docs.has(url)) {
      quick = pdfjs.getDocument(`${url}&pages=${QUICK}`).promise;
      quick.then((d) => !gone && setPdf((p) => (p.full ? p : { ...p, quick: d })), () => {});
    }
    loadPdf(url).then((d) => !gone && setPdf((p) => ({ ...p, full: d })), () => !gone && setPdf({ failed: true }));
    return () => {
      gone = true;
      quick?.then((d) => d.destroy(), () => {});
    };
  }, [file.id, file.lastModified, file.type, epub]);

  // Page 1's shape lays out every page at once; the real shapes follow.
  const doc = pdf.full || pdf.quick;
  useEffect(() => {
    if (!doc) return undefined;
    let gone = false;
    const ratio = (p) => { const v = p.getViewport({ scale: 1 }); return v.height / v.width; };
    doc.getPage(1).then((p1) => {
      if (gone) return;
      const r1 = ratio(p1);
      setRatios((old) => Array.from({ length: doc.numPages }, (_, i) => (i ? old[i] ?? r1 : r1)));
      return Promise.all(Array.from({ length: doc.numPages - 1 }, (_, i) => doc.getPage(i + 2)))
        .then((ps) => !gone && setRatios([r1, ...ps.map(ratio)]));
    }).catch(() => !gone && setPdf({ failed: true }));
    return () => { gone = true; };
  }, [doc]);

  // One pass per frame: the page under the top third is current; pages within a screen stay rendered.
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined; // EPUB: no stage
    let raf = 0;
    const measure = () => {
      const top = el.getBoundingClientRect().top, h = el.clientHeight;
      let current = 1, first = 0, last = 0;
      slots.current.slice(0, pages).forEach((slot, i) => {
        if (!slot) return;
        const r = slot.getBoundingClientRect(), y = r.top - top;
        if (y <= h / 3) current = i + 1;
        if (r.bottom - top >= -h && y <= 2 * h) { first ||= i + 1; last = i + 1; }
      });
      setPage(current);
      if (first) setNear((n) => (n[0] === first && n[1] === last ? n : [first, last]));
    };
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); };
    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, [pages, width]);

  const goTo = useCallback((n) => {
    const slot = slots.current[Math.min(Math.max(n, 1), pages) - 1];
    slot?.scrollIntoView({ block: "start", behavior: noMotion() ? "auto" : "smooth" });
  }, [pages]);

  // The rail follows the page you are reading, without yanking the whole window around.
  useEffect(() => {
    if (!railOpen) return;
    thumbs.current[page - 1]?.scrollIntoView({ block: "nearest" });
  }, [page, railOpen]);

  useEffect(() => {
    if (epub) return undefined; // the EPUB reader binds its own keys
    const onKey = (e) => {
      if (ownsKeys(e)) return;
      if (e.key === "ArrowLeft") goTo(page - 1);
      if (e.key === "ArrowRight") goTo(page + 1);
      if (e.key === "Escape" && parent) onOpen(parent.id);
      if (isFoldersKey(e)) onFolders?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, goTo, parent, onOpen, onFolders, epub]);

  const step = (dir) => {
    const i = ZOOMS.indexOf(zoom);
    const next = ZOOMS[Math.min(Math.max((i < 0 ? 2 : i) + dir, 0), ZOOMS.length - 1)];
    set("zoom", next);
  };

  // Notebooks and PDFs share one viewer; an EPUB reflows and has no pages to thumb through.
  if (epub) return <EpubDocument file={file} parent={parent} onOpen={onOpen} folders={folders} onFolders={onFolders} />;

  const src = (n) => (pdf.quick && n <= pdf.quick.numPages ? pdf.quick : pdf.full);
  const body = (
    <div className={s.viewerBody}>
      {railOpen && (
        <aside className={`${s.rail} ${night ? s.railNight : ""}`} aria-label="Pages">
          <div className={s.railScroll} ref={rail}>
            {ratios.map((r, i) => (
              <Thumb key={i} n={i + 1} thumbRef={(el) => (thumbs.current[i] = el)} root={rail}
                src={src(i + 1)} height={Math.round(THUMB * shape(r))} rotate={rotate}
                current={page === i + 1} onGo={goTo} />
            ))}
          </div>
        </aside>
      )}

      <div className={`${s.stage} ${night ? s.stageNight : ""}`} ref={stage}>
        <div className={`${s.pdf} ${night ? s.nightPaper : ""}`}>
          {pdf.failed ? <NoPreview file={file} /> : (pages === 0 || width <= 0) && <PageSkeleton />}
          {!pdf.failed && width > 0 && ratios.map((r, i) => {
            const n = i + 1;
            // the quick pages stay on screen after the full PDF arrives, so nothing repaints
            const sheet = src(n);
            return (
              <div
                key={n}
                ref={(el) => (slots.current[i] = el)}
                className={s.pageSlot}
                style={{ width, height: Math.round(width * shape(r)), scrollMarginTop: PAD }}
                aria-label={`Page ${n}`}
              >
                {sheet && n >= near[0] && n <= near[1] && (
                  <Page pdf={sheet} pageNumber={n} width={width} rotate={rotate} devicePixelRatio={dpr}
                    loading={null} renderAnnotationLayer={false} renderTextLayer={false} />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <section className={s.viewer} aria-label={file.name}>
      <Head file={file} parent={parent} onOpen={onOpen} folders={folders} onFolders={onFolders} />
      <div className={s.toolbar} role="toolbar" aria-label="Viewer">
        <button type="button" className={`${s.iconBtn} ${s.railToggle}`} aria-pressed={railOpen}
          aria-label={railOpen ? "Hide page thumbnails" : "Show page thumbnails"}
          title={railOpen ? "Hide page thumbnails" : "Show page thumbnails"}
          onClick={() => set("rail", !railOpen)}>
          {railOpen ? <LuPanelLeftClose size={17} /> : <LuPanelLeftOpen size={17} />}
        </button>

        <span className={s.toolSep} aria-hidden="true" />

        <button type="button" className={s.iconBtn} aria-label="Zoom out" title="Zoom out"
          disabled={zoom <= ZOOMS[0]} onClick={() => step(-1)}>
          <LuMinus size={16} />
        </button>
        <span className={s.zoomText} aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" className={s.iconBtn} aria-label="Zoom in" title="Zoom in"
          disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => step(1)}>
          <LuPlus size={16} />
        </button>
        <button type="button" className={s.iconBtn} aria-label="Fit width" title="Fit width"
          disabled={zoom === 1} onClick={() => set("zoom", 1)}>
          <LuMaximize size={15} />
        </button>

        <span className={s.toolSep} aria-hidden="true" />

        <button type="button" className={s.iconBtn} aria-label="Turn 90 degrees" title="Turn 90 degrees"
          onClick={() => set("rotate", (rotate + 90) % 360)}>
          <LuRotateCw size={16} />
        </button>
        <button type="button" className={s.iconBtn} aria-pressed={night}
          aria-label={night ? "Light paper" : "Dark paper"} title={night ? "Light paper" : "Dark paper"}
          onClick={() => set("night", !night)}>
          {night ? <LuSun size={16} /> : <LuMoon size={16} />}
        </button>

        <span className={s.toolGrow} />

        {pages > 1 && pdf.full && (
          <div className={s.pager}>
            <button type="button" className={s.iconBtn} aria-label="Previous page" disabled={page <= 1} onClick={() => goTo(page - 1)}>
              <LuChevronLeft size={18} />
            </button>
            <PageBox page={page} pages={pages} onGo={goTo} />
            <button type="button" className={s.iconBtn} aria-label="Next page" disabled={page >= pages} onClick={() => goTo(page + 1)}>
              <LuChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      {body}
    </section>
  );
}

// Back, identity, download: the parts that do not change while you read.
function Head({ file, parent, onOpen, epub, folders, onFolders, children }) {
  const label = folders ? "Hide folders" : "Show folders";
  return (
    <header className={s.viewerHead}>
      {onFolders && (
        <button type="button" className={`${s.iconBtn} ${s.foldersToggle}`} aria-pressed={!folders}
          aria-label={label} title={`${label} ([)`} onClick={onFolders}>
          {folders ? <LuFolderOpen size={18} /> : <LuFolderClosed size={18} />}
        </button>
      )}
      {parent && (
        <button type="button" className={s.iconBtn} aria-label={`Back to ${parent.name}`} title={`Back to ${parent.name}`} onClick={() => onOpen(parent.id)}>
          <LuArrowLeft size={20} />
        </button>
      )}
      <FileTypeIcon type={file.type} size={24} />
      <h1 className={s.viewerTitle} title={file.name}>{file.name}</h1>
      {children}
      <Dropdown align="end">
        <Dropdown.Toggle as="button" type="button" bsPrefix={s.barBtn}>
          <LuDownload size={16} /> Download <LuChevronDown size={14} />
        </Dropdown.Toggle>
        <Dropdown.Menu>
          {epub
            ? <Dropdown.Item onClick={() => downloadDoc(file, "epub")}>Download EPUB</Dropdown.Item>
            : <Dropdown.Item onClick={() => downloadDoc(file, "pdf")}>Download PDF</Dropdown.Item>}
          <Dropdown.Item onClick={() => downloadDoc(file, "rmdoc")}>Download .rmdoc</Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown>
    </header>
  );
}

// "3 of 12" with the page number editable, so a long notebook is a jump and not a scroll.
function PageBox({ page, pages, onGo }) {
  const [draft, setDraft] = useState(String(page));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(String(page));
  }, [page]);

  const commit = () => {
    const n = parseInt(draft, 10);
    if (Number.isFinite(n) && n >= 1 && n <= pages) onGo(n);
    setDraft(String(Number.isFinite(n) ? Math.min(Math.max(n, 1), pages) : page));
  };

  return (
    <span className={s.pageBox}>
      <input
        className={s.pageInput}
        value={draft}
        inputMode="numeric"
        aria-label={`Page, of ${pages}`}
        onFocus={(e) => { focused.current = true; e.target.select(); }}
        onBlur={() => { focused.current = false; commit(); }}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter") { commit(); e.target.blur(); }
          if (e.key === "Escape") { setDraft(String(page)); e.target.blur(); }
        }}
      />
      <span className={s.pageOf}>of {pages}</span>
    </span>
  );
}

// A rail thumbnail paints the first time it comes near the rail's viewport, never before.
function Thumb({ n, src, height, rotate, current, onGo, root, thumbRef }) {
  const box = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || seen) return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setSeen(true); io.disconnect(); }
    }, { root: root.current, rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root, seen]);

  return (
    <button
      type="button"
      ref={(el) => { box.current = el; if (typeof thumbRef === "function") thumbRef(el); }}
      className={`${s.thumb} ${current ? s.thumbOn : ""}`}
      style={{ height }}
      onClick={() => onGo(n)}
      aria-label={`Page ${n}`}
      aria-current={current ? "page" : undefined}
    >
      {seen && src && (
        <Page pdf={src} pageNumber={n} width={THUMB} rotate={rotate} devicePixelRatio={1}
          loading={null} renderAnnotationLayer={false} renderTextLayer={false} />
      )}
    </button>
  );
}

function PageSkeleton() {
  return <div className={s.pageSkeleton} role="status" aria-label="Loading preview" />;
}

function NoPreview({ file }) {
  const type = file.type === "epub" ? "epub" : file.type === "pdf" ? "pdf" : "rmdoc";
  return (
    <EmptyState
      className={s.noPreview}
      icon={FileX}
      title="No preview for this file"
      action={<Button variant="secondary" onClick={() => downloadDoc(file, type)}><LuDownload size={14} /> Download</Button>}
    >
      Download it to open it on your computer.
    </EmptyState>
  );
}

function EpubDocument({ file, parent, onOpen, folders, onFolders }) {
  useEffect(() => {
    const onKey = (e) => !ownsKeys(e) && isFoldersKey(e) && onFolders?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onFolders]);
  return (
    <section className={s.viewer} aria-label={file.name}>
      <Head file={file} parent={parent} onOpen={onOpen} epub folders={folders} onFolders={onFolders} />
      <div className={s.stage}>
        <EpubView key={file.id} file={file} />
      </div>
    </section>
  );
}

// EPUBs reflow, so they read as one scrolling column of text on paper.
function EpubView({ file }) {
  const host = useRef(null);
  const [state, setState] = useState("loading");

  useEffect(() => {
    let book, gone = false;
    Promise.all([import("epubjs"), apiservice.download(file.id, "epub").then((b) => b.arrayBuffer())])
      .then(([{ default: ePub }, buf]) => {
        if (gone) return;
        book = ePub(buf);
        const r = book.renderTo(host.current, { flow: "scrolled", manager: "continuous", width: "100%", height: "100%", allowScriptedContent: false, offset: 2000 }); // a deep read-ahead: a scroll that hits the bottom first never loads the next chapter
        r.themes.default({ body: { color: "#050505 !important", background: "#fff !important", "font-size": "17px !important", "line-height": "1.6 !important" } });
        return r.display();
      })
      .then(() => !gone && setState("ready"))
      .catch(() => !gone && setState("error"));
    return () => { gone = true; book?.destroy(); };
  }, [file.id]);

  if (state === "error") return <NoPreview file={file} />;
  const loading = state === "loading";
  return (
    <div className={s.epubWrap}>
      <div ref={host} className={s.epub} data-loading={loading || undefined} role={loading ? "status" : undefined} aria-label={loading ? "Loading preview" : undefined} />
    </div>
  );
}
