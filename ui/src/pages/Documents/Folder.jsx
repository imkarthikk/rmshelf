import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDropzone } from "react-dropzone";
import { Button, Dropdown, Form, Modal } from "react-bootstrap";
import { toast, Dialog as Sheet, Kbd, Tooltip } from "../../components/ui";
import {
  LuCheck, LuChevronDown, LuChevronRight, LuDownload, LuFolderInput, LuFolderPlus, LuGrid,
  LuKeyboard, LuLayoutGrid, LuList, LuPencil, LuPlus, LuTrash2, LuUpload, LuX,
} from "react-icons/lu";
import apiservice from "../../services/api.service";
import EmptyState from "../../components/EmptyState";
import FolderIcon from "../../components/FolderIcon";
import FileList, { downloadDoc, ownsKeys } from "./FileList";
import { updateDoc } from "./index";
import { ACCEPT, MAX_SIZE, DropOverlay, uploadFilesInBatches } from "./Upload";
import s from "./Documents.module.scss";

const VIEWS = [
  { id: "list", label: "List", Icon: LuList },
  { id: "grid", label: "Grid", Icon: LuGrid },
  { id: "large", label: "Large grid", Icon: LuLayoutGrid },
];
const VIEW_KEY = "documents.view";
const NONE = [];
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const named = (list) => (list.length === 1 ? `“${list[0].name}”` : plural(list.length, "item"));
const MOD = /Mac|iP/.test(navigator.platform) ? "⌘" : "Ctrl";
const KEYS = [
  [["J", "↓"], "Next item"],
  [["K", "↑"], "Previous item"],
  [["Enter"], "Open"],
  [["Space"], "Select or deselect"],
  [["Shift", "Click"], "Select a range"],
  [[MOD, "A"], "Select all"],
  [["Delete"], "Move to Trash"],
  [["Esc"], "Clear selection"],
  [[MOD, "K"], "Search"],
  [["?"], "Show shortcuts"],
];

