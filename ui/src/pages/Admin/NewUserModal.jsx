import React, { useState } from "react";
import Form from "react-bootstrap/Form";
import { Button, Modal } from "react-bootstrap";
import s from "../Integrations/settings.module.scss";

import apiService from "../../services/api.service";

export default function UserProfileModal(params) {
  const { onSave, onClose } = params;

  const [formErrors, setFormErrors] = useState({});
    const [userForm, setUserForm] = useState({
    newPassword: "",
    email: "",
    userid: "",
  });

  function handleChange({ target }) {
    setUserForm({ ...userForm, [target.name]: target.value });
  }

  function formIsValid() {
    const _errors = {};

    if (!userForm.newPassword) _errors.error = "Password is required.";

    if (!userForm.email) _errors.error = "Email is required.";

    if (!userForm.userid) _errors.error = "User ID is required.";

    setFormErrors(_errors);

    return Object.keys(_errors).length === 0;
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (!formIsValid()) return;

    try {
      await apiService.createuser(userForm);
      onSave();
    } catch (e) {
      setFormErrors({ error: e.toString() });
    }
  }

  return (
    <Form onSubmit={handleSubmit} autoComplete="off">
      <Modal.Header closeButton>
        <Modal.Title className={s.modalTitle}>New user</Modal.Title>
      </Modal.Header>
      <Modal.Body className={s.form}>
        {formErrors.error && <div className={s.formError} role="alert">{formErrors.error}</div>}

        <Form.Label>User ID</Form.Label>
        <Form.Control
          autoComplete="blah"
          placeholder=""
          name="userid"
          value={userForm.userid}
          onChange={handleChange}
        />
        <Form.Label>Email</Form.Label>
        <Form.Control
          autoComplete="blah"
          type="email"
          placeholder="name@example.com"
          name="email"
          value={userForm.email}
          onChange={handleChange}
        />

        <Form.Group controlId="formPasswordRepeat" className={s.group}>
          <Form.Label>Password</Form.Label>
          <Form.Control
            autoComplete="blah"
            type="password"
            placeholder="Password"
            value={userForm.newPassword}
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
