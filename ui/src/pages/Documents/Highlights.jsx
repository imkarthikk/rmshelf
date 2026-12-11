import { useCallback, useEffect, useRef, useState } from "react";
import { LuFileDown, LuPencil, LuSend, LuStickyNote, LuTablet, LuTrash2, LuX } from "react-icons/lu";
import constants from "../../common/constants";
import { toast } from "../../components/ui";
import s from "./Documents.module.scss";

export const COLORS = { yellow: "#f2c230", green: "#62c46e", blue: "#5aa2ee", pink: "#ee78ae" };
const docUrl = (id) => `${constants.ROOT_URL}/documents/${encodeURIComponent(id)}/highlights`;
const oneUrl = (hid) => `${constants.ROOT_URL}/highlights/${hid}`;

async function call(url, method, body) {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `Something went wrong (${r.status})`);
  return r.status === 204 ? null : r.json();
}

/**
 * Web highlights for one book: the list, the selection menu and the marks painted in the book.
 * `reader` is the element the menu is positioned in.
 */
export function useHighlights({ file, book, rendition, reader, theme }) {
  const [list, setList] = useState([]);
  const [menu, setMenu] = useState(null); // { x, y, cfi, text } for a selection, or { x, y, id } for a mark
  const contents = useRef(null);

  useEffect(() => {
    let gone = false;
    call(docUrl(file.id), "GET").then((v) => !gone && setList(v), () => {});
    return () => { gone = true; };
  }, [file.id]);

  // Where a range sits on screen, in the reader's own coordinates.
  const place = useCallback((range, c) => {
    const box = reader.current?.getBoundingClientRect();
    const frame = c?.document?.defaultView?.frameElement?.getBoundingClientRect();
    const r = range?.getBoundingClientRect?.();
    if (!box || !frame || !r) return null;
    const x = frame.left + r.left + r.width / 2 - box.left;
    // keep a 300px note editor on screen near either edge
    return { x: Math.min(Math.max(x, 158), box.width - 158), y: frame.top + r.top - box.top, below: frame.top + r.bottom - box.top };
  }, [reader]);

  useEffect(() => {
    if (!rendition) return undefined;
    const onSelected = (cfi, c) => {
      const range = c.range(cfi);
      const text = range?.toString().trim();
      const at = text && place(range, c);
      if (!at) return;
      contents.current = c;
      setMenu({ ...at, cfi, text });
    };
    const close = () => setMenu(null);
    rendition.on("selected", onSelected);
    rendition.on("mousedown", close);
    rendition.on("relocated", close);
    return () => {
      rendition.off("selected", onSelected);
      rendition.off("mousedown", close);
      rendition.off("relocated", close);
    };
  }, [rendition, place]);

  // Paint every mark again whenever the list or the paper changes; a book holds tens, not thousands.
  useEffect(() => {
    if (!rendition) return undefined;
    const drawn = list.map((h) => {
      const open = () => {
        const [range, c] = rangeOf(book, rendition, h.cfi);
        const at = place(range, c);
        if (at) setMenu({ ...at, id: h.id });
      };
      try {
        rendition.annotations.highlight(h.cfi, { id: h.id }, open, `rmhl-${h.color}` /* one token: marks-pane uses classList.add */,
          { fill: COLORS[h.color] || COLORS.yellow, "fill-opacity": theme === "dark" ? "0.3" : "0.34", "mix-blend-mode": theme === "dark" ? "screen" : "multiply" });
      } catch { /* a range this edition no longer has: it stays in the panel */ }
      return h.cfi;
    });
    return () => drawn.forEach((cfi) => { try { rendition.annotations.remove(cfi, "highlight"); } catch { /* already gone */ } });
  }, [book, rendition, list, theme, place]);

  const clearSelection = () => contents.current?.window?.getSelection()?.removeAllRanges();

  const add = async (color, note = "") => {
    if (!menu?.cfi) return;
    const { cfi, text } = menu;
    setMenu(null);
    clearSelection();
    try {
      const h = await call(docUrl(file.id), "POST", { cfi, text, color, note });
      setList((l) => [...l, h]);
    } catch (e) {
      toast.error(`Could not save the highlight. ${e.message}`);
    }
  };
  const edit = async (id, patch) => {
    const before = list;
    setList((l) => l.map((h) => (h.id === id ? { ...h, ...patch } : h)));
    try {
      await call(oneUrl(id), "PUT", patch);
    } catch (e) {
      setList(before);
      toast.error(`Could not update the highlight. ${e.message}`);
    }
  };
  const remove = async (id) => {
    const before = list;
    const gone = list.find((h) => h.id === id);
    setList((l) => l.filter((h) => h.id !== id));
    setMenu((m) => (m?.id === id ? null : m));
    try {
      await call(oneUrl(id), "DELETE");
      const undo = () => call(docUrl(file.id), "POST", gone).then((h) => setList((l) => [...l, h]), (e) => toast.error(`Could not restore it. ${e.message}`));
      toast("Highlight deleted.", { action: { label: "Undo", onClick: undo } });
    } catch (e) {
      setList(before);
      toast.error(`Could not delete the highlight. ${e.message}`);
    }
  };

  return { list, menu, setMenu, add, edit, remove, clearSelection };
}

