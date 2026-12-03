import { useMemo, useRef, useState } from "react";
import { Dropdown } from "react-bootstrap";
import moment from "moment";
import { LuArrowDown, LuArrowUp, LuDownload, LuMoreHorizontal } from "react-icons/lu";
import FolderIcon from "../../components/FolderIcon";
import FileTypeIcon from "../../components/FileTypeIcon";
import s from "./Documents.module.scss";

export const DND = "application/x-rmshelf-ids";
export const dragIds = (e) => {
  try {
    return JSON.parse(e.dataTransfer.getData(DND) || "[]");
  } catch {
    return [];
  }
};

// Page shortcuts stay out of fields, menus, dialogs and the command palette (a Radix dialog).
export const ownsKeys = (e) =>
  !!e.target.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable], [role="dialog"], [role="menu"], .dropdown-menu') ||
  !!document.querySelector('[role="dialog"][data-state="open"], .modal.show');

export const ItemIcon = ({ item, size }) =>
  item.isFolder ? <FolderIcon size={size} shared={!!item.shared} /> : <FileTypeIcon type={item.type} size={size} />;

export function formatBytes(bytes) {
  if (!bytes) return "—";
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
  return `${parseFloat((bytes / 1024 ** i).toFixed(i ? 1 : 0))} ${["B", "KB", "MB", "GB", "TB"][i]}`;
}

const SAME = "MMM D, YYYY";
export const when = (d) =>
  moment(d).calendar(null, { sameDay: "[Today], LT", lastDay: "[Yesterday], LT", lastWeek: SAME, nextDay: SAME, nextWeek: SAME, sameElse: SAME });

const Check = ({ checked, indeterminate, label, onChange }) => (
  <input
    type="checkbox"
    className={s.checkbox}
    aria-label={label}
    checked={checked}
    ref={(el) => el && (el.indeterminate = !!indeterminate)}
    onChange={onChange}
    onClick={(e) => e.stopPropagation()}
  />
);

export function RowMenu({ item, onAction, className }) {
  return (
    <Dropdown align="end" className={className} onClick={(e) => e.stopPropagation()}>
      <Dropdown.Toggle as="button" type="button" bsPrefix={s.iconBtn} aria-label={`More actions for ${item.name}`}>
        <LuMoreHorizontal size={18} />
      </Dropdown.Toggle>
      <Dropdown.Menu>
        <Dropdown.Item onClick={() => onAction("open", [item])}>Open</Dropdown.Item>
        {!item.isFolder && <Dropdown.Item onClick={() => onAction("pdf", [item])}>Download PDF</Dropdown.Item>}
        {!item.isFolder && <Dropdown.Item onClick={() => onAction("rmdoc", [item])}>Download .rmdoc</Dropdown.Item>}
        <Dropdown.Divider />
        <Dropdown.Item onClick={() => onAction("rename", [item])}>Rename</Dropdown.Item>
        <Dropdown.Item onClick={() => onAction("move", [item])}>Move</Dropdown.Item>
        <Dropdown.Item className={s.danger} onClick={() => onAction("delete", [item])}>Delete</Dropdown.Item>
      </Dropdown.Menu>
    </Dropdown>
  );
}

