import React, { useState } from "react";
import { useHistory } from "react-router-dom";
import { LuArrowLeft, LuEye, LuEyeOff } from "react-icons/lu";

import { useAuthState } from "../../common/useAuthContext";
import { loginUser } from "../../common/actions";

import Logo from "../../components/Logo";
import { LibraryHeroArt } from "../../components/illustrations";
import styles from "./Login.module.scss";

// actions.js reports "Can't login: <statusText>"; turn it into human copy.
const friendly = (msg) =>
  /unauthorized|bad request|forbidden/i.test(msg)
    ? "That email and password don't match. Try again."
    : "Can't reach the server right now. Try again in a moment.";

const Login = () => {
  const history = useHistory();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [showError, setShowError] = useState(false);
  // Second step: the server answered 2fa_required to a correct password.
  const [step, setStep] = useState("password");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);

  const { state, dispatch } = useAuthState();
  const { errorMessage, loading } = state;
  const twofa = /2fa_required/.test(errorMessage || "");
  const error = !showError || !errorMessage ? null
    : twofa ? (step === "code" ? "That code didn't work. Check it and try again." : null)
    : friendly(errorMessage);

  const submit = async (otp) => {
    setShowError(true);
    const err = await loginUser(dispatch, { email: username.trim(), password, ...(otp ? { code: otp } : {}) });
    if (localStorage.getItem("currentUser")) return history.push("/documents");
    if (err !== "2fa_required") return;
    if (step === "password") {
      setShowError(false);
      setStep("code");
    } else setCode("");
  };

  const handleLogin = (e) => {
    e.preventDefault();
    submit(step === "code" ? code.trim() : undefined);
  };

  const edit = (set) => (e) => {
    set(e.target.value);
    setShowError(false);
  };

  const editCode = (e) => {
    const v = recovery ? e.target.value : e.target.value.replace(/\D/g, "").slice(0, 6);
    setCode(v);
    setShowError(false);
    if (!recovery && v.length === 6 && !loading) submit(v);
  };

  const switchMode = () => {
    setRecovery((r) => !r);
    setCode("");
    setShowError(false);
  };

  const back = () => {
    setStep("password");
    setCode("");
    setRecovery(false);
    setShowError(false);
  };

  const codeReady = recovery ? code.trim().length >= 10 : code.length === 6;

  return (
    <div className={styles.page}>
      <main className={styles.formSide}>
        <div className={styles.brand}>
          <Logo size={28} />
          <span>rM Shelf</span>
        </div>

        {step === "code" ? (
          <form className={styles.form} onSubmit={handleLogin} noValidate>
            <button type="button" className={`btn btn-ghost btn-sm ${styles.back}`} onClick={back}>
              <LuArrowLeft size={16} aria-hidden="true" /> Back
            </button>
            <h1 className={styles.title}>Two-step verification</h1>
            <p className={styles.sub}>
              {recovery
                ? "Enter one of the recovery codes you saved when you set up two-factor authentication."
                : <>Enter the 6-digit code from your authenticator app for <strong className={styles.who}>{username.trim()}</strong>.</>}
            </p>

            <label className={styles.label} htmlFor="otp">{recovery ? "Recovery code" : "Authentication code"}</label>
            <input
              key={recovery ? "rec" : "otp"}
              id="otp"
              className={`${styles.input} ${recovery ? styles.rec : styles.otp}`}
              value={code}
              onChange={editCode}
              autoFocus
              autoComplete={recovery ? "off" : "one-time-code"}
              inputMode={recovery ? "text" : "numeric"}
              pattern={recovery ? undefined : "[0-9]*"}
              maxLength={recovery ? 32 : 6}
              placeholder={recovery ? "xxxxx-xxxxx" : "000000"}
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={!!error}
              aria-describedby={error ? "login-error" : undefined}
              required
            />

            <p id="login-error" className={styles.error} role="alert" aria-live="polite">
              {error}
            </p>

            <button type="submit" className={`btn btn-primary btn-lg ${styles.submit}`} disabled={loading || !codeReady} aria-busy={loading}>
              {loading ? <span className={styles.spinner} aria-hidden="true" /> : null}
              {loading ? "Verifying" : "Verify"}
            </button>

            <button type="button" className={styles.link} onClick={switchMode}>
              {recovery ? "Use your authenticator app" : "Use a recovery code"}
            </button>
          </form>
        ) : (
          <form className={styles.form} onSubmit={handleLogin} noValidate>
            <h1 className={styles.title}>Sign in</h1>
            <p className={styles.sub}>Your reMarkable library, on your own server.</p>

            <label className={styles.label} htmlFor="username">Email</label>
            <input
              id="username"
              className={styles.input}
              value={username}
              onChange={edit(setUsername)}
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="email"
              aria-invalid={!!error}
              aria-describedby={error ? "login-error" : undefined}
              required
            />

            <label className={styles.label} htmlFor="password">Password</label>
            <div className={styles.pwWrap}>
              <input
                id="password"
                className={styles.input}
                type={reveal ? "text" : "password"}
                value={password}
                onChange={edit(setPassword)}
                autoComplete="current-password"
                aria-invalid={!!error}
                aria-describedby={error ? "login-error" : undefined}
                required
              />
              <button
                type="button"
                className={styles.reveal}
                onClick={() => setReveal((v) => !v)}
                aria-label={reveal ? "Hide password" : "Show password"}
                aria-pressed={reveal}
              >
                {reveal ? <LuEyeOff size={18} /> : <LuEye size={18} />}
              </button>
            </div>

            <p id="login-error" className={styles.error} role="alert" aria-live="polite">
              {error}
            </p>

            <button
              type="submit"
              className={`btn btn-primary btn-lg ${styles.submit}`}
              disabled={loading || !username.trim() || !password}
              aria-busy={loading}
            >
              {loading ? <span className={styles.spinner} aria-hidden="true" /> : null}
              {loading ? "Signing in" : "Sign in"}
            </button>
          </form>
        )}

        <footer className={styles.footer}>Self-hosted. Your notes never leave this server.</footer>
      </main>

      <aside className={styles.artSide} aria-hidden="true">
        <LibraryHeroArt className={styles.art} />
      </aside>
    </div>
  );
};

export default Login;
