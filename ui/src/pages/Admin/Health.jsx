import { useState } from "react";
import { Link } from "react-router-dom";
import { LuRefreshCw, LuTablet } from "react-icons/lu";

import useFetch from "../../hooks/useFetch";
import EmptyState from "../../components/EmptyState";
import { EmptyListArt } from "../../components/illustrations";
import { size } from "../Home";
import { ImportBanner, useImportProgress } from "../Documents/ImportProgress";
import s from "../Integrations/settings.module.scss";
import home from "../Home/Home.module.scss";
import h from "./Health.module.scss";

// Tile form of "x ago", matching the Home "Last synced" tile: [number, unit].
function ago(iso) {
  const m = (Date.now() - Date.parse(iso)) / 6e4;
  if (m < 1) return ["Just now"];
  if (m < 60) return [Math.floor(m), "min ago"];
  if (m < 1440) return [Math.floor(m / 60), "h ago"];
  if (m < 43200) return [Math.floor(m / 1440), m < 2880 ? "day ago" : "days ago"];
  return [day(iso)];
}
const exact = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

function Tile({ label, value, title }) {
  const [n, unit] = value;
  return (
    <div className={home.tile} title={title}>
      <span className={home.tileLabel}>{label}</span>
      <span className={home.tileValue}>{n}{unit && <small>{unit}</small>}</span>
    </div>
  );
}

export default function Health() {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const { data, error, loading } = useFetch("stats", tick);
  const sync = useImportProgress(refresh);

  const head = (
    <>
      <header className={s.head}>
        <h1>Health</h1>
        <button type="button" className="btn btn-ghost btn-icon" onClick={refresh} title="Refresh" aria-label="Refresh health">
          <LuRefreshCw size={18} />
        </button>
      </header>
      <p className={s.lede}>Your paired tablets, sync activity and where the storage goes.</p>
      <ImportBanner {...sync} />
    </>
  );

  if (loading && !data) {
    return (
      <>
        {head}
        <div className={home.stats} aria-busy="true" aria-label="Loading health">
          <div className={home.tiles}>
            {Array.from({ length: 4 }, (_, i) => <div key={i} className={`${home.tile} ${home.tileSkeleton}`}><span /><span /></div>)}
          </div>
          <div className={`${home.card} ${home.cardSkeleton}`} />
        </div>
      </>
    );
  }

  if (error || !data?.tablets) {
    return (
      <>
        {head}
        <div className={s.formError} role="alert">
          Could not load health{error?.status ? ` (error ${error.status})` : ""}. Try Refresh.
        </div>
      </>
    );
  }

  const last = data.lastTabletActivity;
  const folders = data.foldersBytes;
  const max = Math.max(...folders.map((f) => f.bytes), 1);

  return (
    <>
      {head}
      <div className={home.stats}>
        <div className={home.tiles}>
          <Tile label="Documents" value={[data.documents.toLocaleString()]} />
          <Tile label="Folders" value={[data.folders.toLocaleString()]} />
          <Tile label="Storage used" value={size(data.storageBytes)} title={`${data.blobCount.toLocaleString()} files on disk`} />
          <Tile label="Last tablet activity" value={last ? ago(last) : ["Never"]} title={last ? exact(last) : undefined} />
        </div>

        <section className={home.card} aria-labelledby="tablets-h">
          <div className={home.head}>
            <h2 id="tablets-h">Paired tablets</h2>
            <span className={home.meta}>{data.tablets.length}</span>
          </div>
          {data.tablets.length ? (
            <ul className={h.tablets}>
              {data.tablets.map((t, i) => (
                <li key={i}>
                  <LuTablet size={18} strokeWidth={1.5} aria-hidden="true" />
                  <span className={h.name}>{t.description || "reMarkable"}</span>
                  <time dateTime={t.created} title={exact(t.created)}>Paired {day(t.created)}</time>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<EmptyListArt icon={<LuTablet size={18} />} />}
              title="No tablets paired."
              body="Pair a tablet to sync your library."
              action={<Link to="/connect" className="btn btn-primary">Pair tablet</Link>}
            />
          )}
        </section>

        <section className={home.card} aria-labelledby="folders-h">
          <div className={home.head}>
            <h2 id="folders-h">Storage by folder</h2>
            <span className={home.meta}>Top level, trash excluded</span>
          </div>
          {folders.length ? (
            <ul className={h.bars}>
              {folders.map((f, i) => (
                <li key={i}>
                  <span className={h.name} title={f.name ?? undefined}>{f.name ?? "Not in a folder"}</span>
                  <span className={h.track} aria-hidden="true">
                    <span style={{ width: `${Math.max(1, (f.bytes / max) * 100)}%` }} />
                  </span>
                  <span className={h.size}>{size(f.bytes).join(" ")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={h.none}>No files yet.</p>
          )}
        </section>
      </div>
    </>
  );
}