/** The little menu over a selection (pick a colour) or over a mark (recolour, note, delete). */
export function HighlightMenu({ hl }) {
  const { menu, list } = hl;
  const [noting, setNoting] = useState(false);
  const box = useRef(null);
  const current = menu?.id ? list.find((h) => h.id === menu.id) : null;
  useEffect(() => setNoting(false), [menu?.id, menu?.cfi]);
  useEffect(() => {
    if (!menu) return undefined;
    const onKey = (e) => e.key === "Escape" && (hl.setMenu(null), hl.clearSelection());
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, hl]);
  if (!menu || (menu.id && !current)) return null;

  // above the passage when there is room, else below it
  const above = menu.y > 64;
  const style = { left: menu.x, top: above ? menu.y - 8 : menu.below + 8 };
  const pick = (c) => (current ? hl.edit(current.id, { color: c }) : hl.add(c));

  return (
    <div ref={box} className={s.hlMenu} data-side={above ? "top" : "bottom"} style={style} role="dialog" aria-label={current ? "Edit highlight" : "Highlight"}
      onMouseDown={(e) => e.target.tagName !== "TEXTAREA" && e.preventDefault() /* keep the book's selection */}>
      {noting ? (
        <NoteEditor initial={current?.note || ""} onCancel={() => setNoting(false)}
          onSave={(note) => (current ? (hl.edit(current.id, { note }), hl.setMenu(null)) : hl.add("yellow", note))} />
      ) : (
        <div className={s.hlRow}>
          {Object.entries(COLORS).map(([c, fill]) => (
            <button key={c} type="button" className={s.hlSwatch} style={{ "--sw": fill }}
              aria-label={`${current ? "Make it" : "Highlight"} ${c}`} title={c[0].toUpperCase() + c.slice(1)}
              aria-pressed={current ? current.color === c : undefined} onClick={() => pick(c)} />
          ))}
          <span className={s.hlSep} aria-hidden="true" />
          <button type="button" className={s.iconBtn} aria-label={current?.note ? "Edit note" : "Add note"} title={current?.note ? "Edit note" : "Add note"}
            onClick={() => setNoting(true)}><LuStickyNote size={16} /></button>
          {current && (
            <button type="button" className={`${s.iconBtn} ${s.danger}`} aria-label="Delete highlight" title="Delete highlight"
              onClick={() => hl.remove(current.id)}><LuTrash2 size={16} /></button>
          )}
        </div>
      )}
    </div>
  );
}

function NoteEditor({ initial, onSave, onCancel }) {
  const [v, setV] = useState(initial);
  return (
    <form className={s.noteForm} onSubmit={(e) => { e.preventDefault(); onSave(v.trim()); }}>
      <textarea className={s.noteInput} value={v} autoFocus rows={3} maxLength={20000} placeholder="Add a note"
        aria-label="Note" onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSave(v.trim()); }
          if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
        }} />
      <div className={s.noteActions}>
        <button type="button" className={s.barBtn} onClick={onCancel}>Cancel</button>
        <button type="submit" className={`${s.barBtn} ${s.barPrimary}`}>Save</button>
      </div>
    </form>
  );
}

/** The right-hand list: your web highlights in book order, then (phase D) the tablet's. */
/**
 * "Send to tablet": files these highlights as one PDF in the library's Highlights folder. Only shown
 * when the server has the feature on (the status route 404s otherwise).
 */
