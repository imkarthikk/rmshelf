import { useEffect, useRef, useState } from "react";
import { Link, useHistory } from "react-router-dom";
import moment from "moment";
import { toast } from "react-toastify";
import { LuUpload, LuTablet } from "react-icons/lu";
import apiservice from "../../services/api.service";
import { useAuthState } from "../../common/useAuthContext";
import FileTypeIcon from "../../components/FileTypeIcon";
import EmptyState from "../../components/EmptyState";
import { TabletIllustration } from "../../components/illustrations";
import s from "./Home.module.scss";

const TYPES = ["pdf", "epub", "notebook"];
const WEEKS = 12;
const WEEK_MS = 7 * 864e5;
const KINDS = [
  { key: "notebook", label: "Notebooks", color: "var(--blue)" },
  { key: "pdf", label: "PDFs", color: "var(--folder)" },
  { key: "epub", label: "ePubs", color: "var(--lime)" },
  { key: "other", label: "Other", color: "var(--line)" },
];

// The API's `type` is only reliable for tablet docs; web uploads carry their name there.
function kind(d) {
  if (TYPES.includes(d.type)) return d.type;
  const ext = /\.(pdf|epub)$/i.exec(d.name || "");
  return ext ? ext[1].toLowerCase() : "other";
}

// One pass over the tree: recent files (with their folder name) plus the Home stats.
function summarize(entries) {
  const files = [];
  let folders = 0;
  let last = 0;
  const walk = (list, folder) =>
    (list || []).forEach((e) => {
      last = Math.max(last, Date.parse(e.lastModified) || 0);
      if (e.isFolder) { folders += 1; walk(e.children, e.name); } else files.push({ ...e, folder });
    });
  walk(entries, null);

  const thisWeek = moment().startOf("week").valueOf();
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({ start: thisWeek - (WEEKS - 1 - i) * WEEK_MS, count: 0 }));
  const kinds = { notebook: 0, pdf: 0, epub: 0, other: 0 };
  let bytes = 0;
  files.forEach((f) => {
    bytes += f.size || 0;
    kinds[kind(f)] += 1;
    const t = Date.parse(f.lastModified);
    const ago = t >= thisWeek ? 0 : Math.floor((thisWeek - t) / WEEK_MS) + 1;
    if (ago < WEEKS) weeks[WEEKS - 1 - ago].count += 1;
  });

  const recent = files.sort((a, b) => Date.parse(b.lastModified) - Date.parse(a.lastModified)).slice(0, 6);
  return { recent, files: files.length, folders, bytes, last, weeks, kinds };
}

export function size(bytes) {
  if (bytes >= 1e9) return [(bytes / 1e9).toFixed(1), "GB"];
  if (bytes >= 1e6) return [(bytes / 1e6).toFixed(bytes >= 1e8 ? 0 : 1), "MB"];
  return [Math.max(bytes / 1e3, bytes ? 0.1 : 0).toFixed(bytes >= 1e5 ? 0 : 1), "KB"];
}

function ago(ms) {
  const m = (Date.now() - ms) / 6e4;
  if (m < 1) return ["Just now"];
  if (m < 60) return [Math.floor(m), "min ago"];
  if (m < 1440) return [Math.floor(m / 60), "h ago"];
  if (m < 43200) return [Math.floor(m / 1440), Math.floor(m / 1440) === 1 ? "day ago" : "days ago"];
  return [moment(ms).format("MMM D")];
}

