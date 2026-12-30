import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { AgentProvider, ChatThread, ProviderInfo } from "../../../core/agents/chat.ts";
import type { LaunchAttachment, LaunchSpec } from "../../../core/agents/group.ts";
import type { AgentSettings } from "../../../core/agents/settings.ts";
import { appliedStyleId } from "../../../core/library/styles/variables.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { nodeEl } from "../../lib/dom.ts";
import { withMaterialized } from "../../lib/canvasMount.ts";
import { useEditor } from "../../state/store.ts";
import { requestTeam, showError } from "../../services/net.ts";
import { consumeDraft, draftSnapshot } from "../../services/attachments.ts";
import { teamCheck, teamReadonly, toTeamRequest } from "./teamLaunch.ts";
import { runningGroupCount } from "./groupModel.ts";
import {
  initialDraft,
  launchBlocker,
  modelCatalog,
  multiPrefsOf,
  setAppliedStyle,
  sourceProblem,
  targetOptions,
  toLaunchSpec,
  variantSource,
  type LaunchDraft,
  type VariantSource,
} from "./launchModel.ts";
import { idleDraft } from "./executionModel.ts";
import type { ParallelIntent } from "./parallelIntent.ts";
import { withMentionIds } from "./mentions.ts";
import { isSingle } from "./launchFlags.ts";
import type { Prefs } from "./prefs.ts";
import type { ComposerThread } from './composerThread.ts';

const appliedOf = (doc: JavDocument | null) => (doc ? appliedStyleId(doc) : null);
const NO_THREADS: Record<string, ChatThread> = {};

/**
 * Borrador del lanzador en Variantes para «Pedir variantes…» del menú contextual (spec 019): lo recordado, con el
 * modelo preferido (es siempre una conversación nueva) y al menos 2 filas.
 */
export function variantsDraft(prefs: Prefs, providers: readonly ProviderInfo[], doc: JavDocument | null): LaunchDraft {
  const catalog = modelCatalog(Object.fromEntries(providers.map((p) => [p.id, p.available])));
  const base = { provider: prefs.provider, settings: prefs.settings[prefs.provider] };
  return initialDraft({ ...prefs.multi, mode: "variants" }, base, catalog, { appliedStyle: appliedOf(doc) });
}

/**
 * Tamaño del origen en el canvas, para orígenes `fill`/`hug` (el servidor lo usa si no hay número). `offsetWidth`
 * es la caja de layout sin transformar: no depende del zoom ni de la rotación. null si no está pintado.
 */
function measureSource(id: string): { width: number; height: number } | null {
  const el = nodeEl(id);
  return el && el.offsetWidth > 0 && el.offsetHeight > 0 ? { width: el.offsetWidth, height: el.offsetHeight } : null;
}

interface Input {
  /** Borrador del lanzador (null = un solo agente). Vive en `AgentChat`. */
  multi: LaunchDraft | null;
  setMulti: (draft: LaunchDraft | null) => void;
  thread: ComposerThread | undefined;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Proveedor y ajustes del compositor: base del borrador inicial y de los permisos. */
  provider: AgentProvider;
  settings: AgentSettings;
  /** Encargo común (el texto del área). */
  text: string;
  uploading: boolean;
  /** Imágenes en la bandeja (un equipo no las admite). */
  images: number;
  /** Devuelve el foco al área de texto al entrar o salir con la persona. */
  focus: () => void;
}

/**
 * Modo grupo del compositor (spec 021 · «Lanzar varios agentes»): conecta el borrador puro de `launchModel` con
 * el store (proveedores, documento, selección, hilos) y las preferencias. El compositor solo pinta y envía.
 */
