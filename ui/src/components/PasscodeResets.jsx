import { useEffect, useState } from "react";
import Button from "react-bootstrap/Button";
import { LuKeyRound } from "react-icons/lu";

import apiservice from "../services/api.service";
import { useAuthState } from "../common/useAuthContext";
import s from "./shell/Shell.module.scss";

export default function PasscodeResets() {
  const { state: { user } } = useAuthState();
  const [resets, setResets] = useState([]);
  const [error, setError] = useState("");

  const load = () => {
    apiservice
      .listPasscodeResets()
      .then((list) => { setResets(list || []); setError(""); })
      // a network blip (server restarting) is not worth a banner: the next poll retries
      .catch((e) => { if (!(e instanceof TypeError)) setError(e.toString()); });
  };

  useEffect(() => {
    if (!user) {
      setResets([]);
      return;
    }
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [user]);

  const approve = (uuid) => {
    apiservice
      .approvePasscodeReset(uuid)
      .then(load)
      .catch((e) => setError(e.toString()));
  };

  const dismiss = (uuid) => {
    apiservice
      .dismissPasscodeReset(uuid)
      .then(load)
      .catch((e) => setError(e.toString()));
  };

  if (!user) {
    return null;
  }
  if (error) {
    return (
      <div className={s.banners}>
        <div className="alert alert-danger mb-0" role="alert">Could not load passcode resets. {error}</div>
      </div>
    );
  }
  if (resets.length === 0) {
    return null;
  }

  return (
    <div className={s.banners}>
      {resets.map((r) => (
        <div key={r.RequestID} className={s.banner} role="status">
          <span className={s.bannerIcon}><LuKeyRound size={18} strokeWidth={1.5} /></span>
          <div className={s.bannerText}>
            <div className={s.bannerTitle}>{r.DeviceName || "A device"} wants to reset its passcode</div>
            <div className={s.bannerMeta}>
              {r.DeviceID} &middot; {new Date(r.Created).toLocaleString()}
            </div>
          </div>
          <div className={s.bannerActions}>
            <Button size="sm" variant="secondary" onClick={() => dismiss(r.RequestID)}>
              Dismiss
            </Button>
            <Button size="sm" variant="primary" onClick={() => approve(r.RequestID)}>
              Approve
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