function uptime(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

function Server({ stats }) {
  return (
    <section className={`${s.card} ${s.server}`} aria-labelledby="server-h">
      <h2 id="server-h"><i aria-hidden="true" />Server</h2>
      <dl>
        <div><dt>Version</dt><dd>{stats.version}</dd></div>
        <div><dt>Uptime</dt><dd>{uptime(stats.uptimeSeconds)}</dd></div>
        <div><dt>Devices paired</dt><dd>{stats.devices}</dd></div>
      </dl>
      {/* `tablets` is admin-only, so it doubles as the admin check */}
      {stats.tablets && <Link to="/admin/health" className={s.all}>View health</Link>}
    </section>
  );
}

function Tile({ label, value, title }) {
  return (
    <div className={s.tile} title={title}>
      <span className={s.tileLabel}>{label}</span>
      <span className={s.tileValue}>{value[0]}{value[1] && <small>{value[1]}</small>}</span>
    </div>
  );
}

function Activity({ weeks, kinds, files }) {
  const max = Math.max(...weeks.map((w) => w.count), 1);
  const total = weeks.reduce((n, w) => n + w.count, 0);
  const slot = 100 / WEEKS;
  const H = 112;
  return (
    <section className={s.card} aria-labelledby="activity-h">
      <div className={s.head}>
        <h2 id="activity-h">Activity</h2>
        <span className={s.meta}>{total} {total === 1 ? "change" : "changes"} in {WEEKS} weeks</span>
      </div>
      <svg className={s.chart} width="100%" height={H} role="img" aria-label={`Documents modified per week, last ${WEEKS} weeks`}>
        {weeks.map((w, i) => {
          const h = w.count ? Math.max(4, (w.count / max) * (H - 8)) : 2;
          const label = `${i === WEEKS - 1 ? "This week" : `Week of ${moment(w.start).format("MMM D")}`}: ${w.count} ${w.count === 1 ? "document" : "documents"}`;
          return (
            <g key={w.start} className={i === WEEKS - 1 ? s.now : undefined}>
              <title>{label}</title>
              <rect x={`${i * slot}%`} width={`${slot}%`} y="0" height={H} fill="transparent" />
              <rect x={`${i * slot + slot * 0.18}%`} width={`${slot * 0.64}%`} y={H - h} height={h} rx="3" className={s.bar} />
            </g>
          );
        })}
      </svg>
      <div className={s.axis} aria-hidden="true">
        <span>{moment(weeks[0].start).format("MMM D")}</span>
        <span>This week</span>
      </div>

      <div className={s.types}>
        <div className={s.stack} role="img" aria-label={KINDS.map((k) => `${k.label}: ${kinds[k.key]}`).join(", ")}>
          {KINDS.filter((k) => kinds[k.key]).map((k) => (
            <span key={k.key} style={{ flexGrow: kinds[k.key], background: k.color }} />
          ))}
        </div>
        <ul className={s.legend}>
          {KINDS.filter((k) => kinds[k.key]).map((k) => (
            <li key={k.key}>
              <i style={{ background: k.color }} />
              {k.label}
              <b>{kinds[k.key]}</b>
              <span>{Math.round((kinds[k.key] / files) * 100)}%</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function Home() {
  const { state: { user } } = useAuthState();
  const history = useHistory();
  const fileInput = useRef(null);
  const cacheKey = `rmshelf:home:${user.UserID || user.Email}`;
  // Last visit's numbers paint at once; fresh ones replace them when they arrive.
  const [data, setData] = useState(() => {
    try { return JSON.parse(localStorage.getItem(cacheKey)); } catch { return null; }
  });
  const [error, setError] = useState(false);
  const [uploading, setUploading] = useState(false);

  const load = () => {
    setError(false);
    // Stats are optional: older servers have no /stats, so fall back to the document tree.
    Promise.all([apiservice.listDocument(), apiservice.stats().catch(() => null)])
      .then(([r, server]) => {
        const d = { ...summarize(r.Entries), server };
        setData(d);
        try { localStorage.setItem(cacheKey, JSON.stringify(d)); } catch { /* storage full or blocked */ }
      })
      .catch(() => setError(true));
  };
  useEffect(load, []);

  const upload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setUploading(true);
    try {
      await apiservice.upload("root", files);
      toast.success(files.length === 1 ? `Uploaded ${files[0].name}` : `Uploaded ${files.length} files`);
      load();
    } catch (err) {
      toast.error(`Upload failed: ${err.message}`);
    } finally {
      setUploading(false);
    }
  };

  const handle = (user.Email || user.UserID || "").split("@")[0];
  const name = handle.charAt(0).toUpperCase() + handle.slice(1);
  const server = data?.server;
  const empty = data && data.files === 0 && !server?.lastSync;
  const synced = server ? (server.lastSync ? Date.parse(server.lastSync) : 0) : data?.last;

  return (
    <div className={s.page}>
      <h1 className={s.title}>{greeting()}{name && `, ${name}`}</h1>

      <div className={s.quick}>
        <button type="button" className={`btn ${empty ? "btn-secondary" : "btn-primary"}`} disabled={uploading} onClick={() => fileInput.current.click()}>
          {uploading ? <span className="spinner-border spinner-border-sm" aria-hidden="true" /> : <LuUpload size={18} strokeWidth={1.5} />}
          {uploading ? "Uploading…" : "Upload"}
        </button>
        {!empty && (
          <Link to="/connect" className="btn btn-secondary">
            <LuTablet size={18} strokeWidth={1.5} />Pair tablet
          </Link>
        )}
        <input ref={fileInput} type="file" hidden multiple accept=".pdf,.epub,.rmdoc,.zip" onChange={upload} />
      </div>

      {!error && data === null && (
        <div className={s.stats} aria-busy="true" aria-label="Loading stats">
          <div className={s.tiles}>
            {Array.from({ length: 4 }, (_, i) => <div key={i} className={`${s.tile} ${s.tileSkeleton}`}><span /><span /></div>)}
          </div>
          <div className={`${s.card} ${s.cardSkeleton}`} />
        </div>
      )}
      {!error && empty && (
        <div className={s.stats}>
          <div className={`${s.card} ${s.welcome}`}>
            <EmptyState
              icon={<TabletIllustration />}
              title="Nothing synced yet"
              body="Pair your tablet."
              action={<Link to="/connect" className="btn btn-primary"><LuTablet size={18} strokeWidth={1.5} />Pair tablet</Link>}
            />
          </div>
          {server && <Server stats={server} />}
        </div>
      )}
      {!error && data && data.files > 0 && (
        <div className={s.stats}>
          <div className={s.tiles}>
            <Tile label="Documents" value={[data.files.toLocaleString()]} />
            <Tile label="Folders" value={[data.folders.toLocaleString()]} />
            <Tile label="Storage used" value={size(server ? server.storageBytes : data.bytes)} />
            <Tile label="Last synced" value={synced ? ago(synced) : ["Not yet"]} title={synced ? moment(synced).format("LLL") : undefined} />
          </div>
          <Activity weeks={data.weeks} kinds={data.kinds} files={data.files} />
          {server && <Server stats={server} />}
        </div>
      )}

      {!empty && <section className={s.section} aria-labelledby="recent-h">
        <div className={s.head}>
          <h2 id="recent-h">Recent</h2>
          {data && data.recent.length > 0 && <Link to="/documents" className={s.all}>View all files</Link>}
        </div>

        {error ? (
          <div className={s.error}>
            <span>Could not load your files.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={load}>Try again</button>
          </div>
        ) : data === null ? (
          <ul className={s.list} aria-busy="true" aria-label="Loading recent files">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className={s.skeleton}><span /><span /><span /></li>
            ))}
          </ul>
        ) : data.recent.length === 0 ? (
          <EmptyState
            icon={<FileTypeIcon type="pdf" size={56} />}
            title="No files yet"
            body="Upload a PDF or EPUB, or pair your reMarkable to sync notebooks here."
            action={<button type="button" className="btn btn-primary" onClick={() => fileInput.current.click()}><LuUpload size={18} strokeWidth={1.5} />Upload</button>}
          />
        ) : (
          <ul className={s.list}>
            {data.recent.map((d) => (
              <li key={d.id}>
                <button type="button" className={s.row} onClick={() => history.push(`/documents/${d.id}`)}>
                  <FileTypeIcon type={TYPES.includes(d.type) ? d.type : "unknown"} size={32} />
                  <span className={s.name}>
                    <span>{d.name}</span>
                    <span className={s.where}>{d.folder || "My files"}</span>
                  </span>
                  <time className={s.time} dateTime={d.lastModified} title={moment(d.lastModified).format("LLL")}>
                    {moment(d.lastModified).fromNow()}
                  </time>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>}
    </div>
  );
}
