// Toast (§3.15): one blurred pill, top center. Newest replaces the one before (back toasts are hidden).
// Same call shape as react-toastify, so pages switch by changing the import only:
//   toast.success("Moved to Trash.", { action: { label: "Undo", onClick } })
//   toast.promise(p, { pending: "Uploading…", success: "Uploaded.", error: { render: ({ data }) => data.message } })
// The host mounts itself on the first call: no <Toaster/> needed in App.
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { CircleCheck, CircleAlert, TriangleAlert, Info } from "lucide-react";
import { Spinner } from "./Button";
import { cn } from "../../lib/cn";
import s from "./ui.module.scss";

const DURATION = { success: 4000, info: 4000, warning: 6000, error: 6000, default: 4000 };
const ICON = { success: CircleCheck, error: CircleAlert, warning: TriangleAlert, info: Info };

let current = null; // { id, type, message, action, leaving }
let seq = 0;
let timer;
const subs = new Set();
const emit = () => subs.forEach((f) => f());

export function getToast() { return current; }

export function dismiss(id) {
  if (!current || (id !== undefined && current.id !== id)) return;
  clearTimeout(timer);
  const gone = current.id;
  current = { ...current, leaving: true };
  emit();
  setTimeout(() => { if (current?.id === gone) { current = null; emit(); } }, 180);
}

let mounted = false;
function mount() {
  if (mounted || typeof document === "undefined") return;
  mounted = true;
  const el = document.createElement("div");
  document.body.appendChild(el);
  createRoot(el).render(<Toaster />);
}

function show(type, message, opts = {}) {
  mount();
  clearTimeout(timer);
  const id = opts.toastId ?? ++seq;
  current = { id, type, message, action: opts.action };
  emit();
  const ms = opts.autoClose ?? (type === "loading" ? false : DURATION[type]);
  if (ms) timer = setTimeout(() => dismiss(id), ms);
  return id;
}

const text = (m, data) => (typeof m === "function" ? m({ data }) : m?.render ? (typeof m.render === "function" ? m.render({ data }) : m.render) : m);

export const toast = Object.assign((message, opts) => show("default", message, opts), {
  success: (m, o) => show("success", m, o),
  error: (m, o) => show("error", m, o),
  warning: (m, o) => show("warning", m, o),
  warn: (m, o) => show("warning", m, o),
  info: (m, o) => show("info", m, o),
  dismiss,
  /** Shows `pending` until the promise settles, then success or error. Returns the promise. */
  promise(promise, { pending, success, error } = {}) {
    const id = pending ? show("loading", text(pending)) : undefined;
    const p = typeof promise === "function" ? promise() : promise;
    p.then(
      (data) => (success ? show("success", text(success, data), { toastId: id }) : dismiss(id)),
      (err) => (error ? show("error", text(error, err), { toastId: id }) : dismiss(id)),
    );
    return p;
  },
});

const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

export function Toaster() {
  const t = useSyncExternalStore(subscribe, getToast);
  const Icon = t && (t.type === "loading" ? Spinner : ICON[t.type]);
  return (
    <div className={s.toaster} role="status" aria-live="polite">
      {t && (
        <div
          key={t.id + t.type}
          className={cn(s.toast, s[`toast-${t.type}`])}
          data-leaving={t.leaving || undefined}
          onMouseEnter={() => clearTimeout(timer)}
          onMouseLeave={() => !t.leaving && t.type !== "loading" && (timer = setTimeout(() => dismiss(t.id), 2000))}
        >
          {Icon && <span className={s.toastIcon}><Icon strokeWidth={1.75} aria-hidden="true" /></span>}
          <span className={s.toastTitle} title={typeof t.message === "string" ? t.message : undefined}>{t.message}</span>
          {t.action && (
            <button type="button" className={s.toastAction} onClick={() => { t.action.onClick?.(); dismiss(t.id); }}>
              {t.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
