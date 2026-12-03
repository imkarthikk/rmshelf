import { useRef, useState } from "react";
import { LuActivity, LuRefreshCw } from "react-icons/lu";

import { useSWR } from "../../lib/swr";
import EmptyState from "../../components/EmptyState";
import { EmptyListArt } from "../../components/illustrations";
import s from "../Integrations/settings.module.scss";
import a from "./Activity.module.scss";

const LABELS = {
  "login.success": "Signed in",
  "login.failure": "Sign-in failed",
  "user.created": "User created",
  "device.paired": "Device paired",
  "device.removed": "Device removed",
  "document.deleted": "Document deleted",
  "2fa.enabled": "2FA on",
  "2fa.disabled": "2FA off",
  "2fa.failure": "2FA failed",
  "storage.tested": "Storage tested",
  "storage.configured": "Storage saved",
  "storage.migration.started": "Storage move started",
  "storage.migration.finished": "Storage move finished",
  "storage.migration.failed": "Storage move failed",
  "storage.migration.cancelled": "Storage move cancelled",
  "storage.switched": "Storage switched",
  "server.restart": "Server restart",
};
const failed = (x) => x.event.endsWith(".failure") || x.event === "storage.migration.failed" || (x.event === "storage.tested" && x.detail.startsWith("failed"));
const STEP = 100;
const MAX = 500;

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const UNITS = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
function ago(iso) {
  const secs = (new Date(iso) - Date.now()) / 1000;
  if (Math.abs(secs) < 45) return "just now";
  const [unit, n] = UNITS.find(([, n]) => Math.abs(secs) >= n) || UNITS[UNITS.length - 1];
  return rtf.format(Math.round(secs / n), unit);
}
const exact = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });

export default function Activity() {
  const [limit, setLimit] = useState(STEP);
  const res = useSWR(`audit?limit=${limit}`);
  // "Load more" keeps the shown rows until the longer list arrives.
  const prev = useRef();
  if (res.data) prev.current = res.data;
  const data = res.data ?? prev.current;
  const error = !data && res.error;
  const loading = !data && res.loading;

  const cols = (
    <div className={`${s.colHead} ${a.cols}`}>
      <span>Event</span><span>User</span><span className={a.ipCell}>IP</span><span className={a.when}>When</span>
    </div>
  );
  const head = (
    <>
      <header className={s.head}>
        <h1>Activity</h1>
        <button type="button" className="btn btn-ghost btn-icon" onClick={res.mutate} title="Refresh" aria-label="Refresh activity">
          <LuRefreshCw size={18} />
        </button>
      </header>
      <p className={s.lede}>Sign-ins, tablets, deletions, users and storage changes. Kept for 180 days.</p>
    </>
  );

  if (loading) {
    return (
      <>
        {head}
        {cols}
        <ul className={s.list} style={{ borderTop: 0 }} aria-busy="true" aria-label="Loading activity">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className={a.row}>
              <span className={a.bone} style={{ width: 96 }} />
              <span className={a.bone} style={{ width: `${40 + ((i * 17) % 35)}%` }} />
              <span className={`${a.bone} ${a.ipCell}`} style={{ width: 72 }} />
              <span className={`${a.bone} ${a.when}`} style={{ width: 64, padding: 0, justifySelf: "end" }} />
            </li>
          ))}
        </ul>
      </>
    );
  }

  if (error || !Array.isArray(data)) {
    return (
      <>
        {head}
        <div className={s.formError} role="alert">
          Could not load activity{error?.status ? ` (error ${error.status})` : ""}. Try Refresh.
        </div>
      </>
    );
  }

  if (!data.length) {
    return (
      <>
        {head}
        <EmptyState icon={<EmptyListArt icon={<LuActivity size={18} />} />} title="No activity yet." body="Sign-ins, paired tablets and deletions show up here." />
      </>
    );
  }

  return (
    <>
      {head}
      {cols}
      <ul className={s.list} style={{ borderTop: 0 }}>
        {data.map((x) => (
          <li key={x.id} className={a.row}>
            <span>
              <span className={`${s.pill} ${failed(x) ? a.fail : ""}`}>{LABELS[x.event] || x.event}</span>
            </span>
            <span className={s.text}>
              <span className={a.user} title={x.user}>{x.user || "—"}</span>
              {x.detail && <span className={s.sub} title={x.detail}>{x.detail}</span>}
              <span className={`${s.sub} ${a.ipInline}`}>{x.ip}</span>
            </span>
            <span className={`${a.mono} ${a.ipCell}`} title={x.ip}>{x.ip}</span>
            <time className={`${a.mono} ${a.when}`} dateTime={x.at} title={exact(x.at)}>{ago(x.at)}</time>
          </li>
        ))}
      </ul>
      <div className={a.foot}>
        <span className={s.count}>
          {data.length === limit ? `Latest ${limit}` : data.length} {data.length === 1 ? "entry" : "entries"}
        </span>
        {data.length === limit && limit < MAX && (
          <button type="button" className={`btn btn-secondary ${a.more}`} onClick={() => setLimit((l) => Math.min(l + STEP, MAX))}>
            Load more
          </button>
        )}
      </div>
    </>
  );
}
