import type { ActorKind } from "../../core/agents/activityActor.ts";
import { useDrawing } from "./drawing.ts";
import { create } from "zustand";
import type { DocumentSaveStatus, PresenceEntry } from "../../core/editorProtocol.ts";
import type { ProviderCapabilities } from "../../core/agents/settings.ts";
import type { AgentProvider, ChatThread, ProviderInfo } from "../../core/agents/chat.ts";
import type { SkillError, SkillInfo } from "../../core/agents/skills.ts";
import type { JavDocument, JavNode, NodeProps } from "../../core/model/types.ts";
import type { PointRef } from "../../core/operations/pathEdit.ts";
import type { Box } from "../../core/model/crop.ts";
import type { Mat2 } from "../../core/model/transform.ts";
import { openPage } from "../services/net.ts";
import { endCanvasGesture } from "./canvasGesture.ts";

/** Formas de la barra «Formas» (spec 020 · D8). */
export type ShapeTool = "rect" | "line" | "arrow" | "ellipse" | "polygon" | "star";
export const SHAPE_TOOLS: readonly ShapeTool[] = ["rect", "line", "arrow", "ellipse", "polygon", "star"];
export const isShapeTool = (tool: string): tool is ShapeTool => (SHAPE_TOOLS as readonly string[]).includes(tool);

/** `note`: nota adhesiva (frame + texto, `features/whiteboard`). */
export type Tool = "select" | "frame" | "text" | "note" | "scale" | "interact" | "hand" | "zoom" | "pen" | ShapeTool;

/** Edición de puntos de un vector: capa, puntos seleccionados y sub-modo (Mover / Pluma). */
export interface PathEditState {
  id: string;
  points: PointRef[];
  mode: "move" | "pen";
}

/**
 * Modo recorte de una imagen (spec 023 · D7). `image` y `window` van en px locales del nodo (sin zoom, origen en su
 * esquina superior izquierda, sin girar): la imagen completa y la parte que se ve. Nada viaja al servidor hasta aplicar.
 */
export interface CropState {
  id: string;
  docId: string;
  pageId: string;
  status: "loading" | "ready" | "error";
  /** URL ya validada (`safeSrc`) con la que se pinta la capa. */
  src: string;
  /** Tamaño natural de la imagen; null hasta cargarla. */
  natural: { w: number; h: number } | null;
  image: Box;
  window: Box;
  /** Estado de partida: sin cambios respecto a él no se envía nada. */
  initial: { image: Box; window: Box };
  /** Caja del nodo en las coordenadas de su padre (sin girar) y su matriz propia, medidas al entrar. */
  box: Box;
  m: Mat2;
  /** Se coloca con X/Y (`isFreeChild`); en auto layout el recorte no escribe posición. */
  free: boolean;
}

function loadLastShape(): ShapeTool {
  try {
    const saved = localStorage.getItem("jav.lastShape");
    return saved && isShapeTool(saved) ? saved : "rect";
  } catch {
    return "rect";
  }
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface ActivityEntry {
  id: number;
  at: string;
  agent: string;
  summary: string;
  nodeIds: string[];
  docId: string;
  /** Página donde ocurrió (si el cambio fue en una página concreta). */
  pageId?: string;
  /** Tipo de actor decidido por el servidor según el origen. Sin él, `unknown`: nunca se anuncia como agente. */
  actor?: ActorKind;
}

export interface AgentPresence extends PresenceEntry {
  /** Número local de una sesión homónima. Nunca se envía como firma. */
  slot?: number;
  /** Momento en que llegó (reloj del editor). */
  at: number;
}

/** Preferencia booleana del lienzo guardada en localStorage (`fallback` si nunca se guardó). */
function loadFlag(key: string, fallback = true): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v !== "0";
  } catch {
    return fallback;
  }
}

function saveFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Sin almacenamiento: se recuerda solo en esta sesión.
  }
}

function loadFollow(): boolean {
  try {
    return localStorage.getItem("jav.follow") !== "0";
  } catch {
    return true;
  }
}

function loadPanels(): boolean {
  try {
    return localStorage.getItem("jav.panels.open") !== "0";
  } catch {
    return true;
  }
}

/** Vista de una página sin nada. */
export const EMPTY_CAMERA: Camera = { x: 80, y: 80, zoom: 1 };

const isEmptyCamera = (c: Camera) => c.x === EMPTY_CAMERA.x && c.y === EMPTY_CAMERA.y && c.zoom === EMPTY_CAMERA.zoom;

const cameraKey = (docId: string, pageId: string) => `jav.camera.${docId}.${pageId}`;

