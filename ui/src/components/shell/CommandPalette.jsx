import { useEffect, useMemo, useRef, useState } from "react";
import { useHistory } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import { FileText, Folder, Search } from "lucide-react";
import apiservice from "../../services/api.service";
import { ADMIN, MAIN, SETTINGS, SETTINGS_ROW } from "./nav";
import s from "./Shell.module.scss";

const MAX_FILES = 50;
const RECENT = 6;

// Every file and folder under All files (Trash left out), with its folder path for context.
function flatten(entries, path = "All files", out = []) {
  for (const e of entries || []) {
    out.push({ id: e.id, name: e.name, isFolder: !!e.isFolder, path, modified: e.lastModified || "" });
    if (e.isFolder) flatten(e.children, `${path} / ${e.name}`, out);
  }
  return out;
}

export default function CommandPalette({ open, onOpenChange, isAdmin }) {
  const history = useHistory();
  const [q, setQ] = useState("");
  const [docs, setDocs] = useState(null); // null = loading, [] = none
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const list = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setActive(0);
    setFailed(false);
    let live = true;
    apiservice
      .listDocument()
      .then(({ Entries }) => live && setDocs(flatten(Entries)))
      .catch(() => live && (setDocs([]), setFailed(true)));
    return () => { live = false; };
  }, [open]);

  const pages = useMemo(
    () => [...MAIN, ...(isAdmin ? ADMIN : []), SETTINGS_ROW, ...SETTINGS.filter((p) => !p.admin || isAdmin)],
    [isAdmin]
  );

  const term = q.trim().toLowerCase();
  const pageHits = term ? pages.filter((p) => p.label.toLowerCase().includes(term)) : pages.slice(0, MAIN.length);
  const fileHits = !docs ? [] : term
    ? docs.filter((d) => d.name.toLowerCase().includes(term)).slice(0, MAX_FILES)
    : docs.filter((d) => !d.isFolder).sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, RECENT);
  const options = [
    ...fileHits.map((d) => ({ key: d.id, to: `/documents/${d.id}`, label: d.name, icon: d.isFolder ? Folder : FileText, meta: d.path })),
    ...pageHits.map((p) => ({ key: p.to, to: p.to, label: p.label, icon: p.icon })),
  ];
  const sel = Math.min(active, options.length - 1);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const go = (o) => {
    if (!o) return;
    onOpenChange(false);
    history.push(o.to);
  };

  const onKeyDown = (e) => {
    const n = options.length;
    if (!n) return;
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (move) {
      e.preventDefault();
      setActive((sel + move + n) % n);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(options[sel]);
    }
  };

  const renderGroup = (heading, items, offset) =>
    items.length > 0 && (
      <div role="group" aria-label={heading}>
        <div className={s.groupHeading} aria-hidden="true">{heading}</div>
        {items.map((o, i) => (
          <div
            key={o.key}
            id={`cmd-${offset + i}`}
            role="option"
            aria-selected={sel === offset + i}
            className={s.option}
            onMouseMove={() => sel !== offset + i && setActive(offset + i)}
            onClick={() => go(o)}
          >
            <o.icon strokeWidth={1.5} aria-hidden="true" />
            <span className={s.optionName}>{o.label}</span>
            {o.meta && <span className={s.optionMeta}>{o.meta}</span>}
          </div>
        ))}
      </div>
    );

  const files = options.slice(0, fileHits.length);
  const jump = options.slice(fileHits.length);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Content className={s.palette} aria-describedby={undefined}>
          <Dialog.Title className={s.srOnly}>Search</Dialog.Title>
          <div className={s.paletteInput}>
            <Search strokeWidth={1.5} aria-hidden="true" />
            <input
              autoFocus
              value={q}
              onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={onKeyDown}
              placeholder="Search files or jump to a page"
              role="combobox"
              aria-expanded="true"
              aria-controls="cmd-list"
              aria-activedescendant={options.length ? `cmd-${sel}` : undefined}
              aria-autocomplete="list"
              aria-label="Search files or jump to a page"
              name="rmshelf-command-search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              data-form-type="other"
            />
            <kbd className={s.kbd}>esc</kbd>
          </div>
          <div ref={list} id="cmd-list" role="listbox" aria-label="Results" className={s.results}>
            {!docs && (
              <div aria-busy="true" aria-label="Loading files">
                <div className={s.groupHeading}>Files</div>
                {[0, 1, 2].map((i) => <div key={i} className={s.skel} />)}
              </div>
            )}
            {renderGroup(term ? "Files" : "Recent files", files, 0)}
            {failed && <div className={s.paletteEmpty}>Files didn’t load. Pages still work.</div>}
            {renderGroup("Pages", jump, files.length)}
            {docs && !options.length && <div className={s.paletteEmpty}>No results for “{q.trim()}”.</div>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
