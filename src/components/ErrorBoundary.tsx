import {t as trUi} from "../uiLang";
import React from "react";

interface State { error: Error | null }

/** Keeps a malformed persisted value or a render bug from leaving a blank window. */
export default class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("UI_CRASH", error.message, info.componentStack);
  }

  reset = () => this.setState({ error: null });

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 24, fontFamily: "Tahoma, sans-serif" }}>
        <h2 style={{ marginTop: 0 }}>{trUi("Portico hit an unexpected error")}</h2>
        <p>{trUi("The interface was kept alive so saved data is not lost. You can retry, or reload the window.")}</p>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, opacity: 0.75 }}>{this.state.error.message}</pre>
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button onClick={this.reset}>{trUi("Try again")}</button>
          <button onClick={() => window.location.reload()}>{trUi("Reload window")}</button>
        </div>
      </div>
    );
  }
}