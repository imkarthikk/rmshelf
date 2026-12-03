import { useEffect, useRef, useState } from "react";
import { Tablet } from "lucide-react";
import { Banner } from "../../components/ui";
import constants from "../../common/constants";
import { formatBytes } from "./FileList";
import s from "./Documents.module.scss";

const POLL_MS = 2000;
const LIST_MS = 10000;
const FADE_MS = 240;

/**
 * Polls GET /sync/progress while the tab is visible. Returns { p, leaving, said }: `p` is the last
 * active payload (kept through the fade-out), `said` the one-line screen-reader announcement.
 * Calls `refresh` every ~10 s while active and once when the import ends.
 */
export function useImportProgress(refresh) {
  const [state, setState] = useState({ p: null, leaving: false, said: "" });
  const ref = useRef(refresh);
  ref.current = refresh;

  useEffect(() => {
    let alive = true, timer = null, busy = false, active = false, misses = 0, listed = 0, fade = null;
    const visible = () => document.visibilityState === "visible";
    const tick = async () => {
      timer = null;
      if (!visible() || busy) return;
      busy = true;
      try {
        const r = await fetch(`${constants.ROOT_URL}/sync/progress`);
        const d = r.ok ? await r.json() : null;
        if (alive && d?.active) {
          misses = 0;
          clearTimeout(fade);
          if (!active) {
            active = true;
            listed = Date.now();
            setState({ p: d, leaving: false, said: "Importing from tablet" });
          } else {
            setState((x) => ({ ...x, p: d, leaving: false }));
            if (Date.now() - listed >= LIST_MS) {
              listed = Date.now();
              ref.current();
            }
          }
        } else if (alive && d && active && ++misses >= 2) {
          // two idle polls in a row: one missed poll never hides the banner
          active = false;
          setState((x) => ({ ...x, leaving: true, said: "Import from tablet finished" }));
          fade = setTimeout(() => alive && setState((x) => ({ ...x, p: null, leaving: false })), FADE_MS);
          ref.current();
        }
      } catch {
        // offline or server restart: try again on the next poll
      }
      busy = false;
      if (alive && visible()) timer = setTimeout(tick, POLL_MS);
    };
    const wake = () => {
      if (visible() && !timer && !busy) tick();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(fade);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, []);

  return state;
}

const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

/** "Importing from tablet · N documents, X MB received" with an indeterminate shimmer. */
export function ImportBanner({ p, leaving }) {
  if (!p) return null;
  return (
    <Banner
      icon={Tablet}
      aria-live="off" // the counts change every 2 s; the page announces start and end only
      className={s.import}
      data-leaving={leaving || undefined}
    >
      <strong className={s.importTitle}>Importing from tablet</strong>
      {" · "}
      <span className={s.importNums}>
        {plural(p.documents_in_tree, "document")}, {p.bytes_received ? formatBytes(p.bytes_received) : "0 KB"} received
      </span>
      <span className={s.importTrack} aria-hidden="true" />
    </Banner>
  );
}
