import { motionRoots } from "../../../core/model/motion.ts";
import { prototypeFrames } from "../../../core/model/prototype.ts";
import type { ChatThread } from "../../../core/agents/chat.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { MAX_PAGES } from "../../../core/model/pages.ts";
import { isNoteNode, noteTextOf } from "../../../core/model/note.ts";
import { locate } from "../../../core/model/tree.ts";
import { isLocked } from "../../lib/doc.ts";
import type { InspectorTab, Tool } from "../../state/store.ts";
import { buildMenu, type AssetMenuInput, type MenuAction, type MenuItem } from "../canvas/contextMenuModel.ts";
import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { GENERAL_SETTINGS_MENU_LABEL } from "../settings/generalSettingsModel.ts";
import { BOARD_TOOL_REASON, isBoardTool } from "../whiteboard/whiteboardModel.ts";
import { arrangeCommands, type ArrangeRun } from "./arrangeCommands.ts";
import { MENU_META, NO_DOC, OFFLINE, type CommandGroup } from "./commandCatalog.ts";

export type { CommandGroup } from "./commandCatalog.ts";

/**
 * Paleta de comandos (⌘K): catálogo, disponibilidad y búsqueda, sin DOM ni store. Las acciones de la selección salen
 * de `buildMenu` (mismas reglas y motivos que el menú contextual); el resto son accesos que ya existen en la barra
 * superior, la de herramientas y los atajos. Ejecutar vive en `commandRun.ts`.
 */

export type AppAction =
  | "undo"
  | "redo"
  | "selectAll"
  | "zoomIn"
  | "zoomOut"
  | "fit"
  | "zoom100"
  | "togglePanels"
  | "toggleGrid"
  | "toggleSnap"
  | "toggleFollow"
  | "toggleRulers"
  | "togglePixelSnap"
  | "clearGuides"
  | "prevPage"
  | "nextPage"
  | "pageNew"
  | "pageRename"
  | "pageDuplicate"
  | "pageDelete"
  | "pageMoveUp"
  | "pageMoveDown"
  | "editText"
  | "findLayers"
  | "reopenTab"
  | "present"
  | "presentPresenter"
  | "presentTour"
  | "toggleWhiteboard"
  | "newDocument"
  | "importDocuments"
  | "importWeb"
  | "newWebFrame"
  | "captureWeb"
  | "exportReact"
  | "exportTheme"
  | "exportHtml"
  | "exportPdf"
  | "downloadDocument"
  | "generateImage"
  | "stockPhotos"
  | "generateIcon"
  | "providerSettings"
  | "generalSettings"
  | "toggleTheme"
  | "creativeTools"
  | "motion"
  | "playPrototype"
  | "history"
  | "share"
  | "branches"
  | "people"
  | "plugins"
  | "shortcuts";

export type CommandRun =
  | { kind: "menu"; action: MenuAction }
  | ArrangeRun
  | { kind: "tool"; tool: Tool }
  | { kind: "tab"; tab: InspectorTab }
  | { kind: "page"; pageId: string }
  | { kind: "document"; docId: string }
  | { kind: "app"; action: AppAction };

export interface Command {
  /** Estable entre aperturas: `menu:copy`, `tool:rect`, `page:<id>`… Se revalida por id al ejecutar. */
  id: string;
  label: string;
  group: CommandGroup;
  /** Palabras extra para buscar (sinónimos en español). */
  keywords?: string;
  /** Formato `aria-keyshortcuts`; la paleta lo pinta con `formatShortcut` (⌘ en Mac, Ctrl fuera). */
  keys?: string;
  /** Motivo por el que no se puede ahora (se muestra y la acción no se ejecuta). */
  disabled?: string;
  /** Nota de una acción disponible («En uso», «Configura un proveedor…»). */
  hint?: string;
  danger?: boolean;
  /** Actúa sobre la selección: al buscar puede llevar «capa», «selección» o «elemento» como objeto («borrar capa»). */
  onSelection?: boolean;
  run: CommandRun;
}

