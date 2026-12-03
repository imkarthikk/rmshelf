import React from "react";
import s from "./shell/Shell.module.scss";

class ErrorBoundary extends React.Component {
  state = { hasError: false, errorMessage: null };

  // A fake logging service
  logErrorToServices = console.log;

  static getDerivedStateFromError(error) {
    // Update state so the next render will show the fallback UI.
    return { hasError: true, errorMessage: error?.toString() };
  }

  componentDidCatch(error, info) {
    this.logErrorToServices(error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      // You can render any custom fallback UI
      return (
        <div className={s.message} role="alert">
          <h1>Something went wrong</h1>
          <p>{this.state.errorMessage}</p>
          <button type="button" className={s.messageAction} onClick={() => window.location.reload()}>Reload</button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
