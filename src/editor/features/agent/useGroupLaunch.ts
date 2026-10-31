import { useMemo, useState } from "react";
import type { AgentProvider, ChatThread } from "../../../core/agents/chat.ts";
import type { LaunchAttachment, LaunchSpec } from "../../../core/agents/group.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { useEditor } from "../../state/store.ts";
import { runningGroupCount } from "./groupModel.ts";
import { initialDraft, launchBlocker, modelCatalog, multiPrefsOf, targetOptions, toLaunchSpec, type LaunchDraft } from "./launchModel.ts";
import type { Prefs } from "./prefs.ts";

interface Input {
  /** Borrador del lanzador (null = un solo agente). Vive en `AgentChat`. */
  multi: LaunchDraft | null;
  setMulti: (draft: LaunchDraft | null) => void;
  thread: ChatThread | undefined;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Proveedor y ajustes del compositor: base del borrador inicial y de los permisos. */
  provider: AgentProvider;
  settings: AgentSettings;
  /** Encargo común (el texto del área). */
  text: string;
  uploading: boolean;
  /** Devuelve el foco al área de texto al entrar o salir con la persona. */
  focus: () => void;
}

/**
 * Modo grupo del compositor (spec 017 · «Lanzar varios agentes»): conecta el borrador puro de `launchModel` con
 * el store (proveedores, documento, selección, hilos) y las preferencias. El compositor solo pinta y envía.
 */
export function useGroupLaunch({ multi, setMulti, thread, prefs, setPrefs, provider, settings, text, uploading, focus }: Input) {
  const providers = useEditor((s) => s.providers);
  const connected = useEditor((s) => s.connected);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const threads = useEditor((s) => s.threads);
  // Entre `agent:launch` y su respuesta: Lanzar queda deshabilitado con «Lanzando…».
  const [launching, setLaunching] = useState(false);
  // Tras un intento de lanzar, las partes vacías se marcan (antes no es un error).
  const [showErrors, setShowErrors] = useState(false);

  const available = useMemo(() => Object.fromEntries(providers.map((p) => [p.id, p.available])), [providers]);
  const catalog = useMemo(() => modelCatalog(available), [available]);
  const mode = multi?.mode ?? "split";
  const targets = useMemo(() => targetOptions(doc, selection, mode), [doc, selection, mode]);
  const blocker = multi
    ? launchBlocker(multi, { connected, uploading, launching, task: text, permissions: settings.permissions, available, runningGrouped: runningGroupCount(threads) })
    : null;

  /** Cambio del lanzador: modo, nº de agentes y tamaño de pantalla se recuerdan (las partes no). */
  const update = (next: LaunchDraft) => {
    setMulti(next);
    const saved = multiPrefsOf(next);
    const was = prefs.multi;
    if (saved.mode !== was.mode || saved.count !== was.count || saved.preset !== was.preset) setPrefs({ multi: saved });
  };
  const enter = () => {
    if (thread) return;
    setShowErrors(false);
    setMulti(initialDraft(prefs.multi, { provider, settings }, catalog));
    focus();
  };
  /** Sale del modo grupo. `quiet`: sin mover el foco (tras lanzar, el chat ya abrió al primer agente). */
  const exit = (quiet = false) => {
    setMulti(null);
    setShowErrors(false);
    if (!quiet) focus();
  };
  /** `LaunchSpec` del borrador actual (el grupo siempre lanza Diseñadores; la crítica es la del compositor). */
  const spec = (draft: LaunchDraft, attachments: LaunchAttachment[]): LaunchSpec =>
    toLaunchSpec(draft, {
      task: text,
      permissions: settings.permissions,
      settings: prefs.settings,
      options: targets,
      review: prefs.review,
      withSelection: prefs.withSelection,
      attachments,
      agentNames: prefs.agentNames,
    });

  return { threads, catalog, targets, blocker, launching, setLaunching, showErrors, setShowErrors, update, enter, exit, spec };
}