export default function Folder({ folder, trail, loading, index, isInside, onOpen, onMove, refresh, shift, banner }) {
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem(VIEW_KEY) || "list";
    } catch {
      return "list";
    }
  });
  const pickView = (v) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* private mode: keep it for this visit only */
    }
  };
  const [selected, setSelected] = useState(() => new Set());
  const [dialog, setDialog] = useState(null); // { kind, items }
  const [help, setHelp] = useState(false);
  const [slot, setSlot] = useState(null);
  useEffect(() => setSlot(document.getElementById("topbar-actions")), []);

  const items = folder?.children || NONE;
  const inTrash = trail[0]?.id === "trash";
  const isSearch = folder?.id === "search";
  // drop ids that vanished after a refresh
  useEffect(() => setSelected((p) => new Set(items.filter((i) => p.has(i.id)).map((i) => i.id))), [items]);

  // One listener for every page shortcut; re-bound each render so it always sees current state.
  useEffect(() => {
    const onKey = (e) => {
      if (ownsKeys(e) || e.altKey) return;
      const mod = e.metaKey || e.ctrlKey;
      const rows = [...document.querySelectorAll("[data-id]")];
      const at = rows.indexOf(document.activeElement);
      const step = !mod && { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[e.key];
      if (step && rows.length) {
        e.preventDefault();
        rows[at < 0 ? (step > 0 ? 0 : rows.length - 1) : Math.min(Math.max(at + step, 0), rows.length - 1)].focus();
      } else if (mod && e.key.toLowerCase() === "a" && items.length) {
        e.preventDefault();
        setSelected(new Set(items.map((i) => i.id)));
      } else if (!mod && (e.key === "Delete" || e.key === "Backspace")) {
        // the selection, or else the focused row
        const list = sel.length ? sel : items.filter((i) => i.id === rows[at]?.dataset.id);
        if (!list.length) return;
        e.preventDefault();
        onAction("delete", list);
      } else if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
      } else if (e.key === "Escape") setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Delete outside Trash = move to Trash (PUT parentId "trash"); DELETE on the server is permanent.
  const moveAll = (list, to, pending) => {
    const done = [];
    const run = shift(list.map((it) => [it.id, to(it)]), async () => {
      for (const it of list) {
        await updateDoc(it, it.name, to(it));
        done.push(it);
      }
    });
    return toast.promise(run, { pending }).then(() => [done], (err) => [done, err]);
  };

  const restore = async (list, from) => {
    const [done, err] = await moveAll(list, (it) => from[it.id], `Restoring ${named(list)}…`);
    if (err) toast.error(`Restored ${done.length} of ${list.length}. ${err.message}`);
    else toast.success(`Restored ${named(list)}.`);
  };

  const trash = async (list) => {
    const from = Object.fromEntries(list.map((i) => [i.id, index[i.id]?.parentId || "root"]));
    setSelected(new Set());
    const [done, err] = await moveAll(list, () => "trash", `Moving ${named(list)} to Trash…`);
    const undo = done.length ? { action: { label: "Undo", onClick: () => restore(done, from) }, autoClose: 8000 } : undefined;
    if (!err) toast.success(`Moved ${named(list)} to Trash.`, undo);
    else toast.error(done.length ? `Moved ${done.length} of ${list.length} to Trash. ${err.message}` : `Could not move to Trash. ${err.message}`, undo);
  };

  const upload = (files) =>
    toast.promise(
      uploadFilesInBatches(files, folder.id).finally(refresh),
      {
        pending: `Uploading ${plural(files.length, "file")}…`,
        success: { render: ({ data }) => (data ? `Uploaded ${plural(files.length, "file")}` : "Upload stopped") },
        error: { render: ({ data }) => `Upload failed. ${data?.message || ""}` },
      }
    );

  const { getRootProps, getInputProps, isDragActive, isDragReject, open: openPicker } = useDropzone({
    accept: ACCEPT,
    maxSize: MAX_SIZE,
    noClick: true,
    noKeyboard: true,
    disabled: loading || inTrash || isSearch,
    onDropAccepted: upload,
    onDropRejected: (r) => toast.error(`${plural(r.length, "file")} skipped. Only PDF, EPUB and .rmdoc files up to 1 GB can be uploaded.`),
  });

  const onAction = async (kind, list) => {
    if (kind === "open") return onOpen(list[0].id);
    if (kind === "delete" && !inTrash) return trash(list);
    if (kind === "pdf" || kind === "rmdoc") {
      for (const it of list.filter((i) => !i.isFolder)) await downloadDoc(it, kind);
      return;
    }
    setDialog({ kind, items: list });
  };

  const sel = items.filter((i) => selected.has(i.id));
  const selFiles = sel.filter((i) => !i.isFolder);
  const bar = sel.length > 0 && (
    <div className={s.bar}>
      <span className={s.barCount}>{sel.length} selected</span>
      <button type="button" className={s.barBtn} disabled={!selFiles.length} onClick={() => onAction("pdf", selFiles)}>
        <LuDownload size={16} /> Download
      </button>
      <button type="button" className={s.barBtn} onClick={() => onAction("move", sel)}>
        <LuFolderInput size={16} /> Move
      </button>
      {sel.length === 1 && (
        <button type="button" className={s.barBtn} onClick={() => onAction("rename", sel)}>
          <LuPencil size={16} /> Rename
        </button>
      )}
      <button type="button" className={`${s.barBtn} ${s.danger}`} onClick={() => onAction("delete", sel)}>
        <LuTrash2 size={16} /> Delete
      </button>
      <button type="button" className={`${s.iconBtn} ${s.barClear}`} aria-label="Clear selection" title="Clear selection" onClick={() => setSelected(new Set())}>
        <LuX size={18} />
      </button>
    </div>
  );

  const newMenu = !inTrash && !isSearch && !loading && (
    <Dropdown align="end">
      <Dropdown.Toggle variant="primary" bsPrefix={`btn ${s.newBtn}`}>
        <LuPlus size={18} /> New
      </Dropdown.Toggle>
      <Dropdown.Menu>
        <Dropdown.Item onClick={openPicker}><LuUpload size={18} /> Upload files</Dropdown.Item>
        <Dropdown.Item onClick={() => setDialog({ kind: "newFolder", items: [] })}><LuFolderPlus size={18} /> New folder</Dropdown.Item>
      </Dropdown.Menu>
    </Dropdown>
  );

  const current = VIEWS.find((v) => v.id === view) || VIEWS[0];

  return (
    <section className={s.mainWrap} {...getRootProps()} aria-label={folder?.name || "Files"}>
      <input {...getInputProps()} />
      {slot && newMenu && createPortal(newMenu, slot)}
      <div className={s.main}>
        <header className={s.head}>
          {trail.length > 1 && (
            <nav className={s.crumbs} aria-label="Breadcrumb">
              {trail.slice(0, -1).map((n) => (
                <Fragment key={n.id}>
                  <button type="button" onClick={() => onOpen(n.id)}>{n.name}</button>
                  <LuChevronRight size={14} aria-hidden="true" />
                </Fragment>
              ))}
            </nav>
          )}
          <div className={s.titleRow}>
            <h1 className={s.title}>{folder?.name || "All files"}</h1>
            <div className={s.titleActions}>
              {!slot && newMenu}
              <Tooltip label="Keyboard shortcuts" shortcut="?">
                <button type="button" className="btn btn-ghost btn-icon btn-lg" aria-label="Keyboard shortcuts" onClick={() => setHelp(true)}>
                  <LuKeyboard />
                </button>
              </Tooltip>
              <Dropdown align="end">
                <Dropdown.Toggle as="button" type="button" bsPrefix={s.viewBtn} aria-label={`View: ${current.label}`}>
                  <current.Icon size={18} /> <LuChevronDown size={14} />
                </Dropdown.Toggle>
                <Dropdown.Menu>
                  {VIEWS.map((v) => (
                    <Dropdown.Item key={v.id} active={false} onClick={() => pickView(v.id)} aria-checked={v.id === view} role="menuitemradio">
                      <v.Icon size={18} /> <span className={s.grow}>{v.label}</span>
                      {v.id === view && <LuCheck size={16} />}
                    </Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown>
            </div>
          </div>
        </header>
        {banner}

        {loading ? (
          <div className={s.skeleton} aria-busy="true" aria-label="Loading files">
            {[62, 48, 70, 40, 55, 66].map((w, i) => (
              <div key={i} className={s.skelRow}>
                <span className={s.skelIcon} />
                <span className={s.skelText} style={{ width: `${w}%` }} />
                <span className={s.skelMeta} />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          isSearch ? (
            <EmptyState icon={<FolderIcon size={72} />} title="No matches" body="Try a shorter or different name." />
          ) : <EmptyState
            icon={<FolderIcon size={72} />}
            title={inTrash ? "Trash is empty" : "This folder is empty"}
            body={inTrash ? "Files you delete on your reMarkable show up here." : "Drag PDFs, EPUBs or .rmdoc files here, or use New to add some."}
            action={!inTrash && <Button variant="secondary" onClick={openPicker}><LuUpload size={18} /> Upload files</Button>}
          />
        ) : (
          <FileList items={items} view={view} selected={selected} setSelected={setSelected} bar={bar} onOpen={(it) => onOpen(it.id)} onAction={onAction} onMove={onMove} />
        )}
      </div>

      {isDragActive && <DropOverlay folderName={folder?.name} reject={isDragReject} />}

      <Sheet open={help} onOpenChange={setHelp} title="Keyboard shortcuts">
        <dl className={s.keys}>
          {KEYS.map(([keys, what]) => (
            <Fragment key={what}>
              <dt>{inTrash && what === "Move to Trash" ? "Delete forever" : what}</dt>
              <dd>{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</dd>
            </Fragment>
          ))}
        </dl>
      </Sheet>

      {dialog && (
        <Dialog
          {...dialog}
          folder={folder}
          index={index}
          isInside={isInside}
          onMove={onMove}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setSelected(new Set());
            refresh();
          }}
        />
      )}
    </section>
  );
}

function Dialog({ kind, items, folder, index, isInside, onMove, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(kind === "rename" ? items[0].name : "");
  const [target, setTarget] = useState(null);
  const input = useRef(null);
  const one = items.length === 1 ? `“${items[0].name}”` : plural(items.length, "item");

  const run = async (fn, ok) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
      onDone();
    } catch (e) {
      toast.error(e?.message || "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    const n = name.trim();
    if (kind === "newFolder" && n)
      return run(() => apiservice.createFolder({ name: n, parentId: folder.id === "root" ? "" : folder.id }), `Created “${n}”`);
    if (kind === "rename" && n) {
      const parentId = index[items[0].id]?.parentId;
      return run(() => updateDoc(items[0], n, parentId), `Renamed to “${n}”`);
    }
    if (kind === "move" && target) return run(() => onMove(items.map((i) => i.id), target));
    if (kind === "delete")
      return run(async () => {
        for (const it of items) await apiservice.deleteDocument(it.id);
      }, `Deleted ${one}`);
  };

  // every folder under All files, indented, minus the moved items and their insides
  const folders = [];
  if (kind === "move") {
    const walk = (n, depth) => {
      folders.push({ node: n, depth, disabled: items.some((i) => isInside(n.id, i.id)) || items.every((i) => index[i.id]?.parentId === n.id) });
      (n.children || []).filter((c) => c.isFolder).forEach((c) => walk(c, depth + 1));
    };
    walk(index.root.node, 0);
  }

  const copy = {
    newFolder: { title: "New folder", cta: "Create" },
    rename: { title: "Rename", cta: "Rename" },
    move: { title: `Move ${one}`, cta: "Move" },
    delete: { title: `Delete ${one}?`, cta: "Delete" },
  }[kind];
  const canSubmit = kind === "delete" || (kind === "move" ? !!target : !!name.trim() && !(kind === "rename" && name.trim() === items[0].name));

  return (
    <Modal show onHide={onClose} centered onEntered={() => input.current?.focus()}>
      <Form onSubmit={submit}>
        <Modal.Header closeButton>
          <Modal.Title>{copy.title}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {(kind === "newFolder" || kind === "rename") && (
            <Form.Control
              ref={input}
              aria-label="Name"
              placeholder="Folder name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={(e) => e.target.select()}
            />
          )}
          {kind === "delete" && (
            <p className={s.dialogText}>
              {items.length === 1 ? "It" : "They"} will be removed from your cloud and from every paired reMarkable. You can’t undo this.
            </p>
          )}
          {kind === "move" && (
            <div className={s.picker} role="listbox" aria-label="Destination folder">
              {folders.map(({ node, depth, disabled }) => (
                <button
                  key={node.id}
                  type="button"
                  role="option"
                  aria-selected={target === node.id}
                  disabled={disabled}
                  className={`${s.pickRow} ${target === node.id ? s.active : ""}`}
                  style={{ paddingLeft: 12 + depth * 20 }}
                  onClick={() => setTarget(node.id)}
                  onDoubleClick={() => !disabled && run(() => onMove(items.map((i) => i.id), node.id))}
                >
                  <FolderIcon size={24} />
                  <span className={s.name}>{node.name}</span>
                  {target === node.id && <LuCheck size={16} />}
                </button>
              ))}
            </div>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={kind === "delete" ? "danger" : "primary"} disabled={busy || !canSubmit}>
            {copy.cta}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}
