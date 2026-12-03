import { useEffect, useRef, useState } from "react";
import { Button, Form } from "react-bootstrap";
import { LuCheck, LuCopy, LuDownload, LuShieldCheck } from "react-icons/lu";

import api from "../../services/api.service";
import { mutate, peek, revalidate } from "../../lib/swr";
import PasswordField from "./PasswordField";
import s from "./Profile.module.scss";

// Copy text, show "Copied" for a moment.
function CopyButton({ text, label = "Copy", className = "" }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      /* clipboard blocked: the text stays selectable */
    }
  };
  return (
    <Button type="button" variant="secondary" className={`${s.btn} ${s.small} ${className}`} onClick={copy}>
      {done ? <LuCheck size={16} aria-hidden /> : <LuCopy size={16} aria-hidden />}
      <span aria-live="polite">{done ? "Copied" : label}</span>
    </Button>
  );
}

// 6-digit code field. Calls onComplete once the sixth digit lands.
function CodeInput({ value, onChange, onComplete, invalid, id, describedBy, disabled }) {
  return (
    <Form.Control
      id={id}
      className={s.code}
      value={value}
      onChange={(e) => {
        const v = e.target.value.replace(/\D/g, "").slice(0, 6);
        onChange(v);
        if (v.length === 6) onComplete?.(v);
      }}
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="one-time-code"
      maxLength={6}
      placeholder="000000"
      isInvalid={invalid}
      aria-describedby={describedBy}
      readOnly={disabled}
      autoFocus
    />
  );
}

const spinner = <span className={s.spinner} aria-hidden="true" />;

