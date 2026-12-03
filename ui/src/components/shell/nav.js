import { Activity, Folder, HardDrive, HeartPulse, House, Plug, ScreenShare, Settings, TabletSmartphone, User, Users } from "lucide-react";

export const HELP_URL = "https://github.com/imkarthikk/rmshelf";

export const MAIN = [
  { to: "/", label: "Home", icon: House, exact: true },
  { to: "/documents", label: "Files", icon: Folder },
  { to: "/connect", label: "Pair a tablet", icon: TabletSmartphone, also: ["/pair"] },
  { to: "/screenshare", label: "Screen share", icon: ScreenShare },
];

export const ADMIN = [
  { to: "/admin", label: "Members", icon: Users, exact: true },
  { to: "/admin/activity", label: "Activity", icon: Activity },
  { to: "/admin/health", label: "Health", icon: HeartPulse },
];

export const SETTINGS = [
  { to: "/settings/account", label: "Account", icon: User },
  { to: "/settings/storage", label: "Storage", icon: HardDrive, admin: true },
  { to: "/settings/integrations", label: "Integrations", icon: Plug },
];
export const SETTINGS_ROW = { to: "/settings", label: "Settings", icon: Settings };

export const isAdminUser = (user) => !!user?.Roles?.includes("Admin");

// Longest prefix first, so a child route never takes its parent's title.
const TITLES = [
  ["/settings/integrations", "Integrations"],
  ["/settings/account", "Account"],
  ["/settings/storage", "Storage"],
  ["/settings", "Settings"],
  ["/admin/activity", "Activity"],
  ["/admin/health", "Health"],
  ["/admin", "Members"],
  ["/documents", "Files"],
  ["/pair", "Pair a tablet"],
  ["/connect", "Pair a tablet"],
  ["/screenshare", "Screen share"],
  ["/login", "Log in"],
];

export function pageTitle(pathname) {
  if (pathname === "/") return "Home";
  const hit = TITLES.find(([p]) => pathname === p || pathname.startsWith(`${p}/`));
  return hit ? hit[1] : "Page not found";
}
