import { useEffect, useState } from "react";
import { savedLabel } from "../lib/savedLabel.ts";
import { retryDocumentSave } from "../services/net.ts";
import { useEditor } from "../state/store.ts";
import styles from "./TopBar.module.css";

/** La fecha del commit solo se muestra tras la confirmación de escritura de esa revisión. */
export function SaveState() {
  const docId = useEditor(s => s.docId);
  const [development] = useState(() => new URLSearchParams(location.search).get("workspace") === "development");
  const updatedAt = useEditor(s => s.doc?.meta?.updatedAt);
  const connected = useEditor(s => s.connected);
  const status = useEditor(s => s.saveStatus);
  const [now, setNow] = useState(() => Date.now());
  const label = status === "saved" ? savedLabel(updatedAt, now) : null;
  const nextInMs = label?.nextInMs ?? null;

  // Un commit nuevo cambia `updatedAt`: se vuelve a medir desde ya.
  useEffect(() => { setNow(Date.now()); }, [updatedAt]);
  useEffect(() => {
    if (nextInMs === null || !connected) return;
    const timer = setTimeout(() => setNow(Date.now()), nextInMs + 50);
    return () => clearTimeout(timer);
  }, [nextInMs, connected, now]);

  if (connected && status === "failed") return <span className={styles.saveFailure}>
    <span role="alert">Sin guardar</span>
    <button type="button" onClick={retryDocumentSave} title="Volver a guardar los cambios en este equipo">Reintentar</button>
  </span>;
  const text = !connected ? "Sin conexión" : status === "pending" ? "Guardando…" : label?.text;
  if (!text) return null;
  const file = docId ? (development ? "documents/" : "") + docId + ".jav" : "";
  const date = connected && label && updatedAt ? new Date(updatedAt).toLocaleString("es") : "";
  return <span role="status" aria-live="polite" className={styles.saveState}
    title={[file, date].filter(Boolean).join(" · ")}>{text}{development && " · Desarrollo"}</span>;
}
