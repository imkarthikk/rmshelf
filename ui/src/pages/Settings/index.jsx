import { NavLink, Redirect, Route, Switch } from "react-router-dom";
import { HardDrive, Plug, User } from "lucide-react";
import { useAuthState } from "../../common/useAuthContext";
import Profile from "../Profile";
import Integrations from "../Integrations";
import Storage from "./Storage";
import s from "./Settings.module.scss";

const SECTIONS = [
  { to: "/settings/account", label: "Account", icon: User, component: Profile },
  { to: "/settings/storage", label: "Storage", icon: HardDrive, component: Storage, admin: true },
  { to: "/settings/integrations", label: "Integrations", icon: Plug, component: Integrations },
];

export default function Settings() {
  const { state: { user } } = useAuthState();
  const isAdmin = user.Roles?.includes("Admin");
  const sections = SECTIONS.filter((x) => !x.admin || isAdmin);

  return (
    <div className={s.page}>
      <h1 className={s.title}>Settings</h1>
      <div className={s.layout}>
        <nav className={s.nav} aria-label="Settings sections">
          {sections.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={s.item} activeClassName={s.on}>
              <Icon strokeWidth={1.5} aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className={s.body}>
          <Switch>
            {sections.map((x) => <Route key={x.to} path={x.to} component={x.component} />)}
            <Redirect to="/settings/account" />
          </Switch>
        </div>
      </div>
    </div>
  );
}
