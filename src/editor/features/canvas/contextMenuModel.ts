import { instanceChanged } from "../../../core/render/resolve.ts";
import { notesText } from "../../../core/model/note.ts";
import type { ChatThread } from "../../../core/agents/chat.ts";
import { MIN_VARIANTS } from "../../../core/agents/group.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { booleanProblem } from "../../../core/operations/booleanCheck.ts";
import { isLocked } from "../../lib/doc.ts";
import { replaceDisabledReason } from "../../lib/pasteReplace.ts";
import { cropProblem } from "../../state/cropActions.ts";
import { clipLabel, knownLinkState, libraryOfNode, OPENABLE } from "../../state/libraries.ts";
import type { LinkStatus } from "../../../core/library/sync.ts";
import { maskKeys, maskState } from "../../state/maskActions.ts";
import { backKeys, frontKeys } from "../../lib/arrangeKeys.ts";
import { sourceProblem, variantSource } from "../agent/launchModel.ts";
import { variantOfNode } from "../agent/variantsModel.ts";
import { slotItems } from "./slotMenu.ts";
import { componentVariantItems } from "./variantMenu.ts";

export type MenuAction =
  | "copy"
  | "cut"
  | "paste"
  | "pasteReplace"
  | "pasteStyle"
  | "duplicate"
  | "delete"
  | "rename"
  | "selectParent"
  | "selectLayer"
  | "selectChildren"
  | "selectAll"
  | "selectSimilar"
  | "group"
  | "wrapFrame"
  | "ungroup"
  | "autoLayout"
  | "flipH"
  | "flipV"
  | "rotateRight"
  | "rotateLeft"
  | "editPoints"
  | "crop"
  | "mask"
  | "flatten"
  | "union"
  | "subtract"
  | "intersect"
  | "exclude"
  | "front"
  | "forward"
  | "backward"
  | "back"
  | "makeComponent"
  | "makeSlot"
  | "removeSlot"
  | "combineVariants"
  | "addVariant"
  | "propVisible"
  | "propText"
  | "propSwap"
  | "goToComponent"
  | "openLibrarySource"
  | "resetInstance"
  | "detach"
  | "toggleVisible"
  | "toggleLock"
  | "zoomSelection"
  | "presentFrame"
  | "liveFrame"
  | "webLayers"
  | "fit"
  | "togglePanels"
  | "copyPng"
  | "copySvg"
  | "exportImage"
  | "copyReact"
  | "copyHtml"
  | "copyHtmlTailwind"
  | "copyTailwindCss"
  | "requestVariants"
  | "pickVariant"
  | "askAgent"
  | "generateImage"
  | "stockPhotos"
  | "generateIcon"
  | "removeBackground"
  | "vectorize";

/** Tipos con puntos editables (los paramétricos se convierten en trazado al primer cambio). */
const VECTORIZABLE: ReadonlySet<string> = new Set(["rect", "ellipse", "polygon", "star", "path"]);

export interface MenuItem {
  action: MenuAction;
  label: string;
  /** Formato `aria-keyshortcuts` ("Shift+Meta+H"); el menú lo muestra con símbolos. */
  keys?: string;
  /** Por qué no se puede, si no se puede (se ve como tooltip de la opción desactivada). */
  disabled?: string;
  danger?: boolean;
  /** Pista de una opción que sí se puede usar (p. ej. «Configura un proveedor…»: abre el diálogo que lo explica). */
  tip?: string;
  /** Capa sobre la que actúa la opción («Seleccionar capa»); sin ella, la acción usa la selección. */
  target?: string;
  /** Sangría en niveles (árbol de «Seleccionar capa»). */
  indent?: number;
  /** Opción marcada (la capa ya elegida). */
  checked?: boolean;
}

/**
 * «Seleccionar capa» del clic derecho en el lienzo: las capas elegibles bajo el puntero, en árbol y con la de
 * encima primero entre hermanos (`deepSelect.layersUnder`). Sirve para llegar a una capa tapada por otra.
 */
