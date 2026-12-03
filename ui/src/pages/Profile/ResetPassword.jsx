import { useState, useRef } from "react";
import Form from "react-bootstrap/Form";
import Button from "react-bootstrap/Button";
import { LuCheck } from "react-icons/lu";

import apiservice from "../../services/api.service";
import { useAuthState } from "../../common/useAuthContext";
import PasswordField from "./PasswordField";
import { logout } from "../../common/actions";
import s from "./Profile.module.scss";

const EMPTY = { currentPassword: "", newPassword: "", confirmNewPassword: "" };

export default function OwnUserProfile() {
  const { state: { user }, dispatch } = useAuthState();
  const userId = user.UserID;

  const [formErrors, setFormErrors] = useState({});
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const refs = { currentPassword: useRef(), newPassword: useRef(), confirmNewPassword: useRef() };

  function handleChange({ target }) {
    setForm({ ...form, [target.name]: target.value });
    if (formErrors[target.name] || formErrors.error) {
      setFormErrors({ ...formErrors, [target.name]: undefined, error: undefined });
    }
  }

  function formIsValid() {
    const e = {};
    if (!form.currentPassword) e.currentPassword = "Enter your current password.";
    if (!form.newPassword) e.newPassword = "Enter a new password.";
    if (!form.confirmNewPassword) e.confirmNewPassword = "Type the new password again.";
    else if (form.confirmNewPassword !== form.newPassword)
      e.confirmNewPassword = "The passwords do not match.";
    setFormErrors(e);
    const first = Object.keys(refs).find((k) => e[k]);
    if (first) refs[first].current?.focus();
    return !first;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving || !formIsValid()) return;
    setSaving(true);
    try {
      const r = await apiservice.resetPassword({ userid: userId, ...form });
      if (r.ok) {
        setDone(true);
        setForm(EMPTY);
        // The old UI signed out after a change. Keep that, after a beat so the message is readable.
        setTimeout(() => logout(dispatch), 1600);
        return;
      }
      const j = r.status === 400 ? await r.json().catch(() => null) : null;
      if (j?.error === "Invalid email or password") {
        setFormErrors({ currentPassword: "That password is not correct." });
        refs.currentPassword.current?.focus();
      } else {
        setFormErrors({ error: j?.error || `Something went wrong (${r.status}). Try again.` });
      }
    } catch (e) {
      setFormErrors({ error: e.message || String(e) });
    } finally {
      setSaving(false);
    }
  }

  const field = (name, label, autoComplete) => (
    <Form.Group className={s.row} controlId={`pw-${name}`}>
      <Form.Label className={s.label}>{label}</Form.Label>
      <div className={s.value}>
        <PasswordField
          ref={refs[name]}
          name={name}
          value={form[name]}
          onChange={handleChange}
          autoComplete={autoComplete}
          isInvalid={!!formErrors[name]}
          aria-describedby={formErrors[name] ? `pw-${name}-err` : undefined}
          readOnly={saving}
          disabled={done}
        />
        {formErrors[name] ? (
          <div id={`pw-${name}-err`} className={s.fieldError}>{formErrors[name]}</div>
        ) : null}
      </div>
    </Form.Group>
  );

  return (
    <Form onSubmit={handleSubmit} noValidate>
      {field("currentPassword", "Current password", "current-password")}
      {field("newPassword", "New password", "new-password")}
      {field("confirmNewPassword", "Confirm new password", "new-password")}
      <div className={`${s.row} ${s.submitRow}`}>
        <span className={s.label} aria-hidden="true" />
        <div className={s.value}>
          <Button type="submit" variant="primary" className={s.btn} disabled={saving || done}>
            {saving && <span className={s.spinner} aria-hidden="true" />}
            {saving ? "Saving…" : "Change password"}
          </Button>
          <div aria-live="polite">
            {done && (
              <p className={s.success}>
                <LuCheck size={16} aria-hidden /> Password changed. Signing you out…
              </p>
            )}
            {formErrors.error && <p className={s.formError} role="alert">{formErrors.error}</p>}
          </div>
        </div>
      </div>
    </Form>
  );
}
