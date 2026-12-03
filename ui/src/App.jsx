import { Suspense, lazy, useEffect } from "react";
import { BrowserRouter as Router, Redirect, Route, Switch, useLocation } from "react-router-dom";
import { ToastContainer } from 'react-toastify';

import apiService from "./services/api.service";
import { AuthProvider, useAuthState } from "./common/useAuthContext";
import Role from "./common/Role";
import { PrivateRoute } from "./components/PrivateRoute";
import AppShell from "./components/shell/AppShell";
import { pageTitle } from "./components/shell/nav";

import Login from "./pages/Login";
import Home from "./pages/Home";
import NoMatch from "./pages/404";
const Connect = lazy(() => import("./pages/Connect"));
const Documents = lazy(() => import("./pages/Documents"));
const Settings = lazy(() => import("./pages/Settings"));
const Admin = lazy(() => import("./pages/Admin"));
const ScreenShare = lazy(() => import("./pages/ScreenShare"));

import "react-toastify/dist/ReactToastify.css";

import "./App.scss"


// Every route sets the tab title: "<Page> · rM Shelf".
function TitleSync() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = `${pageTitle(pathname)} · rM Shelf`;
  }, [pathname]);
  return null;
}

// Signed-in pages live inside the shell. Signed-out visitors go to /login and come back after.
function ShellRoutes({ location }) {
  const { state: { user } } = useAuthState();
  if (!user) return <Redirect to={{ pathname: "/login", state: { from: location } }} />;
  return (
    <AppShell>
      {/* Heavy pages load on first visit; Home stays in the main bundle. */}
      <Suspense fallback={null}>
      <Switch>
        <PrivateRoute exact path="/" component={Home} />
        <PrivateRoute path="/documents/:itemId?" component={Documents} />
        <PrivateRoute path="/connect" component={Connect} />
        <PrivateRoute path="/pair/app" component={Connect} />
        <PrivateRoute path="/pair" component={Connect} />
        <PrivateRoute path="/settings" component={Settings} />
        <Redirect from="/profile" to="/settings/account" />
        <Redirect from="/integrations" to="/settings/integrations" />
        <Redirect from="/admin/storage" to="/settings/storage" />
        <PrivateRoute path="/screenshare" component={ScreenShare} />
        <PrivateRoute path="/admin" roles={[Role.Admin]} component={Admin} />
      </Switch>
      </Suspense>
    </AppShell>
  );
}

const SHELL_PATHS = ["/documents", "/connect", "/pair", "/settings", "/profile", "/integrations", "/screenshare", "/admin"];

export default function App() {

  useEffect(() => {
    apiService.checkLogin()
  }, [])

  return (
    <>
      <AuthProvider>
        <Router>
          <TitleSync />
          <Switch>
            <Route path="/login" component={Login} />
            <Route exact path="/" component={ShellRoutes} />
            <Route path={SHELL_PATHS} component={ShellRoutes} />
            <Route component={NoMatch} />
          </Switch>
        </Router>
      </AuthProvider>
      <ToastContainer position="bottom-left" autoClose={3000} hideProgressBar newestOnTop />
    </>
  );
}