export default function FileList({ items, view, selected, setSelected, bar, onOpen, onAction, onMove }) {
  const [sort, setSort] = useState({ by: "name", desc: false });
  const [dropId, setDropId] = useState(null);

  const sorted = useMemo(() => {
    const key = sort.by === "name" ? (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) : (a, b) => new Date(a.lastModified) - new Date(b.lastModified);
    // folders always first, like Dropbox
    return [...items].sort((a, b) => !!b.isFolder - !!a.isFolder || (sort.desc ? -key(a, b) : key(a, b)));
  }, [items, sort]);

  const anchor = useRef(null);
  const toggle = (id) => {
    anchor.current = id;
    setSelected((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };
  // shift-click: add everything between the last toggled item and this one
  const pick = (e, id) => {
    const a = sorted.findIndex((i) => i.id === anchor.current);
    if (!e.shiftKey || a < 0) return toggle(id);
    const b = sorted.findIndex((i) => i.id === id);
    anchor.current = id;
    const span = sorted.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.id);
    setSelected((p) => new Set([...p, ...span]));
  };
  const all = items.length > 0 && selected.size === items.length;

  const sortBtn = (by, label) => (
    <button
      type="button"
      className={`${s.sortBtn} ${sort.by === by ? s.sorted : ""}`}
      onClick={() => setSort((p) => ({ by, desc: p.by === by ? !p.desc : by === "modified" }))}
      aria-sort={sort.by === by ? (sort.desc ? "descending" : "ascending") : undefined}
    >
      {label}
      {sort.by === by && (sort.desc ? <LuArrowDown size={14} /> : <LuArrowUp size={14} />)}
    </button>
  );

  const itemProps = (it) => ({
    tabIndex: 0,
    draggable: true,
    "data-id": it.id,
    onClick: (e) => (e.shiftKey ? pick(e, it.id) : onOpen(it)),
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter") onOpen(it);
      if (e.key === " ") {
        e.preventDefault();
        toggle(it.id);
      }
    },
    onDragStart: (e) => {
      const ids = selected.has(it.id) ? [...selected] : [it.id];
      e.dataTransfer.setData(DND, JSON.stringify(ids));
      e.dataTransfer.effectAllowed = "move";
    },
    ...(it.isFolder && {
      onDragOver: (e) => {
        if (!e.dataTransfer.types.includes(DND)) return;
        e.preventDefault();
        setDropId(it.id);
      },
      onDragLeave: () => setDropId(null),
      onDrop: (e) => {
        e.preventDefault();
        e.stopPropagation();
        setDropId(null);
        const ids = dragIds(e).filter((id) => id !== it.id);
        if (ids.length) onMove(ids, it.id);
      },
    }),
  });

  const cls = (base, it) => [base, selected.has(it.id) && s.selected, dropId === it.id && s.dropTarget].filter(Boolean).join(" ");

  const header = (
    <div className={`${s.headRow} ${selected.size ? s.selecting : ""} ${view === "list" ? "" : s.flexHead}`}>
      <div className={s.checkCell}>
        <Check
          label="Select all"
          checked={all}
          indeterminate={selected.size > 0 && !all}
          onChange={() => setSelected(all ? new Set() : new Set(items.map((i) => i.id)))}
        />
      </div>
      {bar || (
        <>
          <div className={s.colName}>{sortBtn("name", "Name")}</div>
          {view === "list" && <div className={s.colSize}>Size</div>}
          <div className={s.colModified}>{sortBtn("modified", "Last modified")}</div>
          {view === "list" && <div className={s.colActions} />}
        </>
      )}
    </div>
  );

  if (view === "list") {
    return (
      <div className={`${s.list} ${selected.size ? s.selecting : ""}`} role="grid" aria-label="Files">
        {header}
        {sorted.map((it) => (
          <div key={it.id} role="row" aria-selected={selected.has(it.id)} className={cls(s.row, it)} {...itemProps(it)}>
            <div className={s.checkCell} onClick={(e) => { e.stopPropagation(); pick(e, it.id); }}>
              <Check label={`Select ${it.name}`} checked={selected.has(it.id)} onChange={(e) => pick(e.nativeEvent, it.id)} />
            </div>
            <div className={s.colName}>
              <ItemIcon item={it} size={32} />
              <span className={s.name} title={it.name}>{it.name}</span>
            </div>
            <div className={s.colSize}>
              {it.isFolder ? `${it.children?.length || 0} item${it.children?.length === 1 ? "" : "s"}` : formatBytes(it.size)}
            </div>
            <div className={s.colModified}>{when(it.lastModified)}</div>
            <div className={s.colActions} onClick={(e) => e.stopPropagation()}>
              {!it.isFolder && (
                <button type="button" className={s.iconBtn} aria-label={`Download ${it.name}`} title="Download PDF" onClick={() => onAction("pdf", [it])}>
                  <LuDownload size={18} />
                </button>
              )}
              <RowMenu item={it} onAction={onAction} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const large = view === "large";
  return (
    <div className={selected.size ? s.selecting : ""}>
      {header}
      <div className={`${s.grid} ${large ? s.gridLarge : ""}`} role="list" aria-label="Files">
        {sorted.map((it) => (
          <div key={it.id} role="listitem" aria-selected={selected.has(it.id)} className={cls(s.tile, it)} {...itemProps(it)}>
            <div className={s.thumb}>
              <ItemIcon item={it} size={large ? 112 : 72} />
              <span className={s.tileCheck} onClick={(e) => { e.stopPropagation(); pick(e, it.id); }}>
                <Check label={`Select ${it.name}`} checked={selected.has(it.id)} onChange={(e) => pick(e.nativeEvent, it.id)} />
              </span>
              <RowMenu item={it} onAction={onAction} className={s.tileMenu} />
            </div>
            <div className={s.tileName}>
              <ItemIcon item={it} size={20} />
              <span className={s.name} title={it.name}>{it.name}</span>
            </div>
            <div className={s.tileMeta}>{when(it.lastModified)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
