import { useEffect, useReducer } from "react";
import constants from "../common/constants";

// Stale-while-revalidate for GET /ui/api/<key>: cached data paints at once, a fresh copy
// replaces it. Entries persist per user in localStorage so a new tab is instant too.
const cache = new Map(); // key -> { data?, error?, at }
const inflight = new Map(); // key -> Promise
const subs = new Map(); // key -> Set<rerender>
const PREFIX = "rmshelf:swr:";

function ns() {
  try {
    const u = JSON.parse(localStorage.getItem("currentUser"));
    return u && `${PREFIX}${u.UserID || u.Email}:`;
  } catch { return null; }
}

// Member list and audit log go to sessionStorage: they are gone when the tab closes (shared computers).
const store = (key) => (/^(users|audit)/.test(key) ? sessionStorage : localStorage);

export function peek(key) {
  if (!cache.has(key)) {
    try {
      const raw = ns() && store(key).getItem(ns() + key);
      if (raw) cache.set(key, { data: JSON.parse(raw), at: 0 });
    } catch { /* storage blocked or bad JSON: fetch fresh */ }
  }
  return cache.get(key);
}

function put(key, entry) {
  cache.set(key, entry);
  const n = ns();
  if (n && "data" in entry) try { store(key).setItem(n + key, JSON.stringify(entry.data)); } catch { /* full or blocked: memory only */ }
  subs.get(key)?.forEach((f) => f());
}

// Fetch `key` unless a copy younger than `maxAge` ms exists. Dedupes requests in flight.
export function revalidate(key, maxAge = 0) {
  const e = peek(key);
  if (e && "data" in e && Date.now() - e.at < maxAge) return Promise.resolve(e.data);
  if (inflight.has(key)) return inflight.get(key);
  const p = fetch(`${constants.ROOT_URL}/${key}`)
    .then(async (r) => {
      if (r.status === 401) {
        clear();
        localStorage.removeItem("currentUser");
        localStorage.removeItem("authToken");
        window.location.replace("/");
      }
      const d = await r.json().catch(() => null);
      if (!r.ok) throw Object.assign(new Error(d?.error || `Something went wrong (${r.status}). Try again.`), { status: r.status });
      put(key, { data: d, at: Date.now() });
      return d;
    })
    .catch((error) => { put(key, { ...peek(key), error, at: Date.now() }); throw error; })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export const prefetch = (key) => revalidate(key, 10e3).catch(() => {});

// After a write: refetch every cached key that starts with `prefix`.
export function mutate(prefix) {
  return Promise.all([...cache.keys()].filter((k) => k.startsWith(prefix)).map((k) => revalidate(k).catch(() => {})));
}

// Logout and 401: drop every user's cached responses.
export function clear() {
  cache.clear();
  try {
    for (let i = localStorage.length; i--;) {
      const k = localStorage.key(i);
      if (k.startsWith(PREFIX) || k.startsWith("rmshelf:home:")) localStorage.removeItem(k);
    }
    for (let i = sessionStorage.length; i--;) {
      const k = sessionStorage.key(i);
      if (k.startsWith(PREFIX)) sessionStorage.removeItem(k);
    }
  } catch { /* storage blocked: nothing persisted */ }
}

let lastFocus = 0;
window.addEventListener("focus", () => {
  if (Date.now() - lastFocus < 5e3) return;
  lastFocus = Date.now();
  subs.forEach((set, key) => set.size && prefetch(key));
});

// `key` null = idle. `loading` is true only when nothing (not even stale data) can paint.
export function useSWR(key) {
  const [, rerender] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    if (!key) return undefined;
    if (!subs.has(key)) subs.set(key, new Set());
    subs.get(key).add(rerender);
    revalidate(key, 2e3).catch(() => {});
    return () => subs.get(key).delete(rerender);
  }, [key]);
  const e = key ? peek(key) : undefined;
  return { data: e?.data, error: e?.data === undefined ? e?.error : undefined, loading: !!key && !e, mutate: () => revalidate(key).catch(() => {}) };
}