export function layerItems(layers: readonly { id: string; name: string; depth: number }[], selection: readonly string[], more = 0): MenuItem[] {
  // Es un grupo de radio: solo se marca con una única capa elegida (con varias, ninguna es «la» elegida).
  const current = selection.length === 1 ? selection[0] : null;
  const items: MenuItem[] = layers.map((l) => ({ action: "selectLayer", label: l.name, target: l.id, indent: l.depth, ...(l.id === current ? { checked: true } : {}) }));
  if (more > 0) items.push({ action: "selectLayer", label: `${more} ${more === 1 ? "capa más" : "capas más"}`, disabled: "No caben en el menú: búscalas en el panel Capas" });
  return items;
}

/**
 * Assets con IA (spec 034 · T6): motivos ya calculados por `assetsModel` (`insertMenuOptions`, `processReasons`).
 * Sin esto (pruebas antiguas, Capas sin estado de assets) el menú no ofrece las entradas.
 */
export interface AssetMenuInput {
  insert: Record<"image" | "stock" | "icon", { blocked: string | null; hint: string | null }>;
  process: (id: string) => { removeBackground: string | null; vectorize: string | null };
}

const INSERT_ITEMS: { id: "image" | "stock" | "icon"; action: MenuAction; label: string }[] = [
  { id: "image", action: "generateImage", label: "Generar imagen…" },
  { id: "stock", action: "stockPhotos", label: "Fotos de Unsplash…" },
  { id: "icon", action: "generateIcon", label: "Generar icono…" },
];

/** «Generar imagen…», «Fotos de Unsplash…», «Generar icono…» del lienzo vacío. */
export function assetInsertItems(a: AssetMenuInput): MenuItem[] {
  return INSERT_ITEMS.map((i) => {
    const o = a.insert[i.id];
    return { action: i.action, label: i.label, ...(o.blocked ? { disabled: o.blocked } : o.hint ? { tip: o.hint } : {}) };
  });
}

/** «Quitar fondo» y «Vectorizar…» sobre una sola imagen. */
export function assetProcessItems(a: AssetMenuInput, id: string): MenuItem[] {
  const r = a.process(id);
  return [
    { action: "removeBackground", label: "Quitar fondo", ...(r.removeBackground ? { disabled: r.removeBackground } : {}) },
    { action: "vectorize", label: "Vectorizar…", ...(r.vectorize ? { disabled: r.vectorize } : {}) },
  ];
}

/**
 * Opciones del menú contextual según la selección. Sin selección, las del lienzo vacío.
 * `parentOf` resuelve el contenedor de un id (en el editor sale del DOM: incluye hijos de instancia).
 */