export function useGroupLaunch({ multi, setMulti, thread, prefs, setPrefs, provider, settings, text, uploading, images, focus }: Input) {
  const providers = useEditor((s) => s.providers);
  const connected = useEditor((s) => s.connected);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  // El compositor individual no necesita rehacerse por tokens de los otros agentes.
  const threads = useEditor((s) => multi ? s.threads : NO_THREADS);
  // Entre `agent:launch` y su respuesta: Lanzar queda deshabilitado con «Lanzando…».
  const [launching, setLaunching] = useState(false);
  // Tras un intento de lanzar, las partes vacías se marcan (antes no es un error).
  const [showErrors, setShowErrors] = useState(false);

  const available = useMemo(() => Object.fromEntries(providers.map((p) => [p.id, p.available])), [providers]);
  const catalog = useMemo(() => modelCatalog(available), [available]);
  const mode = multi?.mode ?? "split";
  const targets = useMemo(() => targetOptions(doc, selection, mode), [doc, selection, mode]);
  // Variantes: el origen es la selección de cada momento (la ayuda y «Pedir» se actualizan si cambia).
  const count = multi?.rows.length ?? 0;
  const source = useMemo<VariantSource | null>(
    () => (mode === "variants" ? variantSource(doc, selection, count) : null),
    [mode, doc, selection, count],
  );
  const applied = useMemo(() => appliedOf(doc), [doc]);
  // «Explorar variaciones» pide un frame seleccionado: con motivo si no lo hay (se calcula para 1 variación).
  const exploreProblem = useMemo(() => sourceProblem(variantSource(doc, selection, 1)), [doc, selection]);
  // Lo que enseña el popover «Ejecución» sin grupo: lo recordado con un agente y sin variaciones.
  const idle = useMemo(
    () => idleDraft(prefs.multi, { provider, settings }, catalog, applied),
    [prefs.multi, provider, settings, catalog, applied],
  );
  // Si la persona aplica otro estilo con el lanzador abierto, el borrador lo sabe (la fila nueva lo salta).
  useEffect(() => {
    if (multi && multi.appliedStyle !== applied) setMulti(setAppliedStyle(multi, applied));
  }, [multi, applied, setMulti]);
  // «Mejorar el frame»: el destino sale de la selección o del encargo. Con el popover cerrado y fuera de ese modo no
  // se calcula; el texto va diferido para no recorrer el documento en cada tecla.
  const taskNow = useDeferredValue(text);
  const teamOn = !!multi?.team;
  const team = useMemo(() => (teamOn ? teamCheck(doc, docId, selection, taskNow, pageId) : null), [teamOn, doc, docId, selection, taskNow, pageId]);
  /** Motivo por el que no hay equipo posible ahora (null = se puede). Lo lee el popover al abrirse. */
  const teamProblem = () => teamCheck(doc, docId, selection, text, pageId).problem;
  const blocker = multi
    ? launchBlocker(multi, {
        connected, uploading, launching, task: text, permissions: settings.permissions, available, runningGrouped: runningGroupCount(threads), source,
        ...(team ? { team: { check: team, readonlyReason: teamReadonly(prefs.role, settings), images } } : {}),
      })
    : null;

  /**
   * Cambio del lanzador: modo, nº, tamaño de pantalla, eje, juez y «Una a una» se recuerdan (partes, direcciones y
   * estilos no). Un agente y sin variaciones deja el modo grupo (el compositor de siempre).
   */
  const update = (next: LaunchDraft) => {
    const { fromText: _, ...own } = next;
    setMulti(isSingle(next) ? null : own);
    const was = prefs.multi;
    const saved = multiPrefsOf(next, was);
    if (saved.mode !== was.mode || saved.count !== was.count || saved.preset !== was.preset || saved.axis !== was.axis || saved.judge !== was.judge || saved.sequential !== was.sequential || saved.team !== was.team) {
      setPrefs({ multi: saved });
    }
  };
  const enter = () => {
    if (thread) return;
    setShowErrors(false);
    // Desde el menú «+»: al menos dos agentes (con uno no habría grupo).
    setMulti(initialDraft({ ...prefs.multi, count: Math.max(2, prefs.multi.count) }, { provider, settings }, catalog, { appliedStyle: applied }));
    focus();
  };
  /**
   * Lanzador para lo que pide el texto («haz 3 variantes», «con 6 agentes»). Las variantes parten del frame
   * seleccionado; sin él son versiones separadas del mismo encargo. No se recuerda: es de este mensaje.
   */
  const fromIntent = (intent: ParallelIntent): LaunchDraft => {
    const mode = intent.kind === "split" ? "split" : exploreProblem ? "compare" : "variants";
    const draft = initialDraft({ ...prefs.multi, mode, count: intent.count, axis: intent.axis, team: false, sequential: false }, { provider, settings }, catalog, { appliedStyle: applied });
    // Versiones del mismo encargo: con el modelo elegido, no repartidas entre modelos.
    return mode === "compare" ? { ...draft, rows: draft.rows.map((r) => ({ ...r, provider, model: settings.model, effort: draft.rows[0]!.effort })) } : draft;
  };
  /** Sale del modo grupo. `quiet`: sin mover el foco (tras lanzar, el chat ya abrió al primer agente). */
  const exit = (quiet = false) => {
    setMulti(null);
    setShowErrors(false);
    if (!quiet) focus();
  };
  /**
   * `LaunchSpec` del borrador actual (el grupo siempre lanza Diseñadores; la crítica es la del compositor). En
   * Variantes el origen es la selección al pedir, con su tamaño medido en el canvas.
   */
  const spec = async (draft: LaunchDraft, attachments: LaunchAttachment[]): Promise<LaunchSpec> => {
    const origin = source && "id" in source ? source : null;
    const before = useEditor.getState();
    const sourceSize = origin ? await withMaterialized({ ids: [origin.id] }, () => measureSource(origin.id)) : null;
    const current = useEditor.getState();
    if (current.doc !== before.doc || current.pageId !== before.pageId) throw new Error("El documento cambió mientras se preparaba el grupo. Vuelve a intentarlo.");
    return toLaunchSpec(draft, {
      task: withMentionIds(text),
      permissions: settings.permissions,
      settings: prefs.settings,
      options: targets,
      review: prefs.review,
      experiment: prefs.experiment,
      withSelection: prefs.withSelection,
      attachments,
      agentNames: prefs.agentNames,
      source: origin,
      sourceSize,
    });
  };

  /**
   * Inicia el equipo coordinado (spec 062) en vez de un grupo: mismo contrato que el formulario de la pestaña
   * Equipo, retirada. Los errores salen por `showError`; el borrador solo se vacía si el servidor lo acepta.
   */
  const launchTeam = async (draft: LaunchDraft) => {
    const check = teamCheck(doc, docId, selection, text, pageId);
    if (!check.target) return showError(check.problem);
    // La bandeja activa puede cambiar antes del ACK: se fija la de origen y el texto enviado (#32).
    const origin = draftSnapshot();
    setLaunching(true);
    try {
      await requestTeam(toTeamRequest(draft, { task: withMentionIds(text), target: check.target, budgetUsd: prefs.settings[draft.rows[0]!.provider]?.budgetUsd }));
      consumeDraft(origin);
      exit(true);
    } catch (e) {
      showError(e instanceof Error ? e.message : String(e));
    } finally {
      setLaunching(false);
    }
  };

  return { threads, teamProblem, launchTeam, catalog, targets, source, idle, exploreProblem, blocker, launching, setLaunching, showErrors, setShowErrors, update, enter, fromIntent, exit, spec };
}
