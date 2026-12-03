import { useEffect, useRef, useState } from "react";
import { NavLink, useHistory } from "react-router-dom";
import * as Menu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, CircleHelp, LogOut, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings, Sun, Upload } from "lucide-react";
import { useTheme } from "../../lib/theme";
import Logo from "./Logo";
import { ADMIN, HELP_URL, MAIN, SETTINGS_ROW, isAdminUser } from "./nav";
import s from "./Shell.module.scss";

export const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
const FOLD_KEY = "rmshelf:rail-collapsed";
const THEMES = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function readFolds() {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY)) || [];
  } catch {
    return [];
  }
}

function Tip({ label, kbd, side = "bottom", children }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side={side} sideOffset={6} className={s.tooltip}>
          {label}
          {kbd && <kbd className={s.tipKbd}>{kbd}</kbd>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// Collapsed rail: the label is hidden, so a tooltip names the row.
const tipped = (rail, label, el) => (rail ? <Tip label={label} side="right">{el}</Tip> : el);

function Row({ to, label, icon: Icon, exact, also, rail }) {
  return tipped(rail, label,
    <NavLink
      to={to}
      exact={exact}
      className={s.row}
      activeClassName=""
      isActive={(match, loc) => !!match || (also || []).some((p) => loc.pathname.startsWith(p))}
    >
      <Icon strokeWidth={1.5} aria-hidden="true" />
      <span className={s.label}>{label}</span>
    </NavLink>
  );
}

function HelpRow({ rail }) {
  return tipped(rail, "Help",
    <a className={s.row} href={HELP_URL} target="_blank" rel="noreferrer">
      <CircleHelp strokeWidth={1.5} aria-hidden="true" />
      <span className={s.label}>Help</span>
      <span className={s.srOnly}> (opens in a new tab)</span>
      <ArrowUpRight className={s.external} strokeWidth={1.5} aria-hidden="true" />
    </a>
  );
}

function Switcher() {
  const history = useHistory();
  return (
    <Menu.Root>
      <Menu.Trigger className={s.switcher} aria-label="rM Shelf menu">
        <Logo className={s.logo} />
        <span className={s.truncate}>rM Shelf</span>
        <ChevronDown className={s.chev} size={14} strokeWidth={1.5} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className={s.menu} align="start" sideOffset={4}>
          <Menu.Label className={s.menuLabel} title={location.host}>{location.host}</Menu.Label>
          <Menu.Item className={s.item} onSelect={() => history.push(SETTINGS_ROW.to)}>
            <Settings strokeWidth={1.5} aria-hidden="true" /> Settings
          </Menu.Item>
          <Menu.Item className={s.item} onSelect={() => window.open(HELP_URL, "_blank", "noopener")}>
            <CircleHelp strokeWidth={1.5} aria-hidden="true" /> Help
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function UserMenu({ user, onLogout }) {
  const history = useHistory();
  const trigger = useRef(null);
  const [theme, setTheme] = useTheme();
  const email = user.Email || user.UserID || "";
  // the reveal grows from the user menu (§4)
  const pickTheme = (v) => setTheme(v, { currentTarget: trigger.current });

  return (
    <Menu.Root>
      <Menu.Trigger ref={trigger} className={s.user} title={email}>
        <span className={s.avatar} aria-hidden="true">{(email[0] || "?").toUpperCase()}</span>
        <span className={s.truncate}>{email}</span>
        <ChevronDown className={s.chev} size={14} strokeWidth={1.5} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className={s.menu} side="top" align="start" sideOffset={4}>
          <Menu.Label className={s.menuLabel} title={email}>{email}</Menu.Label>
          <Menu.Item className={s.item} onSelect={() => history.push(SETTINGS_ROW.to)}>
            <Settings strokeWidth={1.5} aria-hidden="true" /> Settings
          </Menu.Item>
          <Menu.Sub>
            <Menu.SubTrigger className={s.item}>
              <Sun strokeWidth={1.5} aria-hidden="true" /> Theme
              <ChevronRight className={s.itemEnd} size={14} strokeWidth={1.5} aria-hidden="true" />
            </Menu.SubTrigger>
            <Menu.Portal>
              <Menu.SubContent className={`${s.menu} ${s.subMenu}`} sideOffset={6} alignOffset={-5}>
                <Menu.RadioGroup value={theme} onValueChange={pickTheme}>
                  {THEMES.map(({ value, label, icon: Icon }) => (
                    <Menu.RadioItem key={value} value={value} className={s.item}>
                      <Icon strokeWidth={1.5} aria-hidden="true" /> {label}
                      <Menu.ItemIndicator className={s.itemEnd}>
                        <Check size={14} strokeWidth={1.5} aria-hidden="true" />
                      </Menu.ItemIndicator>
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Menu.SubContent>
            </Menu.Portal>
          </Menu.Sub>
          <Menu.Item className={s.item} onSelect={() => window.open(HELP_URL, "_blank", "noopener")}>
            <CircleHelp strokeWidth={1.5} aria-hidden="true" /> Help
          </Menu.Item>
          <Menu.Separator className={s.separator} />
          <Menu.Item className={s.item} onSelect={onLogout}>
            <LogOut strokeWidth={1.5} aria-hidden="true" /> Log out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

// Hidden scrollbar with a 24px edge fade only where the list continues (§2.3).
function useFade(ref) {
  const [fade, setFade] = useState("");
  useEffect(() => {
    const el = ref.current;
    const update = () => {
      const top = el.scrollTop > 0;
      const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setFade(top && bottom ? "both" : top ? "top" : bottom ? "bottom" : "");
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [ref]);
  return fade;
}

// `collapsed` + `onToggle` only on the desktop aside; the phone drawer is always full width.
export default function Sidebar({ user, onSearch, onUpload, onLogout, collapsed, onToggle }) {
  const nav = useRef(null);
  const fade = useFade(nav);
  const [folds, setFolds] = useState(readFolds);
  const side = collapsed ? "right" : "bottom";
  const adminFolded = !collapsed && folds.includes("admin");
  const toggleAdmin = () => {
    const next = adminFolded ? folds.filter((f) => f !== "admin") : [...folds, "admin"];
    setFolds(next);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(next));
    } catch { /* storage blocked: fold lasts for this visit */ }
  };

  return (
    <div className={s.sidebar} data-collapsed={collapsed || undefined}>
      <div className={s.header}>
        <Switcher />
        <Tip label="Search" kbd={`${MOD}K`} side={side}>
          <button type="button" className={s.iconBtn} onClick={onSearch} aria-label="Search" aria-keyshortcuts="Meta+K Control+K">
            <Search size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </Tip>
        <Tip label="Upload" side={side}>
          <button type="button" className={s.iconBtn} onClick={onUpload} aria-label="Upload">
            <Upload size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </Tip>
        {onToggle && (
          <Tip label={collapsed ? "Expand sidebar" : "Collapse sidebar"} kbd={`${MOD}B`} side={side}>
            <button
              type="button"
              className={s.iconBtn}
              onClick={onToggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-keyshortcuts="Meta+B Control+B"
            >
              {collapsed
                ? <PanelLeftOpen size={16} strokeWidth={1.5} aria-hidden="true" />
                : <PanelLeftClose size={16} strokeWidth={1.5} aria-hidden="true" />}
            </button>
          </Tip>
        )}
      </div>

      <nav ref={nav} className={s.nav} data-fade={fade} aria-label="Main">
        <div className={s.group}>
          {MAIN.map((n) => <Row key={n.to} {...n} rail={collapsed} />)}
        </div>
        {isAdminUser(user) && (
          <div className={s.group}>
            <button type="button" className={s.section} aria-expanded={!adminFolded} aria-controls="nav-admin" onClick={toggleAdmin} disabled={collapsed}>
              Admin
              <ChevronDown strokeWidth={1.5} aria-hidden="true" />
            </button>
            <div id="nav-admin" className={s.fold} data-folded={adminFolded || undefined}>
              <div>{ADMIN.map((n) => <Row key={n.to} {...n} rail={collapsed} />)}</div>
            </div>
          </div>
        )}
        <div className={`${s.group} ${s.bottom}`}>
          <Row {...SETTINGS_ROW} rail={collapsed} />
          <HelpRow rail={collapsed} />
        </div>
      </nav>

      <div className={s.footer}>
        <UserMenu user={user} onLogout={onLogout} />
      </div>
    </div>
  );
}
