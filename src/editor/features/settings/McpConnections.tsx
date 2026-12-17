import { useCallback, useEffect, useId, useRef, useState } from "react";
import { isT3Project, MCP_CLIENT_NAMES, MCP_CLIENTS, T3_ENVIRONMENT_SCOPE, type McpClient, type McpConnectionRequest, type McpConnectionState } from "../../../core/agents/mcpConnections.ts";
import { requestMcpConnection } from "../../services/net.ts";
import { connectionView } from "../../state/mcpConnections.ts";
import { Button } from "../../ui/arc/button/button.tsx";
import { Segmented } from "../../ui/fields.tsx";
import general from "./GeneralSettings.module.css";
import styles from "./McpConnections.module.css";

type Action = McpConnectionRequest["action"];

function CopyText({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copiado");
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus("Seleccionamos el texto para que puedas copiarlo.");
    }
  }
  return <div className={styles.copy}>
    <textarea ref={field} rows={text.includes("\n") ? 5 : 2} readOnly aria-label={label} value={text} />
    <div className={styles.actions}>
      <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>Copiar {label}</Button>
      <span role="status">{status}</span>
    </div>
  </div>;
}

function ClientRow({ client, connected }: { client: McpClient; connected: boolean }) {
  const name = MCP_CLIENT_NAMES[client];
  const host = client === "t3";
  const id = useId();
  const [project, setProject] = useState("");
  const [allProjects, setAllProjects] = useState(false);
  const [state, setState] = useState<McpConnectionState>();
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState("");
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; }, []);
  function resetTarget() {
    invalidate();
    setBusy(undefined);
    setError("");
    setState(undefined);
  }
  const valid = !host || allProjects || isT3Project(project);
  const run = useCallback(async (action: Action, target?: string, global = false) => {
    if (!connected) return;
    const ticket = ++generation.current;
    setBusy(action);
    setError("");
    try {
      const next = await requestMcpConnection({ client, action, ...(global ? { allProjects: true } : target ? { project: target } : {}) });
      if (ticket === generation.current && client === next.client) {
        setState(next);
        if (host && next.scope) {
          setAllProjects(next.scope === T3_ENVIRONMENT_SCOPE);
          if (next.scope !== T3_ENVIRONMENT_SCOPE) setProject(next.scope);
        }
      }
    } catch (err) {
      if (ticket !== generation.current) return;
      setState(undefined);
      setError(err instanceof Error ? err.message : "No se pudo consultar el estado.");
    } finally {
      if (ticket === generation.current) setBusy(undefined);
    }
  }, [connected, client, host]);
  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(() => { if (mounted) void run("status"); });
    return () => { mounted = false; invalidate(); };
  }, [invalidate, run]);
  useEffect(() => {
    if (!state?.challenge || busy || !connected) return;
    const timer = window.setTimeout(() => void run("status", project, allProjects), Math.max(0, state.challenge.expires - Date.now() + 50));
    return () => window.clearTimeout(timer);
  }, [busy, connected, project, allProjects, run, state?.challenge]);
  const view = connectionView(state ?? { client, availability: host ? "assisted" : "installed", registration: "unknown", scope: "" }, connected);
  const challenge = state?.challenge;
  const primary = view.primary;
  const location = allProjects ? " en cualquier proyecto de este entorno" : " en el proyecto " + project;
  const proof = challenge && `En una sesión nueva de ${name}${host ? location : ""}, llama a jav_get_state con ${JSON.stringify({ detail: "concise", verificationCode: challenge.code })}.`;
  const scope = host ? (allProjects ? "Conexión asistida · Todos los proyectos de este entorno" : "Conexión asistida · Solo el proyecto elegido")
    : (state?.availability === "installed" ? "CLI instalada · " : "") + "Usuario · Todos los proyectos";
  return <section aria-labelledby={id} className={general.row} data-mcp-client={client}>
    <div className={styles.summary}>
      <div>
        <h4 id={id}>{name}</h4>
        <p>{scope}</p>
        <p role="status" className={styles.status}>
          {busy && !state ? "Consultando…" : view.status}
          {connected && state?.verifiedAt && <> · {new Date(state.verifiedAt).toLocaleString("es", { dateStyle: "short", timeStyle: "short" })}</>}
        </p>
        <p>{view.capture}</p>
      </div>
      <div className={styles.actions}>
        <Button size="sm" type="button" variant="secondary" loading={busy === primary.action}
          disabled={!connected || (!!busy && busy !== primary.action) || (!valid && primary.action !== "status")}
          aria-label={primary.label + " · " + name} onClick={() => void run(primary.action, project, allProjects)}>{primary.label}</Button>
        {view.canDisconnect && <Button size="sm" type="button" variant="ghost" disabled={!!busy && busy !== "disconnect"}
          loading={busy === "disconnect"} aria-label={"Desconectar " + name} onClick={() => void run("disconnect")}>Desconectar</Button>}
      </div>
    </div>
    {host && <Segmented label="Alcance en T3" value={allProjects ? "all" : "project"}
      options={[{ value: "project", label: "Un proyecto" }, { value: "all", label: "Todos los proyectos" }]}
      onChange={value => {
        if (allProjects === (value === "all")) return;
        resetTarget();
        setAllProjects(value === "all");
      }} />}
    {host && !allProjects && <label className={styles.project}>ID del proyecto en T3
      <input value={project} autoComplete="off" spellCheck={false} maxLength={128} aria-invalid={!!project && !valid}
        onChange={event => {
          resetTarget();
          setProject(event.currentTarget.value.trim());
        }} />
      {!!project && !valid && <span role="alert">Usa el ID del proyecto de T3. El valor «environment» está reservado.</span>}
    </label>}
    {error && <p role="alert">{error}</p>}
    {state?.note && <p role="status">{state.note}</p>}
    {state?.registration === "conflict" && <p>La entrada jav-design tiene otra configuración y podría permitir escritura. Revísala en {name}. Jav la conservará sin cambios.</p>}
    {state?.registration === "existing" && <p>Esta entrada pertenece al usuario. Puedes retirarla desde {name}.</p>}
    {connected && challenge && proof && <div className={styles.proof} key={challenge.code}>
      {state.instructions && <>
        <p>Entrega esta solicitud a {name} y confirma el alcance allí.</p>
        <CopyText label="solicitud" text={state.instructions} />
      </>}
      <p>Envía esta prueba a la sesión nueva antes de las {new Date(challenge.expires).toLocaleTimeString("es")}. Después pulsa «Actualizar».</p>
      <CopyText label="prueba" text={proof} />
    </div>}
  </section>;
}

export default function McpConnections({ connected }: { connected: boolean }) {
  return <>{MCP_CLIENTS.map(client => <ClientRow key={client} client={client} connected={connected} />)}</>;
}
