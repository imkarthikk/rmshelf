import { useEffect, useRef, useState } from "react";
import { Button, Form, Modal } from "react-bootstrap";
import { LuAlertTriangle, LuArrowRightLeft, LuCheck, LuChevronRight, LuCloud, LuHardDrive, LuInfo, LuPackage, LuRotateCw, LuServer, LuX } from "react-icons/lu";

import api from "../../services/api.service";
import { peek, revalidate } from "../../lib/swr";
import s from "../Integrations/settings.module.scss";
import t from "./Storage.module.scss";

// Provider cards only prefill and derive the stored fields (endpoint, region, pathStyle).
const PROVIDERS = {
  local: { label: "This server's disk", sub: "Default. Nothing to set up.", icon: LuHardDrive },
  r2: { label: "Cloudflare R2", sub: "S3-compatible, by Cloudflare", icon: LuCloud, region: "auto", pathStyle: true, beta: true },
  aws: { label: "Amazon S3", sub: "Any AWS region", icon: LuPackage, region: "us-east-1", pathStyle: false },
  other: { label: "MinIO or other S3", sub: "Any S3-compatible server", icon: LuServer, region: "us-east-1", pathStyle: true },
};

const GUIDE = {
  r2: [
    <>In the Cloudflare dashboard, open <b>R2 Object Storage</b>.</>,
    <>Copy the <b>Account ID</b> from the R2 overview page.</>,
    <>Create a bucket, for example <code>rmshelf</code>.</>,
    <>Go to <b>R2 → Manage API tokens → Create API token</b>. Choose <b>Object Read &amp; Write</b> for that bucket. Copy the Access Key ID and the Secret Access Key.</>,
  ],
  aws: [
    <>In the AWS console, open <b>S3 → Create bucket</b>. Note the region, for example <code>us-east-1</code>.</>,
    <>Open <b>IAM → Users → Create user</b>. Allow <code>s3:GetObject</code>, <code>s3:PutObject</code>, <code>s3:DeleteObject</code> and <code>s3:ListBucket</code> on the bucket.</>,
    <>Open the user, then <b>Security credentials → Create access key</b>. Choose <b>Application running outside AWS</b>.</>,
    <>Copy the Access key ID and the Secret access key.</>,
  ],
  other: [
    <>Open the MinIO console (usually port 9001) and create a bucket.</>,
    <>Go to <b>Access Keys → Create access key</b>. Copy both values.</>,
    <>For the server address, use the S3 API port (usually 9000), not the console port.</>,
  ],
};

const AWS_REGIONS = ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "eu-west-1", "eu-west-2", "eu-central-1",
  "eu-north-1", "ap-south-1", "ap-southeast-1", "ap-southeast-2", "ap-northeast-1", "sa-east-1"];

const R2 = /^https:\/\/([0-9a-f]{32})\.r2\.cloudflarestorage\.com\/?$/i;
const AWS = /^https:\/\/s3[.-]([a-z0-9-]+)\.amazonaws\.com\/?$/i;

// Which card a saved config belongs to, from its endpoint.
function infer(d) {
  if (d.backend !== "s3") return { provider: "local", accountId: "" };
  const r2 = R2.exec(d.endpoint || "");
  if (r2) return { provider: "r2", accountId: r2[1] };
  return { provider: AWS.test(d.endpoint || "") ? "aws" : "other", accountId: "" };
}

// Form fields from GET /storage. The secret is never sent back, so it starts empty.
const fromServer = (d) => ({
  ...infer(d),
  endpoint: d.endpoint || "",
  bucket: d.bucket || "",
  key: d.keyId || "",
  secret: "",
  region: d.region || "auto",
  pathStyle: d.pathStyle,
  prefix: d.prefix || "",
});

