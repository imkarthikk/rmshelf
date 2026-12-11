import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useHistory, useLocation } from "react-router-dom";
import { toast } from "../../components/ui";
import { mutate, useSWR } from "../../lib/swr";
import constants from "../../common/constants";
import Tree from "./Tree";
import Folder from "./Folder";
import { useImportProgress, ImportBanner } from "./ImportProgress";
import { readPrefs, savePrefs } from "./viewPrefs";
import s from "./Documents.module.scss";

// pdf.js is most of this page's JS, and the list never needs it.
const File = lazy(() => import("./File"));
const refresh = () => mutate("documents");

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
  // The last list paints at once (memory, then localStorage); a fresh copy replaces it.
  const { data, error } = useSWR("documents");
  const [moved, setMoved] = useState({}); // id -> parentId, shown before the server confirms
  const imp = useImportProgress(refresh);

  // warm the viewer chunk once the list is up, so the first preview does not wait for it
  useEffect(() => {
    const t = setTimeout(() => import("./File"), 300);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (error) toast.error(`Could not load your files. ${error.message || ""}`);
  }, [error]);

  const roots = useMemo(() => {
    if (!data) return null;
    const top = [
      { id: "root", name: "All files", isFolder: true, children: data.Entries || [] },
      { id: "trash", name: "Trash", isFolder: true, children: data.Trash || [] },
    ];
    const ids = Object.keys(moved);
    if (!ids.length) return top;
    const nodes = {};
    const collect = (n) => { nodes[n.id] = n; n.children?.forEach(collect); };
    top.forEach(collect);
    const fix = (n) => !n.children ? n : {
      ...n,
      children: [...n.children.filter((c) => !(c.id in moved)), ...ids.filter((id) => moved[id] === n.id && nodes[id]).map((id) => nodes[id])].map(fix),
    };
    return top.map(fix);
  }, [data, moved]);

  // Moves show at once; the refetched list then confirms them, or puts failed ones back.
  const shift = useCallback(async (pairs, run) => {
    setMoved((m) => ({ ...m, ...Object.fromEntries(pairs) }));
    try {
      return await run();
    } finally {
      await refresh();
      setMoved((m) => {
        const n = { ...m };
        pairs.forEach(([id]) => delete n[id]);
        return n;
      });
    }
  }, []);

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

  // The viewer can fold the Folders column away for a wider page; the list always keeps it.
  const [folders, setFolders] = useState(() => readPrefs().folders !== false);
  const toggleFolders = useCallback(() => setFolders((v) => { savePrefs({ folders: !v }); return !v; }), []);
  const viewing = !results && current && !current.isFolder;
  const wide = viewing && !folders;


  const move = async (ids, parentId) => {
    const nodes = ids
      .map((id) => index[id])
      .filter((e) => e && e.parentId !== parentId && !isInside(parentId, e.node.id))
      .map((e) => e.node);
    if (!nodes.length) return;
    const where = index[parentId]?.node.name;
    try {
      await shift(nodes.map((n) => [n.id, parentId]), async () => {
        for (const n of nodes) await updateDoc(n, n.name, parentId);
      });
      toast.success(nodes.length === 1 ? `Moved “${nodes[0].name}” to ${where}` : `Moved ${nodes.length} items to ${where}`);
    } catch (e) {
      toast.error(`Could not move. ${e.message}`);
    }
  };

  return (
    <div className={`${s.page} ${wide ? s.pageWide : ""}`}>
      <aside className={s.treePanel} aria-label="Folders" inert={wide ? "" : undefined} aria-hidden={wide || undefined}>
        <Tree roots={roots} currentId={results ? null : current && !current.isFolder ? index[itemId].parentId : itemId} trailIds={trail.map((n) => n.id)} onOpen={open} onMove={move} />
      </aside>
      {results ? (
        <Folder key="search" folder={results} trail={[results]} index={index} isInside={isInside} onOpen={open} onMove={move} refresh={refresh} shift={shift} />
      ) : current && !current.isFolder ? (
        <Suspense fallback={null}>
          <File file={current} parent={trail[trail.length - 2]} onOpen={open} folders={folders} onFolders={toggleFolders} />
        </Suspense>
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
          shift={shift}
          banner={<ImportBanner {...imp} />}
        />
      )}
      <span className="visually-hidden" role="status" aria-live="polite">{imp.said}</span>
    </div>
  );
}