function useSendPdf(fileId) {
  const url = `${constants.ROOT_URL}/documents/${encodeURIComponent(fileId)}/highlights/pdf`;
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    fetch(url).then((r) => !gone && setOn(r.ok), () => {});
    return () => { gone = true; };
  }, [url]);
  const send = async () => {
    setBusy(true);
    try {
      const r = await call(url, "POST");
      if (r.status === "unchanged") toast("Already up to date on your tablet.");
      else toast.success(r.status === "updated" ? "Updated on your tablet." : "Sent to your tablet, in the Highlights folder.");
    } catch (e) {
      toast.error(`Could not send the highlights. ${e.message}`);
    } finally {
      setBusy(false);
    }
  };
  return { on, busy, send };
}

export function HighlightsPanel({ fileId, hl, items, onJump, onClose, onExport, tablet }) {
  const [editing, setEditing] = useState(null);
  const pdf = useSendPdf(fileId);
  const count = items.length + (tablet?.length || 0);
  return (
    <aside className={`${s.sidePanel} ${s.sideRight}`} aria-label="Highlights">
      <div className={s.sideHead}>
        <span>Highlights</span>
        <button type="button" className={s.iconBtn} aria-label="Export as Markdown" title="Export as Markdown" disabled={!count} onClick={onExport}>
          <LuFileDown size={16} />
        </button>
        {pdf.on && count > 0 && (
          <button type="button" className={s.iconBtn} aria-label="Send to tablet as a PDF" title="Send to tablet as a PDF"
            disabled={pdf.busy} aria-busy={pdf.busy} onClick={pdf.send}>
            <LuSend size={16} className={pdf.busy ? s.sending : undefined} />
          </button>
        )}
        <button type="button" className={s.iconBtn} aria-label="Close highlights" onClick={onClose}><LuX size={16} /></button>
      </div>
      <div className={s.hlList}>
        {!count && tablet === null && <p className={s.hlEmpty} role="status">Looking for highlights from your tablet…</p>}
        {!count && tablet !== null && (
          <p className={s.hlEmpty}>Select text in the book to highlight it. Your highlights and notes appear here.</p>
        )}
        {items.map((h) => (
          <article key={h.id} className={s.hlItem} style={{ "--sw": COLORS[h.color] }}>
            <button type="button" className={s.hlJump} onClick={() => onJump(h.cfi)} title="Go to this passage">
              {h.chapter && <span className={s.hlChapter}>{h.chapter}</span>}
              <span className={s.hlText}>{h.text}</span>
            </button>
            {editing === h.id ? (
              <NoteEditor initial={h.note} onCancel={() => setEditing(null)}
                onSave={(note) => { hl.edit(h.id, { note }); setEditing(null); }} />
            ) : h.note ? (
              <p className={s.hlNote}>{h.note}</p>
            ) : null}
            {editing !== h.id && (
              <div className={s.hlActions}>
                <button type="button" className={s.iconBtn} aria-label={h.note ? "Edit note" : "Add note"} title={h.note ? "Edit note" : "Add note"}
                  onClick={() => setEditing(h.id)}><LuPencil size={14} /></button>
                <button type="button" className={`${s.iconBtn} ${s.danger}`} aria-label="Delete highlight" title="Delete highlight"
                  onClick={() => hl.remove(h.id)}><LuTrash2 size={14} /></button>
              </div>
            )}
          </article>
        ))}
        {tablet?.length > 0 && (
          <>
            <h3 className={s.hlGroup}><LuTablet size={14} aria-hidden="true" /> From your tablet</h3>
            {tablet.map((h, i) => (
              <article key={i} className={`${s.hlItem} ${s.hlTablet}`} style={{ "--sw": COLORS[h.color] }}>
                {h.cfi ? (
                  <button type="button" className={s.hlJump} onClick={() => onJump(h.cfi)} title="Go to this passage">
                    <span className={s.hlChapter}>{h.chapter || `Tablet page ${h.page}`}</span>
                    <span className={s.hlText}>{h.text}</span>
                  </button>
                ) : (
                  <div className={s.hlJump} aria-disabled="true">
                    <span className={s.hlChapter}>Tablet page {h.page} · not found in this edition</span>
                    <span className={s.hlText}>{h.text}</span>
                  </div>
                )}
              </article>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

/** Markdown for the Obsidian pipeline: front matter, then passages under their chapters. */
export function toMarkdown({ title, author, items }) {
  const date = new Date().toISOString().slice(0, 10);
  const q = (t) => t.split(/\n+/).map((l) => `> ${l}`).join("\n");
  const out = ["---", `title: ${JSON.stringify(title)}`, author ? `author: ${JSON.stringify(author)}` : null,
    "source: rM Shelf", `exported: ${date}`, "---", "", `# ${title}`, ""].filter((l) => l !== null);
  let chapter = null;
  for (const h of items) {
    if (h.chapter && h.chapter !== chapter) { chapter = h.chapter; out.push(`## ${chapter}`, ""); }
    out.push(q(h.text));
    if (h.tablet) out.push("", "_Highlighted on the tablet_");
    if (h.note) out.push("", h.note);
    out.push("");
  }
  return out.join("\n");
}

export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The live range for a cfi, from whichever loaded chapter holds it. */
export function rangeOf(book, rendition, cfi) {
  const index = book?.spine.get(cfi)?.index;
  for (const c of rendition?.getContents() || []) {
    if (c.sectionIndex !== index) continue;
    try { return [c.range(cfi), c]; } catch { return []; }
  }
  return [];
}

// ---- tablet highlights (read-only) ----

const fold = (c) => {
  if (/\s/.test(c)) return " ";
  if (c === "­") return ""; // soft hyphen
  if (/[‘’‛′`]/.test(c)) return "'";
  if (/[“”„″]/.test(c)) return '"';
  if (/[‐-―−]/.test(c)) return "-";
  return c.normalize("NFKC").toLowerCase();
};

/**
 * The book's text as one normalised string, with each character pointing back at its text node, so
 * a passage that crosses <em>, <span> or a paragraph break still matches (epubjs find stays inside
 * one node). Spaces are dropped from both sides, which also forgives line-joining differences.
 */
function index(doc) {
  let text = "";
  const at = [];
  const walk = doc.createTreeWalker(doc.body || doc.documentElement, 4 /* SHOW_TEXT */);
  for (let n; (n = walk.nextNode());) {
    const v = n.nodeValue;
    for (let k = 0; k < v.length; k++) {
      for (const c of fold(v[k])) {
        if (c === " ") continue;
        text += c;
        at.push([n, k]);
      }
    }
  }
  return { text, at };
}

/**
 * Finds each tablet passage in the book. Items come in tablet order (page, then position on the
 * page), so each search starts where the previous passage starts: a short one like a single word
 * lands next to its neighbours, not at its first use in the book. Returns the items with a `cfi`
 * (or null when the book does not have the text).
 */
export async function locate(book, items) {
  const sections = book.spine.spineItems;
  const texts = new Map(); // section index -> index(), loaded once
  const textOf = async (i) => {
    if (!texts.has(i)) {
      try {
        await sections[i].load(book.load.bind(book));
        texts.set(i, index(sections[i].document));
      } catch {
        texts.set(i, { text: "", at: [] }); // an unreadable chapter: nothing matches in it
      }
    }
    return texts.get(i);
  };
  const find = async (needle, from) => {
    for (let i = from.section; i < sections.length; i++) {
      const at = (await textOf(i)).text.indexOf(needle, i === from.section ? from.at : 0);
      if (at >= 0) return { section: i, at };
    }
    return null;
  };
  let cursor = { section: 0, at: 0 };
  const out = [];
  try {
    for (const h of items) {
      const needle = [...h.text].map(fold).join("").replace(/ /g, "");
      const hit = needle.length >= 3 ? (await find(needle, cursor)) || (await find(needle, { section: 0, at: 0 })) : null;
      if (!hit) { out.push({ ...h, cfi: null }); continue; }
      cursor = hit;
      const { at } = texts.get(hit.section);
      const [sn, so] = at[hit.at];
      const [en, eo] = at[hit.at + needle.length - 1];
      const doc = sections[hit.section].document;
      const r = doc.createRange();
      r.setStart(sn, so);
      r.setEnd(en, eo + 1);
      out.push({ ...h, cfi: sections[hit.section].cfiFromRange(r) });
    }
  } finally {
    texts.forEach((_, i) => sections[i].unload());
  }
  return out;
}

/** Paints matched tablet passages: a faint tint with a solid underline, unlike web highlights. */
export function useTabletMarks(rendition, items) {
  useEffect(() => {
    if (!rendition) return undefined;
    const drawn = items.filter((h) => h.cfi).map((h) => {
      try { rendition.annotations.underline(h.cfi, { tablet: true }, undefined, `rmtab-${h.color}`); } catch { /* not in this edition */ }
      return h.cfi;
    });
    return () => drawn.forEach((cfi) => { try { rendition.annotations.remove(cfi, "underline"); } catch { /* already gone */ } });
  }, [rendition, items]);
}
