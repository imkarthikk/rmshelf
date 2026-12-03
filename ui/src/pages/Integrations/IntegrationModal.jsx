import React, { useEffect, useState } from "react";
import Form from "react-bootstrap/Form";
import { Button, Modal } from "react-bootstrap";
import { LuInfo } from "react-icons/lu";
import s from "./settings.module.scss";
import apiService from "../../services/api.service";

const SOON = ["WebDAV", "FTP", "Dropbox", "Messaging webhook", "ICS Calendar"];

// New (no `integration`) or edit. Only "Directory in file system" works today (docs/UI_API.md).
export default function IntegrationModal({ integration, onSave, onClose }) {
  const [name, setName] = useState(integration?.Name || "");
  const [path, setPath] = useState(integration?.Path || "");
  const [root, setRoot] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiService.integrationroot()
      .then((d) => setRoot(d.root))
      .catch(() => setError({ info: true, text: "Only an admin can add or change a directory integration." }));
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!name.trim()) return setError({ text: "Name is required." });
    const body = { name: name.trim(), provider: "localfs", path: path.trim() };
    setBusy(true);
    try {
      if (integration) await apiService.updateintegration({ id: integration.ID, ...body });
      else await apiService.createintegration(body);
      onSave();
    } catch (e) {
      setError({ text: e.message || String(e), info: e.unavailable });
      setBusy(false);
    }
  }

  return (
    <Form onSubmit={handleSubmit} autoComplete="off">
      <Modal.Header closeButton>
        <Modal.Title className={s.modalTitle}>{integration ? "Edit integration" : "New integration"}</Modal.Title>
      </Modal.Header>
      <Modal.Body className={s.form}>
        {error && (
          <div className={`${s.formError} ${error.info ? s.formInfo : ""}`} role="alert">
            {error.info && <LuInfo size={16} aria-hidden="true" />}{error.text}
          </div>
        )}

        <Form.Label htmlFor="int-name">Name</Form.Label>
        <Form.Control id="int-name" placeholder="Books" value={name} autoFocus
          onChange={(e) => { setName(e.target.value); if (!error?.info) setError(null); }} />

        <Form.Label htmlFor="int-provider">Provider</Form.Label>
        <Form.Select id="int-provider" value="localfs" onChange={() => {}}>
          <option value="localfs">Directory in file system</option>
          {SOON.map((p) => <option key={p} disabled>{p} (coming soon)</option>)}
        </Form.Select>

        <Form.Label htmlFor="int-path">Folder</Form.Label>
        <Form.Control id="int-path" placeholder="Leave empty for the whole root" value={path}
          aria-describedby="int-path-hint" onChange={(e) => { setPath(e.target.value); if (!error?.info) setError(null); }} />
        <div id="int-path-hint" className={s.hint}>
          {root ? <>Folders live under <code>{root}</code>. A new folder is created for you.</> : " "}
        </div>
      </Modal.Body>
      <Modal.Footer className={s.footer}>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy || !root} aria-busy={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </Modal.Footer>
    </Form>
  );
}
