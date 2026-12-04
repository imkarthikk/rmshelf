import { useCallback, useEffect, useRef, useState } from "react";
import { Dropdown } from "react-bootstrap";
import { Page, pdfjs } from "react-pdf";
import { LuArrowLeft, LuChevronDown, LuChevronLeft, LuChevronRight, LuDownload } from "react-icons/lu";
import { FileX } from "lucide-react";
import apiservice from "../../services/api.service";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import constants from "../../common/constants";
import FileTypeIcon from "../../components/FileTypeIcon";
import { downloadDoc, ownsKeys } from "./FileList";
import { Button, EmptyState } from "../../components/ui";
import s from "./Documents.module.scss";

// The worker must match the bundled pdf.js version, so Vite ships it from node_modules.
pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

const PAD = 24; // stage padding, matches .pdf
const MAX_W = 880; // readable line length on wide screens
const DPR = Math.min(window.devicePixelRatio || 1, 2); // sharper than 2x costs canvas memory and paint time
const QUICK = 3; // notebook pages the server renders first, while it builds the whole PDF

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

export default function FileView({ file, parent, onOpen }) {
  const epub = file.type === "epub";
  const [ratios, setRatios] = useState([]); // height / width per page
  const [page, setPage] = useState(1);
  const [near, setNear] = useState([1, 2]); // first and last page kept rendered
  const [width, setWidth] = useState(0);
  const [pdf, setPdf] = useState({}); // { quick, full, failed }
  const stage = useRef(null);
  const slots = useRef([]);
  const pages = ratios.length;

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(Math.min(Math.floor(e.contentRect.width) - 2 * PAD, MAX_W)));
    ro.observe(stage.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setRatios([]);
    setPage(1);
    setNear([1, 2]);
    stage.current.scrollTop = 0;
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
    slot?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [pages]);

  useEffect(() => {
    const onKey = (e) => {
      if (ownsKeys(e)) return;
      if (e.key === "ArrowLeft") goTo(page - 1);
      if (e.key === "ArrowRight") goTo(page + 1);
      if (e.key === "Escape" && parent) onOpen(parent.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, goTo, parent, onOpen]);

  return (
    <section className={s.viewer} aria-label={file.name}>
      <header className={s.viewerHead}>
        {parent && (
          <button type="button" className={s.iconBtn} aria-label={`Back to ${parent.name}`} title={`Back to ${parent.name}`} onClick={() => onOpen(parent.id)}>
            <LuArrowLeft size={20} />
          </button>
        )}
        <FileTypeIcon type={file.type} size={24} />
        <h1 className={s.viewerTitle} title={file.name}>{file.name}</h1>

        {pages > 1 && pdf.full && (
          <div className={s.pager}>
            <button type="button" className={s.iconBtn} aria-label="Previous page" disabled={page <= 1} onClick={() => goTo(page - 1)}>
              <LuChevronLeft size={18} />
            </button>
            <span className={s.pagerText} aria-live="polite">{page} / {pages}</span>
            <button type="button" className={s.iconBtn} aria-label="Next page" disabled={page >= pages} onClick={() => goTo(page + 1)}>
              <LuChevronRight size={18} />
            </button>
          </div>
        )}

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

      <div className={s.stage} ref={stage}>
        {epub ? <EpubView key={file.id} file={file} /> : (
          <div className={s.pdf}>
            {pdf.failed ? <NoPreview file={file} /> : (pages === 0 || width <= 0) && <PageSkeleton />}
            {!pdf.failed && width > 0 && ratios.map((ratio, i) => {
              const n = i + 1;
              // the quick pages stay on screen after the full PDF arrives, so nothing repaints
              const src = pdf.quick && n <= pdf.quick.numPages ? pdf.quick : pdf.full;
              return (
                <div
                  key={n}
                  ref={(el) => (slots.current[i] = el)}
                  className={s.pageSlot}
                  style={{ width, height: Math.round(width * ratio), scrollMarginTop: PAD }}
                  aria-label={`Page ${n}`}
                >
                  {src && n >= near[0] && n <= near[1] && (
                    <Page pdf={src} pageNumber={n} width={width} devicePixelRatio={DPR} loading={null} renderAnnotationLayer={false} renderTextLayer={false} />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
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