function isCamera(value: unknown): value is Camera {
  if (!value || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return [c.x, c.y, c.zoom].every((n) => typeof n === "number" && Number.isFinite(n)) && (c.zoom as number) > 0;
}

/** Cámara guardada de una página, o null si nunca se visitó (o no hay almacenamiento). */
export function loadCamera(docId: string, pageId: string): Camera | null {
  if (!docId || !pageId) return null;
  try {
    const raw = localStorage.getItem(cameraKey(docId, pageId));
    const value: unknown = raw ? JSON.parse(raw) : null;
    // Versiones anteriores guardaban la cámara de partida: no es un encuadre elegido, se centra el contenido.
    return isCamera(value) && !isEmptyCamera(value) ? { x: value.x, y: value.y, zoom: value.zoom } : null;
  } catch {
    return null;
  }
}

export function saveCamera(docId: string, pageId: string, camera: Camera) {
  if (!docId || !pageId) return;
  try {
    // La vista de una página vacía no la eligió nadie: al volver, ya con contenido, se encuadra.
    if (isEmptyCamera(camera)) return localStorage.removeItem(cameraKey(docId, pageId));
    localStorage.setItem(cameraKey(docId, pageId), JSON.stringify({ x: camera.x, y: camera.y, zoom: camera.zoom }));
  } catch {
    // Sin almacenamiento: la cámara se recuerda solo mientras la página está abierta.
  }
}

let cameraTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Cambios de estado al entrar en otra página (o documento): guarda la cámara de la saliente, vacía
 * selección, hover, edición de texto y parches, y restaura la cámara de la entrante o pide ajustar la vista.
 */
export function enterPage(state: Pick<EditorState, "docId" | "pageId" | "camera" | "fitRequest">, docId: string, pageId: string): Partial<EditorState> {
  endCanvasGesture();
  clearTimeout(cameraTimer);
  saveCamera(state.docId, state.pageId, state.camera);
  const camera = loadCamera(docId, pageId);
  return {
    docId,
    pageId,
    selection: [],
    hover: null,
    hoverDeep: false,
    editingText: null,
    pathEdit: null,
    patches: {},
    fitTarget: null,
    ...(camera ? { camera } : { fitRequest: state.fitRequest + 1 }),
    contextMenu: null,
    renaming: null,
  };
}

/** Menú contextual abierto: posición en pantalla y de dónde viene (cambia qué opciones tienen sentido). */
export interface ContextMenuState {
  x: number;
  y: number;
  source: "canvas" | "layers";
  /** Abierto con teclado: el foco entra a la primera opción y vuelve al cerrar. */
  keyboard?: boolean;
  /** Capas elegibles bajo el puntero (clic derecho en el lienzo): «Seleccionar capa». */
  layers?: { id: string; name: string; depth: number }[];
  /** Capas bajo el puntero que no caben en «Seleccionar capa». */
  layersMore?: number;
}

export interface DocInfo {
  id: string;
  name: string;
  updatedAt: string;
}

export type InspectorTab = "design" | "variables" | "agent" | "code" | "dev";

/** Skills del menú `/` (spec 022 · D4): la última lista que mandó el servidor (`agent:skills`). Sin cuerpos. */
export interface SkillsState {
  list: SkillInfo[];
  /** Carpeta de las skills propias en el servidor (`~/.jav-design/skills` o `JAV_SKILLS_DIR`). */
  dir: string;
  errors: SkillError[];
}

export interface EditorState {
  connected: boolean;
  saveStatus: DocumentSaveStatus | null;
  nativeDocumentFiles: boolean;
  docId: string;
  /** Página activa del documento abierto (la comparte el servidor con todas las ventanas). */
  pageId: string;
  doc: JavDocument | null;
  documents: DocInfo[];
  selection: string[];
  hover: string | null;
  /** El hover es el de ⌘/Ctrl (selección profunda): el lienzo muestra también su ruta. */
  hoverDeep: boolean;
  tool: Tool;
  /** Última forma elegida en «Formas» (el botón principal de la barra la repite). */
  lastShape: ShapeTool;
  /** Modo edición de puntos; null = normal. Cambiar de herramienta, selección o página sale. */
  pathEdit: PathEditState | null;
  /** Modo recorte de imagen; null = normal. Cambiar de selección, herramienta o página lo aplica (`cropActions`). */
  crop: CropState | null;
  camera: Camera;
  editingText: string | null;
  /** Cambios locales en curso (arrastre, redimensionado) antes de confirmarlos al servidor. */
  patches: Record<string, Partial<NodeProps>>;
  /** Lo que los agentes están escribiendo, encima de `doc` y solo para pintar (`state/drafts.ts`). */
  draftView: import("./drafts.ts").DraftView | null;
  activity: ActivityEntry[];
  timeline: (import("../../core/agents/activityJournal.ts").AgentTimeline & { gap?: boolean }) | null;
  flash: Record<string, { agent: string; until: number }>;
  /** Indexada por presenceKey; agent sigue siendo la etiqueta visible. */
  presence: Record<string, AgentPresence>;
  /** La cámara sigue al agente mientras trabaja. */
  follow: boolean;
  setFollow: (follow: boolean) => void;
  showGrid: boolean;
  setShowGrid: (show: boolean) => void;
  /** Imanes al mover (⌘ los desactiva mientras se arrastra). */
  snap: boolean;
  setSnap: (snap: boolean) => void;
  /** Reglas y guías manuales de la página (⇧R). Ocultas por defecto; sin reglas las guías ni se ven ni imantan. */
  showRulers: boolean;
  setShowRulers: (show: boolean) => void;
  /** Ajuste a píxeles (⌘' / Ctrl+'): mover, redimensionar y crear en enteros; sin él, centésimas. */
  pixelSnap: boolean;
  setPixelSnap: (on: boolean) => void;
  /** Diálogo de atajos («?»). */
  shortcutsOpen: boolean;
  /** Paleta de comandos (⌘K / Ctrl+K, `features/commands`). */
  commandsOpen: boolean;
  error: string | null;
  tab: InspectorTab;
  /** Visibilidad general; pizarra la suspende sin alterar las preferencias de cada lado. */
  panels: boolean;
  leftPanel: boolean;
  rightPanel: boolean;
  fitRequest: number;
  /** Ids a encuadrar en la siguiente petición de ajuste; null = todo el documento. */
  fitTarget: string[] | null;
  contextMenu: ContextMenuState | null;
  /** Capa con el campo de renombrar abierto en el panel de Capas. */
  renaming: string | null;
  providers: ProviderInfo[];
  /** Modelos, esfuerzos y presupuesto que admite cada proveedor (llega del servidor). */
  capabilities: Record<AgentProvider, ProviderCapabilities> | null;
  threads: Record<string, ChatThread>;
  /** Conversación abierta en el chat; null = nueva. */
  activeThread: string | null;
  /** Skills del menú `/`; null hasta la primera respuesta («Cargando skills…»). Se conserva sin conexión. */
  skills: SkillsState | null;
  /** Página que se pinta fuera de pantalla para capturarla sin cambiar la vista (`CaptureStage`). */
  stage: { pageId: string; nonce: number; root?: JavNode } | null;
  /** Modo presentar (spec 029): página y diapositiva actual; null = editando. Lo cambia `state/presentation.ts`. */
  presenting: { pageId: string; index: number } | null;

  /** Cambia la página activa: estado local al momento y aviso al servidor. */
  setPage: (pageId: string) => void;
  /** Pinta (o deja de pintar, con null) una página fuera de pantalla para capturarla. */
  setStage: (pageId: string | null, root?: JavNode) => void;
  setSelection: (ids: string[]) => void;
  setHover: (id: string | null, deep?: boolean) => void;
  setTool: (tool: Tool) => void;
  setPathEdit: (pathEdit: PathEditState | null) => void;
  setCrop: (crop: CropState | null) => void;
  setCamera: (camera: Camera) => void;
  setEditingText: (id: string | null) => void;
  setPatches: (patches: Record<string, Partial<NodeProps>>) => void;
  /** Cambiar de pestaña muestra el inspector sin abrir el panel izquierdo. */
  setTab: (tab: InspectorTab) => void;
  setPanels: (open: boolean) => void;
  setPanel: (side: "left" | "right", open: boolean) => void;
  togglePanels: () => void;
  requestFit: (ids?: string[]) => void;
  setActiveThread: (id: string | null) => void;
}

export const useEditor = create<EditorState>((set, get) => ({
  connected: false,
  saveStatus: null,
  nativeDocumentFiles: false,
  docId: "",
  pageId: "",
  doc: null,
  documents: [],
  selection: [],
  hover: null,
  hoverDeep: false,
  tool: "select",
  lastShape: loadLastShape(),
  pathEdit: null,
  crop: null,
  camera: { x: 80, y: 80, zoom: 0.6 },
  editingText: null,
  patches: {},
  activity: [],
  timeline: null,
  flash: {},
  presence: {},
  follow: loadFollow(),
  showGrid: loadFlag("jav.canvas.grid"),
  snap: loadFlag("jav.canvas.snap"),
  showRulers: loadFlag("jav.canvas.rulers", false),
  pixelSnap: loadFlag("jav.canvas.pixel"),
  shortcutsOpen: false,
  commandsOpen: false,
  error: null,
  tab: "design",
  panels: loadPanels(),
  leftPanel: loadFlag("jav.panels.left"),
  rightPanel: loadFlag("jav.panels.right"),
  fitRequest: 0,
  fitTarget: null,
  contextMenu: null,
  renaming: null,
  providers: [],
  capabilities: null,
  threads: {},
  draftView: null,
  activeThread: null,
  skills: null,
  stage: null,
  presenting: null,

  setPage: (pageId) => {
    const state = get();
    if (!pageId || pageId === state.pageId) return;
    set(enterPage(state, state.docId, pageId));
    openPage(pageId);
  },
  setStage: (pageId, root) => set((s) => ({ stage: pageId ? { pageId, nonce: (s.stage?.nonce ?? 0) + 1, ...(root && {root}) } : null })),
  // Cambiar la selección (salvo a la propia capa en edición) saca del modo edición de puntos.
  setSelection: (selection) =>
    set((s) => (s.pathEdit && !(selection.length === 1 && selection[0] === s.pathEdit.id) ? { selection, pathEdit: null } : { selection })),
  setHover: (hover, deep = false) => set({ hover, hoverDeep: hover !== null && deep }),
  // Interactuar no pinta hover: se limpia al entrar para que no quede una caja colgada.
  // Elegir una forma la recuerda; cualquier cambio de herramienta sale de la edición de puntos.
  setTool: (tool) => {
    useDrawing.getState().setMode(null);
    if (isShapeTool(tool)) {
      try {
        localStorage.setItem("jav.lastShape", tool);
      } catch {
        // Sin almacenamiento: se recuerda solo en esta sesión.
      }
    }
    set({ tool, pathEdit: null, ...(tool === "interact" ? { hover: null, hoverDeep: false } : {}), ...(isShapeTool(tool) ? { lastShape: tool } : {}) });
  },
  setPathEdit: (pathEdit) => set({ pathEdit }),
  setCrop: (crop) => set({ crop }),
  setCamera: (camera) => {
    set({ camera });
    // Se guarda al rato (no en cada rueda) y siempre al salir de la página (`enterPage`).
    clearTimeout(cameraTimer);
    cameraTimer = setTimeout(() => {
      const { docId, pageId } = get();
      saveCamera(docId, pageId, camera);
    }, 400);
  },
  setEditingText: (editingText) => set({ editingText }),
  setPatches: (patches) => set({ patches }),
  setTab: (tab) => {
    set({ tab });
    get().setPanel("right", true);
  },
  setPanels: (panels) => {
    saveFlag("jav.panels.open", panels);
    if (panels) {
      saveFlag("jav.panels.left", true);
      saveFlag("jav.panels.right", true);
    }
    set(panels ? { panels, leftPanel: true, rightPanel: true } : { panels });
  },
  setPanel: (side, open) => {
    const s = get();
    const leftPanel = side === "left" ? open : s.panels && s.leftPanel;
    const rightPanel = side === "right" ? open : s.panels && s.rightPanel;
    const panels = leftPanel || rightPanel;
    saveFlag("jav.panels.left", leftPanel);
    saveFlag("jav.panels.right", rightPanel);
    saveFlag("jav.panels.open", panels);
    set({ panels, leftPanel, rightPanel });
  },
  togglePanels: () => get().setPanels(!get().panels),
  requestFit: (ids) => set((s) => ({ fitRequest: s.fitRequest + 1, fitTarget: ids?.length ? ids : null })),
  setShowGrid: (showGrid) => {
    saveFlag("jav.canvas.grid", showGrid);
    set({ showGrid });
  },
  setSnap: (snap) => {
    saveFlag("jav.canvas.snap", snap);
    set({ snap });
  },
  setShowRulers: (showRulers) => {
    saveFlag("jav.canvas.rulers", showRulers);
    set({ showRulers });
  },
  setPixelSnap: (pixelSnap) => {
    saveFlag("jav.canvas.pixel", pixelSnap);
    set({ pixelSnap });
  },
  setFollow: (follow) => {
    try {
      localStorage.setItem("jav.follow", follow ? "1" : "0");
    } catch {
      // Sin almacenamiento: se recuerda solo en esta sesión.
    }
    set({ follow });
  },
  setActiveThread: (activeThread) => set({ activeThread }),
}));