export interface CommandContext {
  doc: JavDocument | null;
  docId: string;
  documents: readonly { id: string; name: string }[];
  /** Página activa ya resuelta (la primera si el store aún no eligió). */
  pageId: string;
  selection: string[];
  parentOf: (id: string) => string | null;
  panels: boolean;
  rightPanel: boolean;
  showGrid: boolean;
  snap: boolean;
  follow: boolean;
  /** Sprint 6 · reglas y guías, ajuste a píxeles y guías de la página activa (opcionales: ausente = apagado / 0). */
  showRulers?: boolean;
  pixelSnap?: boolean;
  guideCount?: number;
  /** Hay una pestaña cerrada que se puede reabrir. */
  closedTab?: boolean;
  /** Modo pizarra activo (estado local del editor; ausente = no). */
  whiteboard?: boolean;
  tool: Tool;
  tab: InspectorTab;
  connected: boolean;
  threads: Record<string, ChatThread>;
  assets?: AssetMenuInput;
  slideCount: number;
  rootCount: number;
  importBlocked: string | null;
  webBlocked: string | null;
  /** «Capturar web…» (spec 066): sin conexión o con una captura en curso. */
  captureBlocked: string | null;
  /** Tema aplicado del editor: la etiqueta del cambio directo nombra el destino. Sin él, Claro. */
  theme?: "light" | "dark";
}

/** Herramientas de la barra inferior (mismos nombres y teclas que `Toolbar.tsx` y `useShortcuts`). */
const TOOLS: { tool: Tool; label: string; keys?: string; keywords: string }[] = [
  { tool: "select", label: "Seleccionar", keys: "V", keywords: "herramienta mover puntero cursor" },
  { tool: "frame", label: "Frame", keys: "F", keywords: "herramienta marco pantalla contenedor artboard" },
  { tool: "rect", label: "Rectángulo", keys: "R", keywords: "herramienta forma cuadrado caja" },
  { tool: "line", label: "Línea", keys: "L", keywords: "herramienta forma raya" },
  { tool: "arrow", label: "Flecha", keys: "Shift+L", keywords: "herramienta forma línea" },
  { tool: "ellipse", label: "Elipse", keys: "O", keywords: "herramienta forma círculo óvalo" },
  { tool: "polygon", label: "Polígono", keywords: "herramienta forma triángulo hexágono" },
  { tool: "star", label: "Estrella", keywords: "herramienta forma" },
  { tool: "pen", label: "Pluma", keys: "P", keywords: "herramienta trazado vector bezier dibujar" },
  { tool: "text", label: "Texto", keys: "T", keywords: "herramienta escribir tipografía" },
  { tool: "note", label: "Nota adhesiva", keys: "N", keywords: "herramienta post-it sticky pizarra idea planificar comentario" },
  { tool: "scale", label: "Escala", keys: "K", keywords: "herramienta escalar proporcional redimensionar" },
  { tool: "interact", label: "Interactuar", keys: "I", keywords: "herramienta probar scroll enlaces prototipo" },
  { tool: "hand", label: "Mano", keys: "H", keywords: "herramienta mover lienzo desplazar pan" },
  { tool: "zoom", label: "Zoom", keys: "Z", keywords: "herramienta lupa acercar alejar ampliar encuadrar recuadro" },
];

const TABS: { tab: InspectorTab; label: string; keywords: string }[] = [
  { tab: "design", label: "Abrir pestaña Diseño", keywords: "inspector propiedades panel" },
  { tab: "variables", label: "Abrir pestaña Variables", keywords: "tokens temas modos colores panel" },
  { tab: "agent", label: "Abrir chat con agentes", keywords: "ia claude codex asistente conversación agente panel" },
  { tab: "code", label: "Abrir panel Código", keywords: "react tailwind html css exportar panel ver código" },
];

/** Las del menú que la paleta ofrece como acción propia (o en otro grupo) para no repetirlas. */
const MENU_OWNED_BY_APP: ReadonlySet<MenuAction> = new Set(["fit", "togglePanels", "selectAll", "generateImage", "stockPhotos", "generateIcon"]);

export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function fromMenu(item: MenuItem, ctx: CommandContext): Command {
  const meta = MENU_META[item.action];
  const reason = item.disabled ?? (meta.mutates && !ctx.connected ? OFFLINE : undefined);
  return {
    id: `menu:${item.action}`,
    label: item.label,
    group: meta.group,
    keywords: meta.keywords,
    ...(item.keys ? { keys: item.keys } : {}),
    ...(reason ? { disabled: reason } : item.tip ? { hint: item.tip } : {}),
    ...(item.danger ? { danger: true } : {}),
    onSelection: true,
    run: { kind: "menu", action: item.action },
  };
}

