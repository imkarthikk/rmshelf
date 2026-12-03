import { useCallback, useEffect, useRef, useState } from "react";
import { Dropdown } from "react-bootstrap";
import { toast } from "react-toastify";
import { Document, Page, pdfjs } from "react-pdf";
import { LuArrowLeft, LuChevronDown, LuChevronLeft, LuChevronRight, LuDownload } from "react-icons/lu";
import { FileX } from "lucide-react";
import apiservice from "../../services/api.service";
import constants from "../../common/constants";
import FileTypeIcon from "../../components/FileTypeIcon";
import { Button, EmptyState } from "../../components/ui";
import s from "./Documents.module.scss";

// The worker must match the bundled pdf.js version, so Vite ships it from node_modules.
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

const PAD = 24; // stage padding, matches .pdf
const MAX_W = 880; // readable line length on wide screens

export function downloadDoc(node, type = "pdf") {
  return apiservice
    .download(node.id, type === "pdf" ? undefined : type)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${node.name}.${type}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    })
    .catch(() => toast.error(`Could not download “${node.name}”.`));
}

export default function FileView({ file, parent, onOpen }) {
  const epub = file.type === "epub";
  const [ratios, setRatios] = useState([]); // height / width per page
  const [page, setPage] = useState(1);
  const [near, setNear] = useState([1, 2]); // first and last page kept rendered
  const [width, setWidth] = useState(0);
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
      if (e.target.closest("input, textarea, [contenteditable]")) return;
      if (e.key === "ArrowLeft") goTo(page - 1);
      if (e.key === "ArrowRight") goTo(page + 1);
      if (e.key === "Escape" && parent) onOpen(parent.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, goTo, parent, onOpen]);

  // Notebook pages can be taller than A4-ish paper, so every page keeps its own shape.
  const onLoad = (pdf) =>
    Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)))
      .then((ps) => setRatios(ps.map((p) => { const v = p.getViewport({ scale: 1 }); return v.height / v.width; })));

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

        {pages > 1 && (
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
          <Document
            key={file.id}
            file={`${constants.ROOT_URL}/documents/${file.id}`}
            onLoadSuccess={onLoad}
            loading={<PageSkeleton />}
            error={<NoPreview file={file} />}
            className={s.pdf}
          >
            {pages === 0 && <PageSkeleton />}
            {width > 0 && ratios.map((ratio, i) => {
              const n = i + 1;
              return (
                <div
                  key={n}
                  ref={(el) => (slots.current[i] = el)}
                  className={s.pageSlot}
                  style={{ width, height: Math.round(width * ratio), scrollMarginTop: PAD }}
                  aria-label={`Page ${n}`}
                >
                  {n >= near[0] && n <= near[1] && (
                    <Page pageNumber={n} width={width} loading={null} renderAnnotationLayer={false} renderTextLayer={false} />
                  )}
                </div>
              );
            })}
          </Document>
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
