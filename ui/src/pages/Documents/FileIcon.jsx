import { LuCloud, LuHardDrive, LuTrash2 } from "react-icons/lu";
import FolderIcon from "../../components/FolderIcon";
import FileTypeIcon from "../../components/FileTypeIcon";

// Thin wrapper kept so old imports work. Special tree roots use line icons.
const special = { device: LuHardDrive, trash: LuTrash2, cloud: LuCloud };

export default function FileIcon({ file, size = 20 }) {
  const Special = file.icon && (special[file.icon] || LuHardDrive);
  return (
    <span style={{ display: 'inline-flex', marginRight: 8, verticalAlign: 'middle' }}>
      {Special ? <Special size={size} strokeWidth={1.5} />
        : file.isFolder ? <FolderIcon size={size} shared={!!file.shared} />
        : <FileTypeIcon type={file.type} size={size} />}
    </span>
  );
}