/** Acciones de la selección: las del menú contextual y, si faltan, las conocidas desactivadas con el motivo. */
function selectionCommands(ctx: CommandContext): Command[] {
  const items = ctx.doc ? buildMenu(ctx.doc, ctx.selection, ctx.parentOf, ctx.panels, ctx.threads, ctx.docId, undefined, ctx.assets).flat() : [];
  const present = new Set(items.map((i) => i.action));
  const out = items.filter((i) => !MENU_OWNED_BY_APP.has(i.action)).map((i) => fromMenu(i, ctx));
  for (const [action, meta] of Object.entries(MENU_META) as [MenuAction, (typeof MENU_META)[MenuAction]][]) {
    if (present.has(action) || !meta.need || MENU_OWNED_BY_APP.has(action)) continue;
    out.push({
      id: `menu:${action}`,
      label: meta.need.label,
      group: meta.group,
      keywords: meta.keywords,
      ...(meta.need.keys ? { keys: meta.need.keys } : {}),
      disabled: ctx.doc ? meta.need.reason : NO_DOC,
      ...(action === "delete" ? { danger: true } : {}),
      onSelection: true,
      run: { kind: "menu", action },
    });
  }
  return out;
}

/** «Editar texto»: la misma acción que Enter con un texto seleccionado (solo una capa real, no un hijo de instancia). */
function editTextCommands(ctx: CommandContext): Command[] {
  if (!ctx.doc || ctx.selection.length !== 1) return [];
  const node = locate(ctx.doc, ctx.selection[0]!)?.node;
  // Una nota adhesiva elegida escribe en su texto (como Enter y doble clic).
  const id = node && isNoteNode(node) ? noteTextOf(node)?.id : node?.type === "text" ? node.id : undefined;
  if (!id) return [];
  const disabled = isLocked(ctx.doc, id) ? "La capa está bloqueada: desbloquéala para editar el texto" : !ctx.connected ? OFFLINE : undefined;
  return [{ id: "app:editText", label: "Editar texto", group: "Edición", keys: "Enter", keywords: "escribir contenido modificar", ...(disabled ? { disabled } : {}), run: { kind: "app", action: "editText" } }];
}

function exportCommands(ctx: CommandContext): Command[] {
  const single = ctx.selection.length === 1 && !ctx.selection[0]!.includes("/") ? ctx.selection[0]! : null;
  const page = ctx.doc?.pages.find((p) => p.id === ctx.pageId);
  const needOne = !ctx.doc ? NO_DOC : !single ? "Selecciona una sola capa (no un hijo de instancia)" : !ctx.connected ? OFFLINE : undefined;
  const pageReason = !ctx.doc ? NO_DOC : !ctx.connected ? OFFLINE : undefined;
  const slides = ctx.slideCount > 0 ? undefined : "No hay diapositivas: cada frame de primer nivel de la página es una";
  const singleName = single && ctx.doc ? (locate(ctx.doc, single)?.node.name ?? single) : null;
  return [
    { id: "app:exportReact", label: "Exportar React + Tailwind (.tsx)", group: "Exportar", keywords: "descargar componente jsx", disabled: needOne, run: { kind: "app", action: "exportReact" } },
    { id: "app:exportTheme", label: "Exportar tema Tailwind (.css)", group: "Exportar", keywords: "descargar tokens variables theme", disabled: needOne, run: { kind: "app", action: "exportTheme" } },
    {
      id: "app:exportHtml",
      label: single ? "Exportar HTML de la selección" : "Exportar HTML de la página",
      group: "Exportar",
      keywords: "descargar web",
      disabled: pageReason,
      hint: singleName ?? (page ? `«${page.name}»` : undefined),
      run: { kind: "app", action: "exportHtml" },
    },
    { id: "app:downloadDocument", label: "Descargar proyecto (.jav)", group: "Exportar", keywords: "exportar guardar archivo compartir compañero jav", disabled: pageReason, hint: ctx.doc ? `«${ctx.doc.name}»` : undefined, run: { kind: "app", action: "downloadDocument" } },
    { id: "app:exportPdf", label: "Exportar presentación (PDF)", group: "Exportar", keywords: "descargar diapositivas slides", disabled: !ctx.doc ? NO_DOC : (slides ?? (ctx.slideCount > 200 ? "Máximo 200 diapositivas" : undefined)), run: { kind: "app", action: "exportPdf" } },
  ];
}

