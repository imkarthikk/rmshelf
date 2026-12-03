import { NavLink, Route, Switch } from "react-router-dom";
import UserList from "./UserList";
import Activity from "./Activity";
import Health from "./Health";
import s from "../Integrations/settings.module.scss";
import a from "./Activity.module.scss";

const Home = () => {
  return (
    <div className={s.page}>
      <nav className={a.tabs} aria-label="Admin sections">
        <NavLink exact to="/admin" className={a.tab} activeClassName={a.on}>Members</NavLink>
        <NavLink to="/admin/activity" className={a.tab} activeClassName={a.on}>Activity</NavLink>
        <NavLink to="/admin/health" className={a.tab} activeClassName={a.on}>Health</NavLink>
      </nav>
      <Switch>
        <Route path="/admin/activity" component={Activity} />
        <Route path="/admin/health" component={Health} />
        <Route component={UserList} />
      </Switch>
    </div>
  );
};

export default Home;
