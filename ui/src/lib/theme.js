// Theme: light, dark or system. `.dark` on <html>, choice in localStorage.theme.
// The no-flash script in index.html applies the same rule before first paint.
import { useSyncExternalStore } from "react";

export const THEMES = ["light", "dark", "system"];
const KEY = "theme";
const mq = () => window.matchMedia("(prefers-color-scheme: dark)");
const subs = new Set();

function read() {
  try {
    const v = localStorage.getItem(KEY);
    return THEMES.includes(v) ? v : "system";
  } catch {
    return "system";
  }
}

let current = read();

export const resolveTheme = (t = current) => (t === "system" ? (mq().matches ? "dark" : "light") : t);

function apply() {
  const dark = resolveTheme() === "dark";
  document.documentElement.classList.toggle("dark", dark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? "#0f0f0f" : "#ffffff";
}

// Circular reveal from (x, y) via View Transitions (§4). Skipped on reduced motion or no support.
function reveal(origin, fn) {
  if (!origin || !document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return fn();
  const { x, y } = origin;
  const t = document.startViewTransition(fn);
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  t.ready.then(() =>
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)", pseudoElement: "::view-transition-new(root)" },
    ),
  ).catch(() => {});
}

/** Set the theme. `origin` ({x, y} or a click event: the target's center) starts the circular reveal there. */
export function setTheme(theme, origin) {
  if (!THEMES.includes(theme)) return;
  const changes = resolveTheme(theme) !== resolveTheme();
  current = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* storage blocked: still applies for this page */ }
  const el = origin?.currentTarget;
  const box = el?.getBoundingClientRect?.();
  const pt = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : origin;
  if (changes) reveal(pt, apply);
  subs.forEach((f) => f());
}

function subscribe(f) {
  subs.add(f);
  const m = mq();
  const onOs = () => { if (current === "system") { apply(); f(); } };
  m.addEventListener("change", onOs);
  return () => { subs.delete(f); m.removeEventListener("change", onOs); };
}

/** [theme, setTheme, resolved]. Every consumer stays in sync. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current);
  return [theme, setTheme, resolveTheme(theme)];
}