function viewCommands(ctx: CommandContext): Command[] {
  const noDoc = ctx.doc ? undefined : NO_DOC;
  const noSlides = noDoc ?? (ctx.slideCount > 0 ? undefined : "No hay diapositivas: cada frame de primer nivel de la página es una");
  // Solo las páginas que muestra el panel «Páginas»: las de librería (spec 032) son internas.
  const pages = ctx.doc ? visiblePages(ctx.doc) : [];
  const i = pages.findIndex((p) => p.id === ctx.pageId);
  const pageCmds: Command[] = pages.map((p) => ({
    id: `page:${p.id}`,
    label: `Ir a la página «${p.name}»`,
    group: "Páginas",
    keywords: "página cambiar abrir",
    disabled: p.id === ctx.pageId ? "Ya estás en esta página" : undefined,
    run: { kind: "page", pageId: p.id },
  }));
  const current = i >= 0 ? pages[i]! : null;
  const edit = noDoc ?? (ctx.connected ? undefined : OFFLINE);
  const full = ctx.doc && ctx.doc.pages.length >= MAX_PAGES ? `Máximo ${MAX_PAGES} páginas por documento` : undefined;
  const needPage = edit ?? (current ? undefined : "No hay una página activa");
  const pageOps: Command[] = [
    { id: "app:pageNew", label: "Nueva página", group: "Páginas", keywords: "crear añadir pantalla", disabled: edit ?? full, run: { kind: "app", action: "pageNew" } },
    { id: "app:pageRename", label: "Renombrar página", group: "Páginas", keywords: "nombre cambiar", disabled: needPage, ...(current && !needPage ? { hint: `«${current.name}»` } : {}), run: { kind: "app", action: "pageRename" } },
    { id: "app:pageDuplicate", label: "Duplicar página", group: "Páginas", keywords: "clonar copiar", disabled: needPage ?? full, ...(current && !needPage && !full ? { hint: `«${current.name}»` } : {}), run: { kind: "app", action: "pageDuplicate" } },
    { id: "app:pageMoveUp", label: "Mover página hacia arriba", group: "Páginas", keys: "Alt+ArrowUp", keywords: "subir orden anterior", disabled: needPage ?? (i <= 0 ? "Ya es la primera" : undefined), run: { kind: "app", action: "pageMoveUp" } },
    { id: "app:pageMoveDown", label: "Mover página hacia abajo", group: "Páginas", keys: "Alt+ArrowDown", keywords: "bajar orden siguiente", disabled: needPage ?? (i >= pages.length - 1 ? "Ya es la última" : undefined), run: { kind: "app", action: "pageMoveDown" } },
    { id: "app:pageDelete", label: "Borrar página", group: "Páginas", keywords: "eliminar quitar", danger: true, disabled: needPage ?? (pages.length <= 1 ? "Un documento necesita al menos una página" : undefined), ...(current && !needPage && pages.length > 1 ? { hint: `«${current.name}»` } : {}), run: { kind: "app", action: "pageDelete" } },
  ];
  return [
    { id: "app:findLayers", label: "Buscar capas…", group: "Selección", keys: "Meta+F", keywords: "encontrar texto nombre lienzo find", disabled: noDoc ?? (ctx.rootCount ? undefined : "La página está vacía"), run: { kind: "app", action: "findLayers" } },
    { id: "app:zoomIn", label: "Acercar", group: "Vista", keys: "Meta+Plus", keywords: "zoom ampliar más", disabled: noDoc, run: { kind: "app", action: "zoomIn" } },
    { id: "app:zoomOut", label: "Alejar", group: "Vista", keys: "Meta+Minus", keywords: "zoom reducir menos", disabled: noDoc, run: { kind: "app", action: "zoomOut" } },
    { id: "app:zoom100", label: "Zoom al 100 %", group: "Vista", keys: "Meta+0", keywords: "zoom tamaño real restablecer cien 100% actual", disabled: noDoc, run: { kind: "app", action: "zoom100" } },
    { id: "app:fit", label: "Ajustar a pantalla", group: "Vista", keys: "Shift+1", keywords: "zoom encuadrar todo", disabled: noDoc, run: { kind: "app", action: "fit" } },
    { id: "app:togglePanels", label: ctx.panels ? "Ocultar paneles" : "Mostrar paneles", group: "Vista", keys: "Meta+\\", keywords: "capas inspector barra lateral", run: { kind: "app", action: "togglePanels" } },
    { id: "app:toggleGrid", label: ctx.showGrid ? "Ocultar cuadrícula de puntos" : "Mostrar cuadrícula de puntos", group: "Vista", keywords: "rejilla grid", run: { kind: "app", action: "toggleGrid" } },
    { id: "app:toggleSnap", label: ctx.snap ? "Desactivar imanes" : "Activar imanes", group: "Vista", keywords: "snap alinear ajustar guías", run: { kind: "app", action: "toggleSnap" } },
    { id: "app:toggleFollow", label: ctx.follow ? "Dejar de seguir al agente" : "Seguir al agente", group: "Vista", keywords: "cámara cursor agente", run: { kind: "app", action: "toggleFollow" } },
    { id: "app:toggleRulers", label: ctx.showRulers ? "Ocultar reglas y guías" : "Mostrar reglas y guías", group: "Vista", keys: "Shift+R", keywords: "regla guía medir", run: { kind: "app", action: "toggleRulers" } },
    { id: "app:togglePixelSnap", label: ctx.pixelSnap === false ? "Activar ajuste a píxeles" : "Desactivar ajuste a píxeles", group: "Vista", keys: "Meta+'", keywords: "píxel pixel enteros decimales redondear snap", run: { kind: "app", action: "togglePixelSnap" } },
    { id: "app:clearGuides", label: "Borrar guías de la página", group: "Vista", keywords: "regla guía quitar eliminar", danger: true, disabled: edit ?? (ctx.guideCount ? undefined : "Esta página no tiene guías"), ...(ctx.guideCount && !edit ? { hint: `${ctx.guideCount}` } : {}), run: { kind: "app", action: "clearGuides" } },
    {
      id: "app:toggleWhiteboard",
      label: ctx.whiteboard ? "Salir del modo pizarra" : "Modo pizarra",
      group: "Vista",
      keywords: "pizarra planificar notas adhesivas post-it ideas lluvia board tablero agente",
      // Salir siempre vale (nunca se queda uno dentro); entrar necesita documento.
      ...(ctx.whiteboard ? { hint: "Activo" } : noDoc ? { disabled: noDoc } : {}),
      run: { kind: "app", action: "toggleWhiteboard" },
    },
    { id: "app:present", label: "Presentar", group: "Vista", keys: "Meta+Enter", keywords: "diapositivas slides pantalla completa", disabled: noSlides, run: { kind: "app", action: "present" } },
    { id: "app:presentPresenter", label: "Presentar con vista del presentador", group: "Vista", keys: "Meta+Alt+Enter", keywords: "notas orador speaker presentador segunda pantalla", disabled: noSlides, run: { kind: "app", action: "presentPresenter" } },
    { id: "app:presentTour", label: "Presentar como tour", group: "Vista", keywords: "recorrido lienzo prezi viaje", disabled: noSlides, run: { kind: "app", action: "presentTour" } },
    { id: "app:prevPage", label: "Página anterior", group: "Páginas", keys: "PageUp", keywords: "repág", disabled: noDoc ?? (i <= 0 ? "Ya estás en la primera página" : undefined), run: { kind: "app", action: "prevPage" } },
    { id: "app:nextPage", label: "Página siguiente", group: "Páginas", keys: "PageDown", keywords: "avpág", disabled: noDoc ?? (i < 0 || i >= pages.length - 1 ? "Ya estás en la última página" : undefined), run: { kind: "app", action: "nextPage" } },
    ...pageOps,
    ...pageCmds,
  ];
}

