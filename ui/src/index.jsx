import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import "./index.css";

const domNode = document.getElementById('root');
const root = createRoot(domNode);
const render = (Page) => root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <Page />
    </ErrorBoundary>
  </React.StrictMode>);

// Dev-only primitive gallery: /__kit. The DEV guard drops it from production builds.
if (import.meta.env.DEV && location.pathname === "/__kit") import("./pages/Kit").then((m) => render(m.default));
else render(App);
