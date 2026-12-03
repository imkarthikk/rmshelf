import { LuUpload } from "react-icons/lu";
import apiservice from "../../services/api.service";
import s from "./Documents.module.scss";

export const ACCEPT = {
  "application/pdf": [],
  "application/zip": [".zip", ".rmdoc"],
  "application/epub+zip": [],
};
export const MAX_SIZE = 1024 ** 3; // 1GB

// Resolves true when everything was uploaded, false when the user declined an overwrite.
export async function uploadFilesInBatches(files, uploadFolder, batchSize = 100) {
  for (let done = 0; done < files.length; done += batchSize) {
    const batch = files.slice(done, done + batchSize);
    try {
      await apiservice.upload(uploadFolder, batch);
    } catch (e) {
      if (e.status === 409 && e.docId) {
        if (!window.confirm(`${e.message}\n\nOverwrite?`)) return false;
        await apiservice.deleteDocument(e.docId);
        await apiservice.upload(uploadFolder, batch);
        continue;
      }
      throw e;
    }
  }
  return true;
}

export function DropOverlay({ folderName, reject }) {
  return (
    <div className={`${s.dropOverlay} ${reject ? s.reject : ""}`} aria-live="polite">
      <div className={s.dropBadge}><LuUpload size={24} /></div>
      <div className={s.dropTitle}>{reject ? "That file type can’t be uploaded" : `Drop to upload to ${folderName}`}</div>
      <div className={s.dropBody}>PDF, EPUB and .rmdoc files, up to 1 GB each</div>
    </div>
  );
}
