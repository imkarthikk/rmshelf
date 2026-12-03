import { useEffect, useState } from "react";
import { LuChevronRight, LuTrash2 } from "react-icons/lu";
import { DND, dragIds } from "./FileList";
import s from "./Documents.module.scss";

export default function Tree({ roots, currentId, trailIds, onOpen, onMove }) {
  const [open, setOpen] = useState(() => new Set(["root"]));
  const [dropId, setDropId] = useState(null);

  // keep the path to the current item expanded
  const trailKey = trailIds.join("/");
  useEffect(() => setOpen((o) => new Set([...o, ...trailKey.split("/")])), [trailKey]);

  const toggle = (id) =>
    setOpen((o) => {
      const n = new Set(o);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const dropProps = (id) => ({
    onDragOver: (e) => {
      if (!e.dataTransfer.types.includes(DND)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDropId(id);
    },
    onDragLeave: () => setDropId(null),
    onDrop: (e) => {
      e.preventDefault();
      e.stopPropagation();
      setDropId(null);
      const ids = dragIds(e);
      if (ids.length) onMove(ids, id);
    },
  });

  const row = (node, depth, icon) => {
    const folders = (node.children || []).filter((c) => c.isFolder);
    const isOpen = open.has(node.id);
    const cls = [s.treeRow, currentId === node.id && s.active, dropId === node.id && s.dropTarget].filter(Boolean).join(" ");
    return (
      <li key={node.id} role="none">
        <div className={cls} style={{ paddingLeft: 4 + depth * 16 }} {...dropProps(node.id)}>
          {folders.length > 0 ? (
            <button
              type="button"
              className={`${s.chevron} ${isOpen ? s.open : ""}`}
              aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.name}`}
              onClick={() => toggle(node.id)}
            >
              <LuChevronRight size={16} />
            </button>
          ) : (
            <span className={s.chevron}>{icon}</span>
          )}
          <button
            type="button"
            role="treeitem"
            aria-current={currentId === node.id ? "page" : undefined}
            aria-expanded={folders.length ? isOpen : undefined}
            className={s.treeLabel}
            onClick={() => onOpen(node.id)}
          >
            {node.name}
          </button>
        </div>
        {isOpen && folders.length > 0 && <ul role="group">{folders.map((f) => row(f, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <nav className={s.treeInner}>
      <div className={s.treeHeading}>Folders</div>
      {!roots ? (
        <div className={s.treeSkeleton} aria-hidden="true">
          {[72, 56, 64].map((w) => <span key={w} style={{ width: `${w}%` }} />)}
        </div>
      ) : (
        <>
          <ul role="tree" className={s.treeList}>{row(roots[0], 0)}</ul>
          <ul role="tree" className={`${s.treeList} ${s.treeFoot}`}>{row(roots[1], 0, <LuTrash2 size={16} />)}</ul>
        </>
      )}
    </nav>
  );
}