function documentCommands(ctx: CommandContext): Command[] {
  const offline = ctx.connected ? undefined : OFFLINE;
  const noDoc = ctx.doc ? undefined : NO_DOC;
  return [
    { id: "app:newDocument", label: "Nuevo documento…", group: "Documento", keywords: "crear proyecto plantilla kit", disabled: offline, run: { kind: "app", action: "newDocument" } },
    { id: "app:importDocuments", label: "Importar documento (.jav, .fig)…", group: "Documento", keywords: "abrir archivo figma subir", disabled: ctx.importBlocked ?? undefined, run: { kind: "app", action: "importDocuments" } },
    { id: "app:newWebFrame", label: "Nuevo frame web…", group: "Documento", keywords: "web url página sitio vivo interactuar iframe", disabled: offline, run: { kind: "app", action: "newWebFrame" } },
    { id: "app:importWeb", label: "Importar web…", group: "Documento", keywords: "url página sitio capturar", disabled: ctx.webBlocked ?? undefined, run: { kind: "app", action: "importWeb" } },
    { id: "app:captureWeb", label: "Capturar web…", group: "Documento", keywords: "capturar navegador web página sesión", disabled: ctx.captureBlocked ?? undefined, run: { kind: "app", action: "captureWeb" } },
    { id: "app:history", label: "Historial y versiones", group: "Documento", keywords: "versiones recuperar restaurar guardar cambios anteriores", disabled: noDoc, run: { kind: "app", action: "history" } },
    { id: "app:share", label: "Compartir snapshot", group: "Documento", keywords: "enlace enviar publicar link compañero", disabled: noDoc, run: { kind: "app", action: "share" } },
    { id: "app:branches", label: "Ramas de documento", group: "Documento", keywords: "branch fusionar colaboración", disabled: noDoc, run: { kind: "app", action: "branches" } },
    { id: "app:people", label: "Personas", group: "Documento", keywords: "colaboración presencia equipo invitar", disabled: noDoc, run: { kind: "app", action: "people" } },
    { id: "app:plugins", label: "Plugins", group: "Documento", keywords: "extensiones complementos", disabled: noDoc, run: { kind: "app", action: "plugins" } },
    { id: "app:reopenTab", label: "Reabrir la última pestaña cerrada", group: "Documento", keys: "Shift+Meta+T", keywords: "recuperar volver documento", disabled: offline ?? (ctx.closedTab ? undefined : "No has cerrado ninguna pestaña"), run: { kind: "app", action: "reopenTab" } },
    ...ctx.documents.map((d): Command => ({
      id: `doc:${d.id}`,
      label: `Abrir documento «${d.name}»`,
      group: "Documento",
      keywords: "cambiar documento proyecto",
      disabled: d.id === ctx.docId ? "Es el documento abierto" : offline,
      run: { kind: "document", docId: d.id },
    })),
  ];
}