// The stored fields (PUT /storage, POST /storage/test) for a form.
function body(f) {
  const endpoint = f.provider === "r2" ? `https://${f.accountId.trim().toLowerCase()}.r2.cloudflarestorage.com`
    : f.provider === "aws" ? `https://s3.${f.region.trim()}.amazonaws.com`
    : f.endpoint.trim();
  return {
    backend: f.provider === "local" ? "local" : "s3",
    endpoint, bucket: f.bucket.trim(), key: f.key.trim(), secret: f.secret, region: f.region.trim(), pathStyle: f.pathStyle,
    prefix: f.prefix.trim(),
  };
}
const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);
// The folder in the bucket as the server stores it: "" or "a/b/".
const folder = (p) => { const v = (p || "").trim().replace(/^\/+|\/+$/g, ""); return v && `${v}/`; };
// Same place = same backend, and for S3 the same endpoint, bucket and folder (other fields only need a restart).
const samePlace = (a, b) => a.backend === b.backend && (a.backend !== "s3" ||
  ((a.endpoint || "") === (b.endpoint || "") && a.bucket === b.bucket && folder(a.prefix) === folder(b.prefix)));
const LIVE = ["copying", "verifying"];
const RECENT = 60 * 60 * 1000; // a finished move stays on the page for an hour
function fmtBytes(n) {
  if (n < 1000) return `${n} B`;
  const [v, u] = n < 1e6 ? [n / 1e3, "KB"] : n < 1e9 ? [n / 1e6, "MB"] : [n / 1e9, "GB"];
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u}`;
}
// "R2 bucket rmshelf", "this server's disk": a config or a move's from/to.
function placeName(p) {
  if (!p || p.backend !== "s3") return "this server's disk";
  const pr = infer(p).provider;
  return `${pr === "r2" ? "R2" : pr === "aws" ? "Amazon S3" : "S3"} bucket ${p.bucket}${p.prefix ? `, folder ${folder(p.prefix)}` : ""}`;
}
const spinner = <span className={t.spinner} aria-hidden="true" />;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function where(d) {
  if (d.backend !== "s3") return <>Files are stored on <strong>this server's disk</strong></>;
  const p = infer(d).provider;
  return <>Files are stored in {p === "r2" ? "R2" : p === "aws" ? "Amazon S3" : "S3"} bucket <strong>{d.bucket}</strong>
    {d.prefix && <>, folder <strong>{d.prefix}</strong></>}</>;
}

function Field({ id, label, help, children }) {
  return (
    <div className={t.field}>
      <Form.Label htmlFor={id}>{label}</Form.Label>
      <div className={t.control}>
        {children}
        {help && <div id={`${id}-help`} className={t.help}>{help}</div>}
      </div>
    </div>
  );
}

// Password managers must not fill or save the bucket credentials.
const noFill = { autoComplete: "off", spellCheck: false, "data-1p-ignore": true, "data-lpignore": "true", "data-bwignore": true, "data-form-type": "other" };

export default function Storage() {
  const cached = peek("storage")?.data; // last visit's config paints at once
  const [data, setData] = useState(cached ?? null); // last GET/PUT response
  const [loadErr, setLoadErr] = useState(null);
  const [form, setForm] = useState(() => cached && fromServer(cached));
  const edited = useRef(false); // a late refresh must not wipe what the user typed
  const [test, setTest] = useState(null); // null | "busy" | {ok, ms, error, detail}
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState(null);
  const [restart, setRestart] = useState(null); // null | "busy" | "back" | error text
  const [job, setJob] = useState(cached?.migration || null); // the latest storage move (GET /storage/migration)
  const [watched, setWatched] = useState(false); // this page saw the move run
  const [dismissed, setDismissed] = useState(null); // id of a finished move the user closed
  const [mode, setMode] = useState("move"); // confirm dialog: "move" | "switch"
  const [cancelling, setCancelling] = useState(false);
  const [lost, setLost] = useState(0); // failed polls in a row
  const lastMove = useRef(null); // body of the last move started here, for "Try again"
  const formRef = useRef(null);
  const alive = useRef(true);
  const seq = useRef(0); // drops a test result when the form changed after the test started
  const timer = useRef(null);
  // On leave, refresh the cache so the next visit paints what was saved here.
  useEffect(() => () => { alive.current = false; clearTimeout(timer.current); revalidate("storage").catch(() => {}); }, []);

  const load = () => {
    setLoadErr(null);
    revalidate("storage")
      .then((d) => { setData(d); if (!edited.current) setForm(fromServer(d)); setJob(d.migration || null); })
      .catch((e) => setLoadErr(e.message || "Could not load the storage settings."));
  };
  useEffect(load, []);

  // Poll the move every second while it runs. A failed poll keeps polling (the server may be restarting).
  const live = Boolean(job && LIVE.includes(job.state));
  useEffect(() => {
    if (!live) return undefined;
    setWatched(true);
    let stop = false;
    let t;
    const tick = async () => {
      try {
        const j = await api.storage(undefined, "/migration");
        if (stop) return;
        setLost(0);
        if (!LIVE.includes(j.state)) {
          // refresh the status line first: a finished job ends this effect
          const d = await api.storage().catch(() => null);
          if (stop) return;
          if (d) {
            setData(d);
            if (j.state === "done") setForm(fromServer(d)); // the new storage is now the saved one
          }
          setJob(j);
          return;
        }
        setJob(j);
      } catch {
        if (stop) return;
        setLost((n) => n + 1);
      }
      t = setTimeout(tick, 1000);
    };
    t = setTimeout(tick, 1000);
    return () => { stop = true; clearTimeout(t); };
  }, [live]);

  const changed = () => {
    edited.current = true;
    seq.current++;
    clearTimeout(timer.current);
    setTest(null);
    setSaveErr(null);
  };
  const set = (k) => (e) => {
    const v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
    changed();
  };
  // Back to the saved card restores the saved values. Another card gets that provider's defaults.
  const pick = (provider) => {
    const saved = fromServer(data);
    const p = PROVIDERS[provider];
    setForm((f) => (provider === saved.provider ? saved
      : { ...f, provider, region: p.region || f.region, pathStyle: p.pathStyle ?? f.pathStyle }));
    changed();
  };

  const runTest = async () => {
    clearTimeout(timer.current);
    const n = ++seq.current;
    setTest("busy");
    try {
      const r = await api.storage(body(form), "/test");
      if (alive.current && n === seq.current) setTest(r);
    } catch (e) {
      if (alive.current && n === seq.current) setTest({ ok: false, error: e.message });
    }
  };

  const save = async () => {
    setSaving(true);
    setSaveErr(null);
    try {
      const d = await api.storage(body(form));
      setData(d);
      setForm(fromServer(d));
      setConfirm(false);
      setRestart(null);
      setTest(null);
    } catch (e) {
      setSaveErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  const startMove = async (bd) => {
    setSaving(true);
    setSaveErr(null);
    try {
      await api.storage(bd, "/migrate");
      if (!alive.current) return;
      lastMove.current = bd;
      setConfirm(false);
      setTest(null);
      setLost(0);
      setJob({ id: "", state: "copying", total: data.blobCount, done: 0, bytes: 0, to: bd });
      api.storage(undefined, "/migration").then((j) => alive.current && setJob(j)).catch(() => {});
    } catch (e) {
      if (!alive.current) return;
      setSaveErr(e.detail ? `${e.message} ${e.detail}` : e.message);
      setConfirm(true); // "Try again" from the result card reopens the dialog with the reason
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const cancelMove = async () => {
    setCancelling(true);
    try {
      const j = await api.storage({}, "/migration/cancel");
      if (alive.current) setJob(j);
    } catch {
      // it finished meanwhile: the next poll shows how
    } finally {
      if (alive.current) setCancelling(false);
    }
  };

  // Try again: the same target when this page started the move, else back to the form.
  const retry = () => {
    setDismissed(job.id);
    if (lastMove.current) return startMove(lastMove.current);
    formRef.current?.querySelector("input[name=provider]:checked")?.focus();
  };

  const restartNow = async () => {
    setRestart("busy");
    try {
      await api.restart();
    } catch (e) {
      return setRestart(e.message);
    }
    await sleep(1500); // the server exits ~300 ms after it answers
    for (let i = 0; i < 60 && alive.current; i++) {
      try {
        await api.stats();
        const d = await api.storage();
        if (!alive.current) return;
        setData(d);
        setForm(fromServer(d));
        setRestart("back");
        setTimeout(() => alive.current && setRestart((r) => (r === "back" ? null : r)), 4000);
        return;
      } catch {
        await sleep(1000);
      }
    }
    if (alive.current) setRestart("rM Shelf did not come back within a minute. Check: journalctl -u rmshelf");
  };

  const head = (
    <>
      <header className={s.head}><h2>Storage</h2></header>
      <p className={s.lede}>Where rM Shelf keeps document files. The database stays on this server.</p>
    </>
  );

  if (loadErr)
    return (
      <>
        {head}
        <div className={t.inline} role="alert">
          <span>{loadErr}</span>
          <Button variant="secondary" size="sm" onClick={load}>Try again</Button>
        </div>
      </>
    );

  if (!data || !form)
    return (
      <>
        {head}
        <div aria-busy="true" aria-label="Loading storage settings">
          <div className={t.boneStatus} />
          <div className={t.card}>
            <div className={t.cards}>{[0, 1, 2, 3].map((i) => <div key={i} className={t.boneCard} />)}</div>
          </div>
        </div>
      </>
    );

  const b = body(form);
  const s3 = b.backend === "s3";
  const dirty = !same(b, body(fromServer(data)));
  const complete = !s3 || Boolean(b.bucket && b.key && (form.secret || data.secretSet) &&
    (form.provider === "r2" ? /^[0-9a-f]{32}$/i.test(form.accountId.trim()) : form.provider === "aws" ? b.region : b.endpoint));
  const tested = Boolean(test && test !== "busy" && test.ok);
  const switching = !samePlace(b, data.active);
  const hasFiles = data.blobCount > 0;
  const moving = switching && (mode === "move" || !hasFiles); // an empty library just switches, live
  const finished = job && !live && job.id !== dismissed &&
    (watched || Date.now() - new Date(job.finishedAt) < RECENT);
  const files = (n) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;
  const savedProvider = infer(data).provider;

  // Tests on its own when the user leaves a field of a complete, changed form.
  const autoTest = () => {
    clearTimeout(timer.current);
    if (s3 && dirty && complete && test === null) timer.current = setTimeout(runTest, 500);
  };
  // Enter in a field tests first. Save runs only after a good test, or from "Save without testing".
  const submit = (e) => {
    e.preventDefault();
    if (!dirty) return;
    if (!s3 || tested || e.nativeEvent.submitter?.dataset.force) {
      setMode("move");
      setSaveErr(null);
      setConfirm(true);
    }
    else if (complete && test !== "busy") runTest();
  };

  return (
    <>
      {head}

      <div className={t.status} role="status">
        <span className={t.dotOk} aria-hidden="true" />
        <div className={t.statusText}>
          <span>{where(data.active)}</span>
          <small>
            {data.blobCount > 0 ? `${data.blobCount.toLocaleString()} ${data.blobCount === 1 ? "object" : "objects"}` : "No files yet"}
            {data.active.backend === "s3" && data.active.endpoint && <> · {data.active.endpoint.replace(/^https?:\/\//, "")}</>}
          </small>
        </div>
      </div>

      {live ? (
        <section className={t.move} aria-labelledby="st-move">
          <div className={t.moveHead}>
            <span className={t.moveIcon} aria-hidden="true"><LuArrowRightLeft size={18} /></span>
            <div className={t.moveText}>
              <strong id="st-move">{job.state === "verifying" ? "Checking every file" : "Moving your files"}</strong>
              <span>To {placeName(job.to)}. rM Shelf keeps working while it moves.</span>
            </div>
            <Button variant="secondary" size="sm" className={t.moveBtn} onClick={cancelMove} disabled={cancelling}>
              {cancelling ? <>{spinner}Cancelling…</> : "Cancel"}
            </Button>
          </div>
          <div className={`${t.bar} ${job.state === "verifying" ? t.barCheck : ""}`} role="progressbar" aria-labelledby="st-move"
            aria-valuemin={0} aria-valuemax={job.total || 1} aria-valuenow={job.state === "verifying" ? job.total || 1 : job.done}
            aria-valuetext={`${job.done} of ${job.total} files`}>
            <span style={{ width: `${job.state === "verifying" || !job.total ? 100 : Math.max(2, (100 * job.done) / job.total)}%` }} />
          </div>
          <small className={t.moveMeta} aria-live="polite">
            {job.state === "verifying" ? `All ${files(job.total)} copied. Checking them before the switch.`
              : `${job.done.toLocaleString()} of ${files(job.total)} · ${fmtBytes(job.bytes)}`}
            {lost > 2 && <span className={t.lost}> · Reconnecting…</span>}
          </small>
        </section>
      ) : finished ? (
        job.state === "done" ? (
          <div className={`${t.banner} ${t.good} ${t.result2}`} role="status">
            <span className={t.doneIcon} aria-hidden="true"><LuCheck size={14} strokeWidth={3} /></span>
            <div className={t.bannerText}>
              <strong>Done. rM Shelf now stores files {job.to?.backend === "s3" ? "in" : "on"} {placeName(job.to)}.</strong>
              <span>{files(job.done)} moved, {fmtBytes(job.bytes)}. Your old files were left in place. You can delete them yourself once you are happy.</span>
            </div>
            <button type="button" className={t.close} onClick={() => setDismissed(job.id)} aria-label="Dismiss"><LuX size={16} /></button>
          </div>
        ) : (
          <div className={`${t.banner} ${job.state === "failed" ? t.bad : t.calm}`} role={job.state === "failed" ? "alert" : "status"}>
            {job.state === "failed"
              ? <LuAlertTriangle className={t.bannerIcon} size={18} aria-hidden="true" />
              : <LuInfo className={t.bannerIcon} size={18} aria-hidden="true" />}
            <div className={t.bannerText}>
              <strong>{job.state === "cancelled" ? "Move cancelled." : "The move stopped."}</strong>
              {job.error && (() => {
                const [lead, ...rest] = job.error.split("\n");
                return (
                  <>
                    <span className={t.errText}>{lead}</span>
                    {rest.length > 0 && <small className={t.errDetail} title={rest.join(" ")}>{rest.join(" ")}</small>}
                  </>
                );
              })()}
              <span>rM Shelf still uses {placeName(job.from)}. Nothing was deleted.</span>
            </div>
            <div className={t.bannerActions}>
              <Button variant="primary" size="sm" onClick={retry} disabled={saving}>
                {saving ? <>{spinner}Starting…</> : job.state === "failed" ? "Try again" : "Start again"}
              </Button>
              <button type="button" className={t.close} onClick={() => setDismissed(job.id)} aria-label="Dismiss"><LuX size={16} /></button>
            </div>
          </div>
        )
      ) : restart === "back" ? (
        <div className={`${t.banner} ${t.good}`} role="status">
          <span className={t.dotOk} aria-hidden="true" />
          <div className={t.bannerText}><strong>Back online.</strong> rM Shelf now uses {data.active.backend === "s3" ? "the S3 bucket" : "this server's disk"}.</div>
        </div>
      ) : data.restartRequired && (
        <div className={t.banner} role="status">
          <LuRotateCw className={t.bannerIcon} size={18} aria-hidden="true" />
          <div className={t.bannerText}>
            <strong>Restart rM Shelf to apply.</strong>
            <span>
              {data.supervised
                ? "Tablets reconnect on their own after a few seconds."
                : "Restart the rmshelf process, for example: sudo systemctl restart rmshelf"}
            </span>
            {typeof restart === "string" && restart !== "busy" && <span className={t.err} role="alert">{restart}</span>}
          </div>
          {data.supervised && (
            <Button variant="primary" size="sm" className={t.bannerBtn} onClick={restartNow} disabled={restart === "busy"}>
              {restart === "busy" ? <>{spinner}Restarting…</> : "Restart now"}
            </Button>
          )}
        </div>
      )}

      {live && (
        <p className={t.note}>
          <LuInfo size={16} aria-hidden="true" />
          <span>You can change the storage again when the move finishes.</span>
        </p>
      )}

      {data.source === "environment" && !live && (
        <p className={t.note}>
          <LuInfo size={16} aria-hidden="true" />
          <span>Configured from environment variables. Saving here creates a setting that overrides them.</span>
        </p>
      )}

      <form ref={formRef} className={`${t.card} ${live ? t.locked : ""}`} onSubmit={submit} onBlur={autoTest} noValidate>
        <fieldset className={t.lock} disabled={live}>
        <fieldset className={t.pickWrap}>
          <legend className={t.legend}>Where should rM Shelf keep files?</legend>
          <div className={t.cards}>
            {Object.entries(PROVIDERS).map(([v, p]) => (
              <label key={v} className={`${t.opt} ${form.provider === v ? t.on : ""}`}>
                <input type="radio" name="provider" value={v} checked={form.provider === v} onChange={() => pick(v)} />
                <span className={t.optIcon} aria-hidden="true"><p.icon size={18} /></span>
                <span className={t.optText}>
                  <span className={t.optLabel}>
                    <span>{p.label}</span>
                    {p.beta && <span className={t.beta}>Beta</span>}
                  </span>
                  <small>{p.sub}</small>
                </span>
                {v === savedProvider && <span className={t.saved}>Saved</span>}
              </label>
            ))}
          </div>
        </fieldset>

        {PROVIDERS[form.provider].beta && (
          <p className={t.betaNote}>
            <LuInfo size={14} aria-hidden="true" />
            <span>R2 is new and less tested than local storage. Keep a backup of the bucket.</span>
          </p>
        )}

        {s3 ? (
          <div className={t.fields} key={form.provider}>
            <details className={t.disclosure}>
              <summary><LuChevronRight size={16} aria-hidden="true" />Where do I find this?</summary>
              <ol className={t.steps}>{GUIDE[form.provider].map((step, i) => <li key={i}>{step}</li>)}</ol>
            </details>

            {form.provider === "r2" && (
              <Field id="st-account" label="Account ID" help="32 letters and numbers, on the R2 overview page.">
                <Form.Control id="st-account" value={form.accountId} onChange={set("accountId")} placeholder="0123456789abcdef0123456789abcdef"
                  aria-describedby="st-account-help" {...noFill} />
              </Field>
            )}
            {form.provider === "aws" && (
              <Field id="st-region" label="Region" help="The region you chose when you created the bucket.">
                <Form.Control id="st-region" value={form.region} onChange={set("region")} placeholder="us-east-1" list="st-regions"
                  aria-describedby="st-region-help" {...noFill} />
                <datalist id="st-regions">{AWS_REGIONS.map((r) => <option key={r} value={r} />)}</datalist>
              </Field>
            )}
            {form.provider === "other" && (
              <Field id="st-endpoint" label="Server address" help={<>The S3 API address, for example <code>http://192.168.1.10:9000</code>.</>}>
                <Form.Control id="st-endpoint" value={form.endpoint} onChange={set("endpoint")} placeholder="http://minio.local:9000"
                  inputMode="url" aria-describedby="st-endpoint-help" {...noFill} />
              </Field>
            )}
            <Field id="st-bucket" label="Bucket name" help={<>Create the bucket first. rM Shelf writes under <code>{folder(form.prefix)}users/</code>.</>}>
              <Form.Control id="st-bucket" value={form.bucket} onChange={set("bucket")} placeholder="rmshelf"
                aria-describedby="st-bucket-help" {...noFill} />
            </Field>
            <Field id="st-key" label="Access key ID">
              <Form.Control id="st-key" value={form.key} onChange={set("key")} {...noFill} />
            </Field>
            <Field id="st-secret" label="Secret access key"
              help={data.secretSet ? "Leave empty to keep the saved secret." : "Stored in rmshelf.db on this server. Never shown again."}>
              <Form.Control id="st-secret" type="password" value={form.secret} onChange={set("secret")}
                placeholder={data.secretSet ? "•••••• saved" : ""} aria-describedby="st-secret-help" {...noFill} />
            </Field>

            <details className={t.disclosure}>
              <summary><LuChevronRight size={16} aria-hidden="true" />Advanced</summary>
              <div className={t.fields}>
                {form.provider !== "aws" && (
                  <Field id="st-region" label="Region" help={form.provider === "r2" ? "R2 uses auto." : "Most servers accept us-east-1."}>
                    <Form.Control id="st-region" value={form.region} onChange={set("region")} placeholder={PROVIDERS[form.provider].region}
                      aria-describedby="st-region-help" {...noFill} />
                  </Field>
                )}
                <Field id="st-path" label="Path-style URLs"
                  help={form.provider === "aws" ? "Off for AWS (bucket.s3.region.amazonaws.com). Turn it on for bucket names with dots." : "On for R2 and MinIO."}>
                  <Form.Check type="switch" id="st-path" checked={form.pathStyle} onChange={set("pathStyle")}
                    label={form.pathStyle ? "On" : "Off"} aria-describedby="st-path-help" className={t.switch} />
                </Field>
                <Field id="st-prefix" label="Folder in the bucket (optional)"
                  help="Use this to share one bucket between several rM Shelf servers or other data. Leave empty for the bucket root.">
                  <Form.Control id="st-prefix" value={form.prefix} onChange={set("prefix")} placeholder="rmshelf/"
                    aria-describedby="st-prefix-help" {...noFill} />
                </Field>
                {form.provider !== "other" && (
                  <p className={t.help}>rM Shelf connects to <code>{b.endpoint}</code></p>
                )}
              </div>
            </details>
          </div>
        ) : (
          <p className={t.localNote}>Files live in <code>DATADIR/users</code> on this server. Back up DATADIR to keep them safe.</p>
        )}

        {saveErr && !confirm && <div className={s.formError} role="alert">{saveErr}</div>}

        <div className={t.actions}>
          {s3 && (
            <>
              <Button variant="secondary" onClick={runTest} disabled={test === "busy" || !complete}>
                {test === "busy" ? <>{spinner}Testing…</> : "Test connection"}
              </Button>
              <div className={t.result} aria-live="polite">
                {test && test !== "busy" ? (test.ok ? (
                  <span className={t.ok}><span className={t.dotOk} aria-hidden="true" />Connected in {test.ms} ms</span>
                ) : (
                  <span className={t.err} title={test.detail || undefined}>
                    <span className={t.dotErr} aria-hidden="true" />
                    <span>{test.error}{test.detail && <small>{test.detail}</small>}</span>
                  </span>
                )) : dirty && test === null && !live && (
                  <span className={t.hint}>{complete ? "Test the connection before you save." : "Fill in every field. rM Shelf then tests the connection."}</span>
                )}
              </div>
            </>
          )}
          <div className={t.saveWrap}>
            {s3 && dirty && complete && !tested && test !== "busy" && !live && (
              <button type="submit" className={t.quiet} data-force="1">Save without testing</button>
            )}
            <Button type="submit" variant="primary" className={t.save} disabled={!dirty || (s3 && !tested)}>Save</Button>
          </div>
        </div>
        </fieldset>
      </form>

      <Modal show={confirm} onHide={saving ? undefined : () => setConfirm(false)} centered>
        <Modal.Header closeButton={!saving}>
          <Modal.Title className={s.modalTitle}>{switching ? "Switch storage?" : "Save storage settings?"}</Modal.Title>
        </Modal.Header>
        <Modal.Body className={s.confirmBody}>
          {!switching ? (
            <p>Saving does not move or delete any files. rM Shelf uses the new settings after a restart.</p>
          ) : !hasFiles ? (
            <p>From {placeName(data.active)} to <strong>{placeName(b)}</strong>. There are no files yet, so nothing to move. rM Shelf switches right away.</p>
          ) : (
            <>
              <p>From {placeName(data.active)} to <strong>{placeName(b)}</strong>.</p>
              <fieldset className={t.choices}>
                <legend className="visually-hidden">What happens to your files</legend>
                <label className={`${t.choice} ${mode === "move" ? t.on : ""}`}>
                  <input type="radio" name="st-mode" value="move" checked={mode === "move"} onChange={() => setMode("move")} disabled={saving} />
                  <span className={t.radio} aria-hidden="true" />
                  <span className={t.choiceText}>
                    <span>Move my files to the new storage <em className={t.rec}>Recommended</em></span>
                    <small>Copies {files(data.blobCount)} in the background, then switches. No restart, and rM Shelf keeps working. Your old files stay where they are.</small>
                  </span>
                </label>
                <label className={`${t.choice} ${mode === "switch" ? t.on : ""}`}>
                  <input type="radio" name="st-mode" value="switch" checked={mode === "switch"} onChange={() => setMode("switch")} disabled={saving} />
                  <span className={t.radio} aria-hidden="true" />
                  <span className={t.choiceText}>
                    <span>Switch without moving</span>
                    <small>Saves the settings for the next restart. Your files stay on {placeName(data.active)}, so documents saved so far will not open until you move them.</small>
                  </span>
                </label>
              </fieldset>
            </>
          )}
          {s3 && !tested && !moving && <p className={t.confirmMore}>The connection is not tested. If a detail is wrong, rM Shelf cannot open files after the restart.</p>}
          {saveErr && <div className={s.formError} role="alert">{saveErr}</div>}
        </Modal.Body>
        <Modal.Footer className={s.footer}>
          <Button variant="secondary" onClick={() => setConfirm(false)} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={() => (moving ? startMove(b) : save())} disabled={saving} aria-busy={saving}>
            {saving ? <>{spinner}{moving ? "Checking the storage…" : "Saving…"}</> : moving ? (hasFiles ? "Move files" : "Switch") : "Save"}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