export default function TwoFactor() {
  const [status, setStatus] = useState(() => peek("2fa")?.data ?? null); // {enabled, recoveryCodesLeft}
  const [loadError, setLoadError] = useState(null);
  const [view, setView] = useState("idle"); // idle | setup | codes | disable
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState([]);
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null); // {field, msg}
  const pwRef = useRef();

  const load = () => {
    setLoadError(null);
    revalidate("2fa").then(setStatus).catch((e) => setLoadError(e.message));
  };
  useEffect(load, []);

  const reset = (v = "idle") => {
    setView(v);
    setCode("");
    setPassword("");
    setErr(null);
  };

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      setSetup(await api.twofa("/setup"));
      reset("setup");
    } catch (e) {
      setErr({ msg: e.message });
    } finally {
      setBusy(false);
    }
  };

  const enable = async (c = code) => {
    if (busy || c.length !== 6) return;
    setBusy(true);
    try {
      const r = await api.twofa("/enable", { code: c });
      setCodes(r.recoveryCodes);
      setSaved(false);
      reset("codes");
    } catch (e) {
      setCode("");
      setErr({ field: "code", msg: /not correct/.test(e.message) ? "That code didn't work. Check your phone's clock." : e.message });
    } finally {
      setBusy(false);
    }
  };

  const disable = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!password) {
      setErr({ field: "password", msg: "Enter your password." });
      return pwRef.current?.focus();
    }
    if (!code.trim()) return setErr({ field: "code", msg: "Enter a code from your app or a recovery code." });
    setBusy(true);
    try {
      await api.twofa("/disable", { password, code: code.trim() });
      setStatus({ enabled: false, recoveryCodesLeft: 0 });
      mutate("2fa");
      reset();
    } catch (e) {
      const pw = /password/.test(e.message);
      setErr({ field: pw ? "password" : "code", msg: pw ? "That password is not correct." : "That code didn't work. Try a new one." });
      if (pw) pwRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    const txt = `rmshelf recovery codes\n\nEach code works once.\n\n${codes.join("\n")}\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([txt], { type: "text/plain" }));
    a.download = "rmshelf-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (loadError)
    return (
      <div className={s.inlineState} role="alert">
        <span>Couldn't load your two-factor status.</span>
        <Button variant="secondary" className={`${s.btn} ${s.small}`} onClick={load}>Try again</Button>
      </div>
    );

  if (!status)
    return (
      <div className={s.inlineState} aria-busy="true">
        {spinner}
        <span>Checking…</span>
      </div>
    );

  if (view === "setup")
    return (
      <div className={s.setup}>
        <div className={s.qr}>
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.qrSvg)}`} alt="QR code for your authenticator app" width="168" height="168" />
        </div>
        <div className={s.setupSteps}>
          <p className={s.stepText}><span className={s.stepNum}>1</span>Scan the QR code with an authenticator app, like 1Password, Google Authenticator or Authy.</p>
          <p className={s.keyLabel}>Can't scan it? Enter this key:</p>
          <div className={s.keyRow}>
            <code className={s.key}>{setup.secret.match(/.{1,4}/g).join(" ")}</code>
            <CopyButton text={setup.secret} />
          </div>
          <label className={s.stepText} htmlFor="tfa-code"><span className={s.stepNum}>2</span>Enter the 6-digit code from the app.</label>
          <CodeInput id="tfa-code" value={code} onChange={(v) => { setCode(v); setErr(null); }} onComplete={enable}
            invalid={err?.field === "code"} describedBy={err ? "tfa-err" : undefined} disabled={busy} />
          {err && <div id="tfa-err" className={s.fieldError} role="alert">{err.msg}</div>}
          <div className={s.btnRow}>
            <Button variant="primary" className={s.btn} disabled={busy || code.length !== 6} onClick={() => enable()}>
              {busy && spinner}{busy ? "Checking…" : "Turn on"}
            </Button>
            <Button variant="secondary" className={s.btn} onClick={() => reset()} disabled={busy}>Cancel</Button>
          </div>
        </div>
      </div>
    );

  if (view === "codes")
    return (
      <div>
        <p className={s.success}><LuShieldCheck size={16} aria-hidden /> Two-factor authentication is on.</p>
        <h3 className={s.h3}>Save your recovery codes</h3>
        <p className={s.sectionLead}>
          If you lose your phone, sign in with one of these. Each code works once. You will not see them again.
        </p>
        <ul className={s.codes} aria-label="Recovery codes">
          {codes.map((c) => <li key={c}>{c}</li>)}
        </ul>
        <div className={s.btnRow}>
          <CopyButton text={codes.join("\n")} label="Copy all" />
          <Button variant="secondary" className={`${s.btn} ${s.small}`} onClick={download}>
            <LuDownload size={16} aria-hidden /> Download
          </Button>
        </div>
        <Form.Check id="tfa-saved" className={s.check} checked={saved} onChange={(e) => setSaved(e.target.checked)} label="I saved my recovery codes somewhere safe" />
        <Button variant="primary" className={s.btn} disabled={!saved}
          onClick={() => { setStatus({ enabled: true, recoveryCodesLeft: codes.length }); mutate("2fa"); setCodes([]); reset(); }}>
          Done
        </Button>
      </div>
    );

  const left = status.recoveryCodesLeft;
  return (
    <>
      <div className={s.row}>
        <div className={s.label}>Status</div>
        <div className={`${s.value} ${s.text}`}>
          <span className={`${s.status} ${status.enabled ? s.on : ""}`}>
            {status.enabled && <LuShieldCheck size={14} aria-hidden />}
            {status.enabled ? "On" : "Off"}
          </span>
        </div>
      </div>
      {status.enabled && (
        <div className={s.row}>
          <div className={s.label}>Recovery codes</div>
          <div className={`${s.value} ${s.text}`}>
            {left} left{left <= 2 && <span className={s.warn}> · Turn 2FA off and on again to get new codes.</span>}
          </div>
        </div>
      )}

      {view === "disable" ? (
        <Form onSubmit={disable} noValidate>
          <Form.Group className={s.row} controlId="tfa-pw">
            <Form.Label className={s.label}>Password</Form.Label>
            <div className={s.value}>
              <PasswordField ref={pwRef} value={password} autoFocus autoComplete="current-password"
                onChange={(e) => { setPassword(e.target.value); setErr(null); }}
                isInvalid={err?.field === "password"} readOnly={busy} />
              {err?.field === "password" && <div className={s.fieldError} role="alert">{err.msg}</div>}
            </div>
          </Form.Group>
          <Form.Group className={s.row} controlId="tfa-off-code">
            <Form.Label className={s.label}>Code</Form.Label>
            <div className={s.value}>
              <Form.Control className={s.codeOrRecovery} value={code} placeholder="6-digit code or recovery code"
                autoComplete="one-time-code" spellCheck={false} autoCapitalize="none"
                onChange={(e) => { setCode(e.target.value); setErr(null); }}
                isInvalid={err?.field === "code"} readOnly={busy} />
              {err?.field === "code" && <div className={s.fieldError} role="alert">{err.msg}</div>}
            </div>
          </Form.Group>
          <div className={`${s.row} ${s.submitRow}`}>
            <span className={s.label} aria-hidden="true" />
            <div className={`${s.value} ${s.btnRow}`}>
              <Button type="submit" variant="danger" className={s.btn} disabled={busy}>
                {busy && spinner}{busy ? "Turning off…" : "Turn off 2FA"}
              </Button>
              <Button variant="secondary" className={s.btn} onClick={() => reset()} disabled={busy}>Cancel</Button>
            </div>
          </div>
        </Form>
      ) : (
        <div className={`${s.row} ${s.submitRow}`}>
          <span className={s.label} aria-hidden="true" />
          <div className={s.value}>
            {status.enabled ? (
              <Button variant="secondary" className={s.btn} onClick={() => reset("disable")}>Turn off</Button>
            ) : (
              <Button variant="primary" className={s.btn} onClick={start} disabled={busy}>
                {busy && spinner}{busy ? "Starting…" : "Set up"}
              </Button>
            )}
            {err && !err.field && <p className={s.formError} role="alert">{err.msg}</p>}
          </div>
        </div>
      )}
    </>
  );
}