function assetCommands(ctx: CommandContext): Command[] {
  const insert = (id: "image" | "stock" | "icon", action: AppAction, label: string, keywords: string): Command => {
    const o = ctx.assets?.insert[id];
    const disabled = !ctx.doc ? NO_DOC : (o?.blocked ?? (ctx.connected ? undefined : OFFLINE));
    return { id: `app:${action}`, label, group: "Imágenes", keywords, ...(disabled ? { disabled } : o?.hint ? { hint: o.hint } : {}), run: { kind: "app", action } };
  };
  return [
    insert("image", "generateImage", "Generar imagen…", "ia openai foto ilustración insertar"),
    insert("stock", "stockPhotos", "Fotos de Unsplash…", "stock buscar foto insertar imagen"),
    insert("icon", "generateIcon", "Generar icono…", "ia svg agente insertar"),
    { id: "app:providerSettings", label: "Ajustes › Proveedores de imágenes…", group: "Imágenes", keywords: "configuración claves openai unsplash generador local api key", disabled: ctx.connected ? undefined : OFFLINE, run: { kind: "app", action: "providerSettings" } },
  ];
}

/** Catálogo completo para el estado dado. El orden es el de la lista con la búsqueda vacía. */
export function buildCommands(ctx: CommandContext): Command[] {
  const noDoc = ctx.doc ? undefined : NO_DOC;
  const offline = ctx.connected ? undefined : OFFLINE;
  const history: Command[] = [
    { id: "app:undo", label: "Deshacer", group: "Edición", keys: "Meta+Z", keywords: "atrás revertir", disabled: noDoc ?? offline, run: { kind: "app", action: "undo" } },
    { id: "app:redo", label: "Rehacer", group: "Edición", keys: "Shift+Meta+Z", keywords: "repetir adelante", disabled: noDoc ?? offline, run: { kind: "app", action: "redo" } },
    { id: "app:selectAll", label: "Seleccionar todo", group: "Selección", keys: "Meta+A", keywords: "todas capas", disabled: noDoc ?? (ctx.rootCount ? undefined : "La página está vacía"), run: { kind: "app", action: "selectAll" } },
  ];
  const tools: Command[] = TOOLS.map((t) => ({
    id: `tool:${t.tool}`,
    label: t.label,
    group: "Herramientas",
    keywords: t.keywords,
    ...(t.keys ? { keys: t.keys } : {}),
    ...(noDoc ? { disabled: noDoc } : ctx.whiteboard && !isBoardTool(t.tool) ? { disabled: BOARD_TOOL_REASON } : ctx.tool === t.tool ? { hint: "En uso" } : {}),
    run: { kind: "tool", tool: t.tool },
  }));
  const tabs: Command[] = TABS.map((t) => ({
    id: `tab:${t.tab}`,
    label: t.label,
    group: "Paneles",
    keywords: t.keywords,
    ...(noDoc ? { disabled: noDoc } : ctx.tab === t.tab && ctx.panels && ctx.rightPanel ? { hint: "Abierta" } : {}),
    run: { kind: "tab", tab: t.tab },
  }));
  // Las mismas condiciones que comprueban sus lanzadores: ofrecerlos y fallar después no ayuda a nadie.
  const doc = ctx.doc;
  const noMotion = !doc ? NO_DOC : motionRoots(doc).some((n) => n.id === ctx.selection[0]) ? undefined : "Selecciona un frame raíz";
  const noPrototype = !doc ? NO_DOC
    : prototypeFrames(doc).some((n) => n.id === ctx.selection[0] || doc.pages.find((p) => p.id === ctx.pageId)?.children.includes(n)) ? undefined
    : "La página no tiene frames visibles";
  const design: Command[] = [
    { id: "app:creativeTools", label: "Herramientas IA", group: "Paneles", keywords: "auditoría accesibilidad guía de marca variantes formato idioma traducir boceto creativo", disabled: noDoc, run: { kind: "app", action: "creativeTools" } },
    { id: "app:motion", label: "Motion", group: "Paneles", keywords: "animar animación línea de tiempo movimiento vídeo", disabled: noMotion, run: { kind: "app", action: "motion" } },
    { id: "app:playPrototype", label: "Reproducir prototipo", group: "Paneles", keywords: "probar jugar enlaces interacciones flujo", disabled: noPrototype, run: { kind: "app", action: "playPrototype" } },
  ];
  // Preferencias locales del navegador: no dependen del documento ni del servidor.
  const settings: Command[] = [
    { id: "app:toggleTheme", label: ctx.theme === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro", group: "Ajustes", keywords: "tema claro oscuro apariencia modo noche día luz", run: { kind: "app", action: "toggleTheme" } },
    { id: "app:generalSettings", label: GENERAL_SETTINGS_MENU_LABEL, group: "Ajustes", keywords: "preferencias configuración tema claro oscuro apariencia animaciones movimiento reducir zoom invertir rueda flechas paso mover", run: { kind: "app", action: "generalSettings" } },
  ];
  const help: Command[] = [{ id: "app:shortcuts", label: "Atajos de teclado", group: "Ayuda", keys: "?", keywords: "teclas ayuda combinaciones", run: { kind: "app", action: "shortcuts" } }];
  return [...history, ...selectionCommands(ctx), ...editTextCommands(ctx), ...arrangeCommands(ctx), ...tools, ...viewCommands(ctx), ...tabs, ...design, ...documentCommands(ctx), ...exportCommands(ctx), ...assetCommands(ctx), ...settings, ...help];
}

/** Cómo se nombra lo seleccionado al buscar una acción (ya normalizado y en singular). */
const SELECTION_WORDS = ["capa", "seleccion", "elemento"];

/** Singular aproximado de una palabra normalizada: «capas» → «capa», «imagenes» → «imagen». Las cortas no cambian. */
function singular(word: string): string {
  if (word.length < 4 || !word.endsWith("s")) return word;
  return /[lnrd]es$/.test(word) ? word.slice(0, -2) : word.slice(0, -1);
}

/** ¿Nombra lo seleccionado? También a medio escribir desde la tercera letra, para que Enter no cambie de acción. */
function isSelectionWord(token: string): boolean {
  const word = singular(token);
  return word.length >= 3 && SELECTION_WORDS.some((w) => w.startsWith(word));
}

/** Lo que puede seguir al verbo sin nombrar otro objeto: un complemento («Voltear en…») o lo propio seleccionado. */
const NOT_ANOTHER_OBJECT: ReadonlySet<string> = new Set(["a", "al", "como", "en", "una", "imagen", "instancia", ...SELECTION_WORDS]);

/** «Quitar fondo» o «Crear componente» nombran otro objeto: no son «quitar capa» ni «crear capa». */
function namesAnotherObject(label: string): boolean {
  const next = label.split(/[^a-z0-9]+/)[1];
  return !!next && !NOT_ANOTHER_OBJECT.has(next);
}

/** Interruptores: el nombre dice lo que harán ahora y las palabras clave traen los dos sentidos. */
const OPPOSITE: Readonly<Record<string, string>> = { mostrar: "ocultar", ocultar: "mostrar", bloquear: "desbloquear", desbloquear: "bloquear" };

/** «Mostrar capa» con la capa a la vista solo encontraría «Ocultar»: mejor sin resultado que hacer lo contrario. */
function asksOpposite(label: string, verb: readonly string[]): boolean {
  const opposite = OPPOSITE[label];
  return !!opposite && verb.some((t) => opposite.startsWith(t) && !label.startsWith(t));
}

/** 0: el nombre empieza por la búsqueda · 1: por palabras del nombre · 2: dentro del nombre · 3: solo grupo o palabras clave. */
function labelTier(label: string, tokens: readonly string[]): number {
  if (label.startsWith(tokens.join(" "))) return 0;
  const words = label.split(/[^a-z0-9]+/);
  if (tokens.every((t) => words.some((w) => w.startsWith(t)))) return 1;
  return tokens.every((t) => label.includes(t)) ? 2 : 3;
}

/** Relevancia de un comando (menor = antes) o `null` si no coincide. El orden de los tramos está en `searchCommands`. */
function scoreOf(c: Command, tokens: readonly string[]): number | null {
  const label = normalizeSearch(c.label);
  const hay = `${label} ${normalizeSearch(c.group)} ${normalizeSearch(c.keywords ?? "")}`;
  const off = c.disabled ? 1 : 0;
  const literal = tokens.every((t) => hay.includes(t));
  const tier = labelTier(label, tokens);
  if (literal && tier < 3) return tier * 2 + off;
  // Sin más palabras que el objeto («capa») no hay acción que buscar: se queda la coincidencia literal.
  const verb = c.onSelection ? tokens.filter((t) => !isSelectionWord(t)) : [];
  const withObject = verb.length > 0 && verb.length < tokens.length;
  if (withObject && verb.join(" ") === label) return 6 + off;
  if (literal) return 8 + off;
  if (withObject && (namesAnotherObject(label) || asksOpposite(label, verb))) return null;
  const loose = (verb.length ? verb : tokens).map((t) => (hay.includes(t) ? t : singular(t)));
  if (!loose.every((t) => hay.includes(t))) return null;
  return 10 + labelTier(label, loose) * 2 + off;
}

/**
 * Filtra y ordena: cada palabra de la búsqueda debe estar en el nombre, el grupo o las palabras clave (sin acentos ni
 * mayúsculas). Primero lo que empieza por la búsqueda, luego palabras del nombre, luego el resto; a igualdad, las
 * disponibles antes y el orden del catálogo.
 *
 * En las acciones de la selección sobra el objeto: «ocultar capa» es «Ocultar», y va antes que quien solo reúne esas
 * palabras entre sus palabras clave («Ocultar paneles»), también desactivada: Enter dice el motivo en vez de ejecutar
 * otra cosa. Detrás de todo lo literal van las demás coincidencias sin el objeto o con el plural en singular, salvo las
 * que nombran otro objeto («quitar capa» no es «Quitar fondo») y las que harían lo contrario de lo pedido.
 */
export function searchCommands(commands: readonly Command[], query: string): Command[] {
  const q = normalizeSearch(query);
  if (!q) {
    // Sin búsqueda solo se ofrece lo que se puede hacer ahora; lo demás aparece, con su motivo, al buscarlo.
    const ready = commands.filter((c) => !c.disabled);
    return ready.length ? ready : [...commands];
  }
  const tokens = q.split(" ");
  const scored: { c: Command; score: number; i: number }[] = [];
  commands.forEach((c, i) => {
    const score = scoreOf(c, tokens);
    if (score !== null) scored.push({ c, score, i });
  });
  return scored.sort((a, b) => a.score - b.score || a.i - b.i).map((s) => s.c);
}

/** Agrupa los resultados conservando su orden: un grupo aparece donde está su primer resultado. */
export function groupResults(results: readonly Command[]): { group: CommandGroup; items: Command[] }[] {
  const groups = new Map<CommandGroup, Command[]>();
  for (const c of results) {
    const list = groups.get(c.group);
    if (list) list.push(c);
    else groups.set(c.group, [c]);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
}

/**
 * El orden canónico de lo que se ve: resultados ya agrupados y aplanados. Navegación, hover, `aria-activedescendant`
 * y Enter indexan esta lista; `searchCommands` por sí solo puede intercalar grupos (relevancia) y no sirve de índice.
 */
export function visibleResults(commands: readonly Command[], query: string): { groups: { group: CommandGroup; items: Command[] }[]; list: Command[] } {
  const groups = groupResults(searchCommands(commands, query));
  return { groups, list: groups.flatMap((g) => g.items) };
}

/** Busca el comando en el catálogo recién calculado: si ya no está o está desactivado, devuelve el motivo. */
export function resolveCommand(commands: readonly Command[], id: string): { command: Command | null; reason: string | null } {
  const c = commands.find((x) => x.id === id);
  if (!c) return { command: null, reason: "Esta acción ya no está disponible con la selección actual" };
  if (c.disabled) return { command: null, reason: c.disabled };
  return { command: c, reason: null };
}

export { isPaletteShortcut, paletteBlocker } from "./paletteKeys.ts";
