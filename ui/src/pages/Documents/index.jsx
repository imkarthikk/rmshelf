import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useHistory, useLocation } from "react-router-dom";
import { toast } from "../../components/ui";
import apiservice from "../../services/api.service";
import constants from "../../common/constants";
import Tree from "./Tree";
import Folder from "./Folder";
import File from "./File";
import { useImportProgress, ImportBanner } from "./ImportProgress";
import s from "./Documents.module.scss";

// The API has no client method for PUT /documents (rename + move share it).
export function updateDoc(node, name, parentId) {
  return fetch(`${constants.ROOT_URL}/documents`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documentId: node.id, name, parentId: parentId === "root" ? "" : parentId }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || r.statusText);
  });
}

export default function Documents() {
  const { itemId = "root" } = useParams();
  const history = useHistory();
  const q = new URLSearchParams(useLocation().search).get("q")?.trim().toLowerCase() || "";
  const [roots, setRoots] = useState(null);
  const [counter, setCounter] = useState(0);
  const refresh = useCallback(() => setCounter((c) => c + 1), []);
  const imp = useImportProgress(refresh);

  useEffect(() => {
    apiservice
      .listDocument()
      .then(({ Entries, Trash }) =>
        setRoots([
          { id: "root", name: "All files", isFolder: true, children: Entries || [] },
          { id: "trash", name: "Trash", isFolder: true, children: Trash || [] },
        ])
      )
      .catch((e) => toast.error(`Could not load your files. ${e?.message || ""}`));
  }, [counter]);

  // id -> { node, parentId }, so routing, breadcrumbs and moves are plain lookups
  const index = useMemo(() => {
    const idx = {};
    const walk = (node, parentId) => {
      idx[node.id] = { node, parentId };
      (node.children || []).forEach((c) => walk(c, node.id));
    };
    (roots || []).forEach((r) => walk(r, null));
    return idx;
  }, [roots]);

  function isInside(id, ancestorId) {
    for (let p = id; p; p = index[p]?.parentId) if (p === ancestorId) return true;
    return false;
  }

  // top bar search lands on /documents?q=term: a flat list of every match under All files
  const results = useMemo(() => {
    if (!q || !roots) return null;
    const hits = Object.values(index).filter(({ node }) => node.id !== "root" && node.id !== "trash" && node.name.toLowerCase().includes(q) && isInside(node.id, "root"));
    return { id: "search", name: `Results for “${q}”`, isFolder: true, children: hits.map((h) => h.node) };
  }, [q, roots, index]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = index[itemId]?.node;
  useEffect(() => {
    if (roots && !current) {
      toast.warning("That item no longer exists.");
      history.replace("/documents");
    }
  }, [roots, current, history]);

  const trail = [];
  for (let id = itemId; index[id]; id = index[id].parentId) trail.unshift(index[id].node);

  const open = useCallback((id) => history.push(id === "root" ? "/documents" : `/documents/${id}`), [history]);


  const move = async (ids, parentId) => {
    const nodes = ids
      .map((id) => index[id])
      .filter((e) => e && e.parentId !== parentId && !isInside(parentId, e.node.id))
      .map((e) => e.node);
    if (!nodes.length) return;
    const where = index[parentId]?.node.name;
    try {
      for (const n of nodes) await updateDoc(n, n.name, parentId);
      toast.success(nodes.length === 1 ? `Moved “${nodes[0].name}” to ${where}` : `Moved ${nodes.length} items to ${where}`);
    } catch (e) {
      toast.error(`Could not move. ${e.message}`);
    }
    refresh();
  };

  return (
    <div className={s.page}>
      <aside className={s.treePanel} aria-label="Folders">
        <Tree roots={roots} currentId={results ? null : current && !current.isFolder ? index[itemId].parentId : itemId} trailIds={trail.map((n) => n.id)} onOpen={open} onMove={move} />
      </aside>
      {results ? (
        <Folder key="search" folder={results} trail={[results]} index={index} isInside={isInside} onOpen={open} onMove={move} refresh={refresh} />
      ) : current && !current.isFolder ? (
        <File file={current} parent={trail[trail.length - 2]} onOpen={open} />
      ) : (
        <Folder
          key={current?.id}
          folder={current}
          trail={trail}
          loading={!roots}
          index={index}
          isInside={isInside}
          onOpen={open}
          onMove={move}
          refresh={refresh}
          banner={<ImportBanner {...imp} />}
        />
      )}
      <span className="visually-hidden" role="status" aria-live="polite">{imp.said}</span>
    </div>
  );
}