export function buildMenu(
  doc: JavDocument,
  selection: string[],
  parentOf: (id: string) => string | null,
  panels: boolean,
  threads: Record<string, ChatThread> = {},
  docId?: string,
  linkStatus: (libraryId: string) => LinkStatus | null = knownLinkState,
  assets?: AssetMenuInput,
): MenuItem[][] {
  if (selection.length === 0) {
    return [
      [{ action: "paste", label: "Pegar", keys: "Meta+V" }, { action: "selectAll", label: "Seleccionar todo", keys: "Meta+A" }],
      ...(assets ? [assetInsertItems(assets)] : []),
      [
        { action: "fit", label: "Ajustar a pantalla", keys: "Shift+1" },
        { action: "togglePanels", label: panels ? "Ocultar paneles" : "Mostrar paneles", keys: "Meta+\\" },
      ],
    ];
  }

  // Hijos de instancia (`inst/hijo`): solo se pueden mirar; los cambios van por el Inspector como overrides.
  const editable = selection.filter((id) => !id.includes("/"));
  const nodes = editable.map((id) => locate(doc, id)?.node).filter((n) => !!n);
  const single = selection.length === 1 ? selection[0]! : null;
  const node = single && !single.includes("/") ? (locate(doc, single)?.node ?? null) : null;
  const inside = editable.length === 0 ? "Es parte de una instancia: edítalo desde el Inspector o desvincula la instancia" : undefined;
  const parent = single ? parentOf(single) : null;
  const allHidden = nodes.length > 0 && nodes.every((n) => n.visible === false);
  const allLocked = nodes.length > 0 && nodes.every((n) => n.locked === true);

  const parents = new Set(editable.map((id) => locate(doc, id)?.parent?.id ?? null));
  const sameParent = parents.size === 1 ? undefined : "Elige capas del mismo contenedor";
  // Voltear vale también dentro de instancias (override); solo lo impide que todo esté bloqueado.
  const flipLocked = selection.every((id) => isLocked(doc, id)) ? "Las capas bloqueadas no se pueden voltear" : undefined;
  const rotateLocked = flipLocked && "Las capas bloqueadas no se pueden girar";

  const sections: MenuItem[][] = [
    [
      { action: "copy", label: "Copiar", keys: "Meta+C", disabled: inside },
      { action: "cut", label: "Cortar", keys: "Meta+X", disabled: inside },
      { action: "paste", label: "Pegar", keys: "Meta+V" },
      { action: "pasteStyle", label: "Pegar estilo", keys: "Alt+Meta+V" },
      { action: "pasteReplace", label: "Pegar para reemplazar", keys: "Shift+Meta+R", disabled: replaceDisabledReason(doc, selection) },
      { action: "duplicate", label: "Duplicar", keys: "Meta+D", disabled: inside },
    ],
    [
      { action: "rename", label: "Renombrar", keys: "F2", disabled: inside ?? (node ? undefined : "Elige una sola capa") },
      {
        action: "selectParent",
        label: "Seleccionar contenedor",
        keys: "Escape",
        disabled: !single ? "Elige una sola capa" : parent ? undefined : "Ya está en la raíz de la página",
      },
      ...(node?.children?.length ? [{ action: "selectChildren" as const, label: "Seleccionar hijos" }] : []),
      { action: "selectSimilar", label: "Seleccionar similares", keys: "Alt+Meta+A", disabled: inside },
    ],
    [
      { action: "group", label: "Agrupar", keys: "Meta+G", disabled: inside ?? sameParent },
      { action: "wrapFrame", label: "Envolver en frame", keys: "Alt+Meta+G", disabled: inside ?? sameParent },
      ...((node?.type === "frame" || node?.type === "group") && node.children?.length
        ? [{ action: "ungroup" as const, label: "Desagrupar", keys: "Shift+Meta+G" }]
        : []),
      { action: "autoLayout", label: node?.type === "frame" && (node.layout ?? "none") === "none" ? "Añadir auto layout" : "Envolver en auto layout", keys: "Shift+A", disabled: inside ?? sameParent },
      { action: "flipH", label: "Voltear en horizontal", keys: "Shift+H", disabled: flipLocked },
      { action: "flipV", label: "Voltear en vertical", keys: "Shift+V", disabled: flipLocked },
      { action: "rotateRight", label: "Girar 90° a la derecha", disabled: rotateLocked },
      { action: "rotateLeft", label: "Girar 90° a la izquierda", disabled: rotateLocked },
    ],
    [
      { action: "front", label: "Traer al frente", keys: frontKeys(), disabled: inside },
      { action: "forward", label: "Subir una capa", keys: "Meta+]", disabled: inside },
      { action: "backward", label: "Bajar una capa", keys: "Meta+[", disabled: inside },
      { action: "back", label: "Enviar al fondo", keys: backKeys(), disabled: inside },
    ],
  ];

  // Vectores (spec 020 · D14): editar puntos y convertir con una sola capa; booleanas con dos o más.
  const vector: MenuItem[] = [];
  if (node && VECTORIZABLE.has(node.type)) {
    const locked = isLocked(doc, node.id) ? "La capa está bloqueada" : undefined;
    vector.push({ action: "editPoints", label: "Editar puntos", keys: "Enter", disabled: locked });
    if (node.type !== "path") vector.push({ action: "flatten", label: "Convertir en trazado", keys: "Meta+E", disabled: locked });
  }
  // Recortar (spec 023 · D11): solo con una imagen; sin poder, el motivo en la opción.
  if (node?.type === "image") vector.push({ action: "crop", label: "Recortar imagen", keys: "Enter", disabled: cropProblem(doc, node.id) ?? undefined });
  // Spec 034: tras «Recortar imagen», con sus motivos (modelo, imagen remota, librería, otra en curso).
  if (node?.type === "image" && assets) vector.push(...assetProcessItems(assets, node.id));
  if (selection.length >= 2) {
    const problem = booleanProblem(doc, selection) ?? undefined;
    vector.push(
      { action: "union", label: "Unir selección", keys: "Alt+Shift+U", disabled: problem },
      { action: "subtract", label: "Restar selección", keys: "Alt+Shift+S", disabled: problem },
      { action: "intersect", label: "Intersecar selección", keys: "Alt+Shift+I", disabled: problem },
      { action: "exclude", label: "Excluir selección", keys: "Alt+Shift+X", disabled: problem },
    );
  }
  // Máscara (spec 023 · D11): alterna; sin poder, el motivo de `maskProblem` en la opción.
  const mask = maskState(doc, selection);
  vector.push(
    mask.kind === "remove"
      ? { action: "mask", label: "Quitar máscara", keys: maskKeys() }
      : { action: "mask", label: "Usar como máscara", keys: maskKeys(), disabled: mask.problem ?? undefined },
  );
  if (vector.length) sections.splice(3, 0, vector);

  const component: MenuItem[] = [];
  if (node?.type === "instance") {
    const main = node.ref ? locate(doc, node.ref)?.node : null;
    // Spec 032 · D12: el principal de una copia de librería se edita en su documento de origen.
    const link = libraryOfNode(doc, node.id);
    const fromLibrary = link ? `Es de la librería «${clipLabel(link.name)}»: edítalo en su documento` : undefined;
    component.push(
      { action: "goToComponent", label: "Ir al componente principal", disabled: main ? fromLibrary : "El componente ya no existe" },
      ...(link ? [{ action: "openLibrarySource" as const, label: "Abrir librería de origen", disabled: openSourceBlocker(link.name, linkStatus(link.id)) }] : []),
      { action: "resetInstance", label: "Restablecer cambios", disabled: instanceChanged(node) ? undefined : "La instancia no tiene cambios" },
      { action: "detach", label: "Desvincular instancia", keys: "Alt+Meta+B", disabled: main ? undefined : "El componente ya no existe" },
    );
  } else if (nodes.some((n) => n.type === "frame" && !n.reusable) || (nodes.length > 0 && !inside && nodes.every((n) => n.type !== "frame" && !n.reusable && !n.note))) {
    component.push({ action: "makeComponent", label: "Crear componente", keys: "Alt+Meta+K" });
  }
  component.push(...slotItems(doc, node));
  // Variantes y propiedades (spec 031 · D13).
  component.push(...componentVariantItems(doc, node, selection));
  if (component.length) sections.push(component);

  sections.push([
    { action: "toggleVisible", label: allHidden ? "Mostrar" : "Ocultar", keys: "Shift+Meta+H", disabled: inside },
    { action: "toggleLock", label: allLocked ? "Desbloquear" : "Bloquear", keys: "Shift+Meta+L", disabled: inside },
  ]);
  // Un frame raíz se puede ver a pantalla completa o volver vivo en el lienzo (scroll real, estados y enlaces).
  const rootFrame = !!node && node.type === "frame" && node.visible !== false && node.note !== true && !parent && doc.pages.some((p) => p.children.includes(node));
  sections.push([
    { action: "zoomSelection", label: "Zoom a la selección", keys: "Shift+2" },
    ...(rootFrame
      ? [
          { action: "presentFrame" as const, label: "Pantalla completa", keys: "Meta+Enter" },
          { action: "liveFrame" as const, label: node.web ? "Interactuar con la web" : "Interactuar con el frame", keys: "Shift+I" },
          ...(node.web ? [{ action: "webLayers" as const, label: "Convertir en capas editables" }] : []),
        ]
      : []),
    { action: "copyPng", label: "Copiar como PNG", disabled: single ? undefined : "Elige una sola capa" },
    { action: "exportImage", label: "Exportar imagen", disabled: selection.length ? undefined : "Selecciona una capa para exportar" },
    { action: "copySvg", label: "Copiar como SVG", disabled: single ? undefined : "Elige una sola capa" },
    { action: "copyReact", label: "Copiar como React", disabled: inside ?? (node ? undefined : "Elige una sola capa") },
    // Varias capas e hijos de instancia valen: se copia el fragmento de cada raíz (la instancia entera, si es un hijo).
    ...codeCopyItems(doc, selection, nodes.length > 0),
    ...variantItems(doc, selection, threads, docId),
    { action: "askAgent", label: notesText(doc, selection) ? "Enviar la nota al agente" : "Preguntar al agente" },
  ]);
  sections.push([{ action: "delete", label: "Borrar", keys: "Backspace", disabled: inside, danger: true }]);
  return sections;
}

