import React, { useState } from "react";
import Form from "react-bootstrap/Form";
import { Button, Modal } from "react-bootstrap";
import s from "../Integrations/settings.module.scss";
import apiService from "../../services/api.service";


export default function UserProfileModal(params) {
  const { user, onSave, headerText, onClose } = params;

  const [formErrors, setFormErrors] = useState({});
  const [resetPasswordForm, setResetPasswordForm] = useState({
    newPassword: "",
    email: user?.email,
  });

  function handleChange({ target }) {
    setResetPasswordForm({ ...resetPasswordForm, [target.name]: target.value });
  }

  function formIsValid() {
    const _errors = {};

    // if (!resetPasswordForm.newPassword)
    //   _errors.error = "newPassword is required";
    //
    if (!resetPasswordForm.email) _errors.error = "Email is required.";

    setFormErrors(_errors);

    return Object.keys(_errors).length === 0;
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (!formIsValid()) return;

    try {
      await apiService.updateuser({
        userid: user.userid,
        email: resetPasswordForm.email,
        newPassword: resetPasswordForm.newPassword,
      });
      onSave();
    } catch (e) {
      setFormErrors({ error: e.toString() });
    }
  }

  if (!user) return null;
  return (
    <Form onSubmit={handleSubmit}>
      <Modal.Header closeButton>
        <Modal.Title className={s.modalTitle}>{headerText}</Modal.Title>
      </Modal.Header>
      <Modal.Body className={s.form}>
        {formErrors.error && <div className={s.formError} role="alert">{formErrors.error}</div>}
        <Form.Label>User ID</Form.Label>
        <Form.Control
          placeholder=""
          value={user.userid}
          disabled
        />
        <Form.Label>Email</Form.Label>
        <Form.Control
          type="email"
          placeholder="name@example.com"
          name="email"
          value={resetPasswordForm.email}
          onChange={handleChange}
        />
        <Form.Group controlId="formPasswordRepeat" className={s.group}>
          <Form.Label>New password</Form.Label>
          <Form.Control
            type="password"
            placeholder="Leave blank to keep"
            value={resetPasswordForm.newPassword}
            name="newPassword"
            onChange={handleChange}
          />
        </Form.Group>
      </Modal.Body>
      <Modal.Footer className={s.footer}>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit">Save</Button>
      </Modal.Footer>
    </Form>
  );
}
