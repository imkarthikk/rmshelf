// `localStorage["rmshelf.viewer"]`: the viewer's settings. Every writer merges its own keys, so the
// list page (folders column) and the viewer (zoom, theme, ...) never overwrite each other.
const KEY = "rmshelf.viewer";

export function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export function savePrefs(patch) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readPrefs(), ...patch }));
  } catch {
    // private mode: the viewer just forgets
  }
}
