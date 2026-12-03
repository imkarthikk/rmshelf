import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { PanelLeft, Search } from "lucide-react";
import { toast } from "react-toastify";
import apiservice from "../../services/api.service";
import { logout } from "../../common/actions";
import { useAuthState } from "../../common/useAuthContext";
import { ACCEPT, uploadFilesInBatches } from "../../pages/Documents/Upload";
import PasscodeResets from "../PasscodeResets";
import CommandPalette from "./CommandPalette";
import Logo from "./Logo";
import Sidebar from "./Sidebar";
import { isAdminUser } from "./nav";
import { startPrefetch } from "../../lib/prefetch";
import s from "./Shell.module.scss";

const ACCEPT_ATTR = [...Object.keys(ACCEPT), ".rmdoc", ".epub", ".pdf"].join(",");
const RAIL_KEY = "rmshelf:sidebar-collapsed";
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// Upload goes to the open folder on Files, else to All files.
async function uploadTarget(pathname) {
  const id = pathname.match(/^\/documents\/([^/]+)/)?.[1];
  if (!id) return { id: "root", name: "All files" };
  const { Entries } = await apiservice.listDocument();
  const find = (list) => {
    for (const e of list || []) {
      if (e.id === id) return e;
      const hit = e.isFolder && find(e.children);
      if (hit) return hit;
    }
  };
  const node = find(Entries);
  return node?.isFolder ? { id: node.id, name: node.name } : { id: "root", name: "All files" };
}

export default function AppShell({ children }) {
  const { state: { user }, dispatch } = useAuthState();
  const { pathname } = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [version, setVersion] = useState(0);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(RAIL_KEY) === "1"; } catch { return false; }
  });
  const toggleRail = () => setCollapsed((v) => !v);
  const picker = useRef(null);

  useEffect(() => setDrawer(false), [pathname]);
  const admin = isAdminUser(user);
  useEffect(() => startPrefetch(admin), [admin]);
  useEffect(() => {
    try { localStorage.setItem(RAIL_KEY, collapsed ? "1" : "0"); } catch { /* storage blocked: lasts this visit */ }
  }, [collapsed]);

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === "k") {
        e.preventDefault();
        setDrawer(false);
        setPalette((v) => !v);
      } else if (k === "b") {
        e.preventDefault();
        setCollapsed((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const upload = async (files) => {
    if (!files.length) return;
    const work = uploadTarget(pathname).then(async (to) => {
      const done = await uploadFilesInBatches(files, to.id);
      // remount Files so the list shows the new items
      if (pathname.startsWith("/documents")) setVersion((v) => v + 1);
      return { done, to };
    });
    toast.promise(work, {
      pending: `Uploading ${plural(files.length, "file")}…`,
      success: { render: ({ data }) => (data.done ? `Uploaded ${plural(files.length, "file")} to ${data.to.name}.` : "Upload stopped.") },
      error: { render: ({ data }) => `Upload failed. ${data?.message || "Check your connection and try again."}` },
    });
  };

  const onLogout = () => logout(dispatch);
  const openSearch = () => {
    setDrawer(false);
    setPalette(true);
  };
  const sidebarProps = { user, onSearch: openSearch, onUpload: () => picker.current?.click(), onLogout };

  return (
    <Tooltip.Provider delayDuration={0}>
      <div className={s.app} data-app-shell="">
        <a className={s.skip} href="#main-content">Skip to main content</a>
        <aside className={s.aside} aria-label="Sidebar" data-collapsed={collapsed || undefined}>
          <Sidebar {...sidebarProps} collapsed={collapsed} onToggle={toggleRail} />
        </aside>

        <main id="main-content" className={s.main} tabIndex={-1}>
          <div className={s.panel}>
            <Dialog.Root open={drawer} onOpenChange={setDrawer}>
              <div className={s.mobileBar}>
                <Dialog.Trigger className={s.iconBtn} aria-label="Open menu">
                  <PanelLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                </Dialog.Trigger>
                <span className={s.mobileBrand}><Logo className={s.logo} /> rM Shelf</span>
                <button type="button" className={s.iconBtn} onClick={openSearch} aria-label="Search">
                  <Search size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
              <Dialog.Portal>
                <Dialog.Overlay className={s.overlay} />
                <Dialog.Content className={s.sheet} aria-describedby={undefined}>
                  <Dialog.Title className={s.srOnly}>Menu</Dialog.Title>
                  <Sidebar {...sidebarProps} />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <PasscodeResets />
            <div className={s.content} key={version}>{children}</div>
          </div>
        </main>

        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={ACCEPT_ATTR}
          onChange={(e) => {
            upload([...e.target.files]);
            e.target.value = "";
          }}
        />
        <CommandPalette open={palette} onOpenChange={setPalette} isAdmin={isAdminUser(user)} />
      </div>
    </Tooltip.Provider>
  );
}
