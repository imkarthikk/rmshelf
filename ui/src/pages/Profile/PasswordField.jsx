import React, { useState, useRef, useEffect, forwardRef } from "react";
import { Form } from "react-bootstrap";
import { LuEye, LuEyeOff } from "react-icons/lu";
import s from "./Profile.module.scss";

const PasswordField = forwardRef(function PasswordField(props, ref) {
  const [visible, setVisible] = useState(false);
  const [inputCursorPosition, setInputCursorPosition] = useState(0);
  const inputEl = useRef(null);

  function showHide(e) {
    e.preventDefault();
    e.stopPropagation();
    setVisible(!visible);
    inputEl.current.focus();
  }

  useEffect(() => {
    inputEl.current.selectionStart = inputCursorPosition;
  }, [visible, inputCursorPosition]);

  function saveCursorPosition(e) {
    setInputCursorPosition(e.target.selectionStart);
  }

  return (
    <div className={s.pw}>
      <Form.Control
        autoComplete="new-password"
        {...props}
        type={visible ? "text" : "password"}
        ref={(el) => {
          inputEl.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        onBlur={saveCursorPosition}
      />
      <button
        type="button"
        className={s.eye}
        onClick={showHide}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
      >
        {visible ? <LuEyeOff size={18} /> : <LuEye size={18} />}
      </button>
    </div>
  );
});

export default PasswordField;
