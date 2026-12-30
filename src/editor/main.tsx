import "@fontsource-variable/inter";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { ErrorBoundary } from "./ui/ErrorBoundary.tsx";
import { connect } from "./services/net.ts";

// Solo presentación: no otorga permisos ni identifica un origen de confianza.
if (new URLSearchParams(location.search).get("desktop") === "mac" && /Electron\//.test(navigator.userAgent)) {
  document.documentElement.dataset.javDesktop = "mac";
}

connect();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary part="el editor" className="fixed inset-0 bg-canvas">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
