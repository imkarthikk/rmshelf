import { prefetch } from "./swr";

// Route prefix -> its lazy chunk (same modules App.jsx lazy-loads, so Vite shares the chunk) and its API keys.
const Admin = () => import("../pages/Admin");
const Settings = () => import("../pages/Settings");
const Connect = () => import("../pages/Connect");
const ROUTES = [
  ["/admin/activity", Admin, ["audit?limit=100"]],
  ["/admin/health", Admin, ["stats"]],
  ["/admin", Admin, ["users"]],
  ["/settings/storage", Settings, ["storage"]],
  ["/settings/integrations", Settings, ["integrations"]],
  ["/settings", Settings, ["2fa"]],
  ["/documents", () => import("../pages/Documents"), []],
  ["/connect", Connect, []], // no data: /newcode mints a one-time code
  ["/pair", Connect, []],
  ["/screenshare", () => import("../pages/ScreenShare"), []],
  ["/", null, ["documents", "stats"]],
];

export function prefetchRoute(path) {
  const hit = ROUTES.find(([p]) => path === p || (p !== "/" && path.startsWith(`${p}/`)));
  if (!hit) return;
  hit[1]?.().catch(() => {}); // a failed chunk load retries on the real navigation
  hit[2].forEach(prefetch);
}

const onIntent = (e) => {
  const href = e.target.closest?.("a[href^='/']")?.getAttribute("href");
  if (href) prefetchRoute(href);
};

// Hover, focus or touch on any in-app link warms its route; after first paint, idle time warms the likely next ones.
export function startPrefetch(isAdmin) {
  const evs = ["mouseover", "focusin", "touchstart"];
  evs.forEach((t) => document.addEventListener(t, onIntent, { passive: true }));
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1000));
  const id = idle(() => ["/", "/documents", "/settings", "/settings/integrations", ...(isAdmin ? ["/admin", "/admin/health", "/admin/activity"] : [])].forEach(prefetchRoute));
  return () => {
    evs.forEach((t) => document.removeEventListener(t, onIntent));
    (window.cancelIdleCallback || clearTimeout)(id);
  };
}