function codeCopyItems(doc: JavDocument, selection: readonly string[], hasNode: boolean): MenuItem[] {
  const disabled = hasNode || selection.some(id => id.includes("/") && locate(doc, id.split("/")[0]!))
    ? undefined : "Selecciona una capa para copiar";
  return [
    { action: "copyHtml", label: "Copiar como HTML", keys: "Alt+Meta+C", disabled },
    { action: "copyHtmlTailwind", label: "Copiar como HTML + Tailwind", disabled },
    { action: "copyTailwindCss", label: "Copiar CSS de Tailwind", disabled },
  ];
}

/** Por qué no se puede abrir el origen (D7); sin estado conocido se intenta con la pista del vínculo. */
export function openSourceBlocker(name: string, status: LinkStatus | null): string | undefined {
  if (!status || OPENABLE.includes(status.state)) return undefined;
  const label = clipLabel(status.name || name);
  if (status.state === "missing") return `No se encuentra «${label}»`;
  if (status.state === "unpublished") return `«${label}» dejó de compartirse`;
  if (status.state === "ambiguous") return "Hay 2 documentos con esta librería: elige cuál";
  return "Faltan sus componentes";
}

/**
 * «Pedir variantes…» (spec 019): con cualquier selección; desactivada con el motivo de `variantSourceProblem`
 * si no es un único frame válido. «Usar esta variante»: solo sobre el contenedor de una variante de un grupo del
 * editor; desactivada mientras alguien trabaja (`blocker`).
 */
export function variantItems(doc: JavDocument, selection: string[], threads: Record<string, ChatThread>, docId?: string): MenuItem[] {
  const items: MenuItem[] = [];
  const problem = sourceProblem(variantSource(doc, selection, MIN_VARIANTS));
  items.push({ action: "requestVariants", label: "Pedir variantes…", disabled: problem ?? undefined });
  const variant = selection.length === 1 ? variantOfNode(threads, selection[0]!, docId) : null;
  if (variant) items.push({ action: "pickVariant", label: "Usar esta variante", disabled: variant.blocker ?? undefined });
  return items;
}

/**
 * ¿El objetivo de un evento (rueda) queda fuera de todas las raíces del menú? Los submenús se montan dentro de la
 * raíz; si alguno se montara en un portal, basta con añadir su nodo a `roots`. Una raíz ausente no contiene nada.
 */
export function isOutsideMenu<T>(target: T | null, roots: ReadonlyArray<{ contains(node: T | null): boolean } | null | undefined>): boolean {
  return !roots.some((root) => root?.contains(target) === true);
}
