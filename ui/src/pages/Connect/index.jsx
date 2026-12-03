import React, { useState, useEffect, useCallback, useRef } from "react";
import { useRouteMatch } from "react-router-dom";
import Button from "react-bootstrap/Button";
import { LuCopy, LuCheck, LuRefreshCw } from "react-icons/lu";
import { PairTabletArt } from "../../components/illustrations";
import apiservice from "../../services/api.service";
import s from "./Connect.module.scss";

// Mirrors codeValidity in internal/app/codeconnector.go; the API does not return it.
const CODE_TTL = 5 * 60;
const CODE_LEN = 8;

const VARIANTS = {
  tablet: {
    title: "Pair a reMarkable",
    lead: "Use this one-time code to connect your tablet to this cloud.",
    steps: [
      "On your reMarkable, open Settings and go to Account.",
      "Tap Connect. The tablet asks for a one-time code.",
      "Type the code above before it expires. Your files start to sync.",
    ],
  },
  app: {
    title: "Pair the reMarkable app",
    lead: "Use this one-time code to connect the desktop or mobile app to this cloud.",
    steps: [
      "Open the reMarkable app on your computer or phone.",
      "Choose Pair. The app asks for a one-time code.",
      "Type the code above before it expires. Your files appear in the app.",
    ],
  },
};

const fmt = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

export default function CodeGenerator() {
  const isApp = !!useRouteMatch("/pair/app");
  const v = VARIANTS[isApp ? "app" : "tablet"];

  const [code, setCode] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [left, setLeft] = useState(CODE_TTL);
  const [copied, setCopied] = useState(false);
  const expiresAt = useRef(0);

  const newCode = useCallback(async () => {
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      const c = await apiservice.getCode();
      setCode(c);
      expiresAt.current = Date.now() + CODE_TTL * 1000;
      setLeft(CODE_TTL);
    } catch (e) {
      setCode("");
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    newCode();
  }, [newCode]);

  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => {
      const l = Math.max(0, Math.round((expiresAt.current - Date.now()) / 1000));
      setLeft(l);
      if (l === 0) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [code]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setError(new Error("Could not copy. Select the code and copy it by hand."));
    }
  };

  const expired = !!code && left === 0;
  const chars = code ? code.split("") : Array(CODE_LEN).fill("");

  return (
    <div className={s.page}>
      <div>
      <h1 className={s.title}>{v.title}</h1>
      <p className={s.lead}>{v.lead}</p>

      <section className={s.codeBlock} aria-busy={loading}>
        <div
          className={`${s.tiles} ${loading ? s.loading : ""} ${expired ? s.expired : ""}`}
          aria-label={code ? `One-time code ${code.split("").join(" ")}` : "Loading code"}
          role="text"
        >
          {chars.map((c, i) => (
            <span key={i} className={s.tile} aria-hidden="true">
              {c}
            </span>
          ))}
        </div>

        <p className={`${s.status} ${expired ? s.statusWarn : ""}`} aria-live="polite">
          {loading
            ? "Generating a code…"
            : error && !code
              ? "We could not generate a code."
              : expired
                ? "This code has expired. Generate a new one."
                : <>Expires in <span className={s.timer}>{fmt(left)}</span></>}
        </p>

        {error && <p className={s.error} role="alert">{error.message}</p>}

        <div className={s.actions}>
          <Button
            variant="primary"
            onClick={copy}
            disabled={!code || loading || expired}
            className={s.copy}
          >
            {copied ? <LuCheck size={18} aria-hidden /> : <LuCopy size={18} aria-hidden />}
            <span>{copied ? "Copied" : "Copy code"}</span>
          </Button>
          <Button variant="secondary" onClick={newCode} disabled={loading}>
            <LuRefreshCw size={18} aria-hidden className={loading ? s.spin : ""} />
            <span>{error && !code ? "Try again" : "Generate new code"}</span>
          </Button>
        </div>
      </section>

      <hr className={s.rule} />

      <h2 className={s.h2}>How to pair</h2>
      <ol className={s.steps}>
        {v.steps.map((t, i) => (
          <li key={i} className={s.step}>
            <span className={s.num} aria-hidden="true">{i + 1}</span>
            <span>{t}</span>
          </li>
        ))}
      </ol>
      </div>
      {!isApp && <PairTabletArt code={expired ? "" : code} className={s.art} />}
    </div>
  );
}
