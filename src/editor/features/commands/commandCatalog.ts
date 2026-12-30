import type { MenuAction } from "../canvas/contextMenuModel.ts";
import { maskKeys } from "../../state/maskActions.ts";
import { backKeys, frontKeys } from "../../lib/arrangeKeys.ts";

export type CommandGroup =
  | "Edición"
  | "Selección"
  | "Organizar"
  | "Vectores e imágenes"
  | "Componentes"
  | "Herramientas"
  | "Vista"
  | "Páginas"
  | "Paneles"
  | "Documento"
  | "Exportar"
  | "Imágenes"
  | "Agente"
  | "Ajustes"
  | "Ayuda";

export const NO_DOC = "Abre o crea un documento";
export const OFFLINE = "Sin conexión con el servidor Jav";

/** Ajustar y abrir la pizarra son locales. Deshacer y rehacer requieren además el servidor. */
export function viewActionReasons({ hasDoc, connected }: { hasDoc: boolean; connected: boolean }) {
  const noDoc = hasDoc ? undefined : NO_DOC;
  const history = noDoc ?? (connected ? undefined : OFFLINE);
  return { undo: history, redo: history, fit: noDoc, board: noDoc };
}

const ONE = "Selecciona una capa";
const SHAPE = "Selecciona una forma o un trazado";
const IMAGE = "Selecciona una imagen";
const TWO = "Selecciona dos o más formas";
const INSTANCE = "Selecciona una instancia";

/**
 * Datos de cada acción del menú contextual en la paleta. `Record` obliga a decidir sobre cada `MenuAction` nueva.
 * `need`: si el menú no la ofrece con la selección actual, se lista desactivada con este nombre y motivo; sin `need`
 * solo aparece cuando aplica (slots, variantes, propiedades, elegir variante: dependen de estructuras concretas).
 * `mutates`: cambia el documento por el servidor, así que sin conexión se desactiva.
 */
export const MENU_META: Record<MenuAction, { group: CommandGroup; keywords: string; mutates?: boolean; need?: { label: string; reason: string; keys?: string } }> = {
  copy: { group: "Edición", keywords: "portapapeles", need: { label: "Copiar", reason: ONE, keys: "Meta+C" } },
  cut: { group: "Edición", keywords: "portapapeles recortar", mutates: true, need: { label: "Cortar", reason: ONE, keys: "Meta+X" } },
  paste: { group: "Edición", keywords: "portapapeles", mutates: true },
  pasteStyle: { group: "Edición", keywords: "aspecto propiedades formato apariencia copiar estilo", mutates: true, need: { label: "Pegar estilo", reason: ONE, keys: "Alt+Meta+V" } },
  pasteReplace: { group: "Edición", keywords: "reemplazar sustituir portapapeles", mutates: true, need: { label: "Pegar para reemplazar", reason: ONE, keys: "Shift+Meta+R" } },
  duplicate: { group: "Edición", keywords: "clonar copiar repetir", mutates: true, need: { label: "Duplicar", reason: ONE, keys: "Meta+D" } },
  delete: { group: "Edición", keywords: "eliminar suprimir quitar", mutates: true, need: { label: "Borrar", reason: ONE, keys: "Backspace" } },
  rename: { group: "Edición", keywords: "nombre capa", mutates: true, need: { label: "Renombrar", reason: ONE, keys: "F2" } },
  selectParent: { group: "Selección", keywords: "padre subir nivel", need: { label: "Seleccionar contenedor", reason: ONE, keys: "Escape" } },
  // Solo desde el clic derecho del lienzo: necesita las capas bajo el puntero.
  selectLayer: { group: "Selección", keywords: "capa debajo superpuesta tapada" },
  selectChildren: { group: "Selección", keywords: "hijos bajar nivel" },
  selectAll: { group: "Selección", keywords: "todas" },
  selectSimilar: { group: "Selección", keywords: "iguales parecidas mismo tipo", need: { label: "Seleccionar similares", reason: ONE, keys: "Alt+Meta+A" } },
  group: { group: "Organizar", keywords: "juntar", mutates: true, need: { label: "Agrupar", reason: ONE, keys: "Meta+G" } },
  wrapFrame: { group: "Organizar", keywords: "envolver contenedor marco", mutates: true, need: { label: "Envolver en frame", reason: ONE, keys: "Alt+Meta+G" } },
  ungroup: { group: "Organizar", keywords: "separar", mutates: true, need: { label: "Desagrupar", reason: "Selecciona un grupo o un frame con capas", keys: "Shift+Meta+G" } },
  autoLayout: { group: "Organizar", keywords: "flex stack layout automático", mutates: true, need: { label: "Añadir auto layout", reason: ONE, keys: "Shift+A" } },
  flipH: { group: "Organizar", keywords: "voltear espejo reflejar", mutates: true, need: { label: "Voltear en horizontal", reason: ONE, keys: "Shift+H" } },
  flipV: { group: "Organizar", keywords: "voltear espejo reflejar", mutates: true, need: { label: "Voltear en vertical", reason: ONE, keys: "Shift+V" } },
  rotateRight: { group: "Organizar", keywords: "rotar rotación derecha horario", mutates: true, need: { label: "Girar 90° a la derecha", reason: ONE } },
  rotateLeft: { group: "Organizar", keywords: "rotar rotación izquierda antihorario", mutates: true, need: { label: "Girar 90° a la izquierda", reason: ONE } },
  front: { group: "Organizar", keywords: "orden capa delante arriba", mutates: true, need: { label: "Traer al frente", reason: ONE, keys: frontKeys() } },
  forward: { group: "Organizar", keywords: "orden capa delante arriba", mutates: true, need: { label: "Subir una capa", reason: ONE, keys: "Meta+]" } },
  backward: { group: "Organizar", keywords: "orden capa detrás abajo", mutates: true, need: { label: "Bajar una capa", reason: ONE, keys: "Meta+[" } },
  back: { group: "Organizar", keywords: "orden capa detrás abajo", mutates: true, need: { label: "Enviar al fondo", reason: ONE, keys: backKeys() } },
  toggleVisible: { group: "Organizar", keywords: "ocultar mostrar visibilidad ojo", mutates: true, need: { label: "Ocultar", reason: ONE, keys: "Shift+Meta+H" } },
  toggleLock: { group: "Organizar", keywords: "bloquear desbloquear candado", mutates: true, need: { label: "Bloquear", reason: ONE, keys: "Shift+Meta+L" } },
  editPoints: { group: "Vectores e imágenes", keywords: "vector nodos trazado", need: { label: "Editar puntos", reason: SHAPE, keys: "Enter" } },
  flatten: { group: "Vectores e imágenes", keywords: "vector aplanar trazado", mutates: true, need: { label: "Convertir en trazado", reason: SHAPE, keys: "Meta+E" } },
  crop: { group: "Vectores e imágenes", keywords: "recortar imagen", need: { label: "Recortar imagen", reason: IMAGE, keys: "Enter" } },
  mask: { group: "Vectores e imágenes", keywords: "máscara recorte clip", mutates: true, need: { label: "Usar como máscara", reason: ONE, keys: maskKeys() } },
  union: { group: "Vectores e imágenes", keywords: "booleana combinar", mutates: true, need: { label: "Unir selección", reason: TWO, keys: "Alt+Shift+U" } },
  subtract: { group: "Vectores e imágenes", keywords: "booleana restar", mutates: true, need: { label: "Restar selección", reason: TWO, keys: "Alt+Shift+S" } },
  intersect: { group: "Vectores e imágenes", keywords: "booleana intersección", mutates: true, need: { label: "Intersecar selección", reason: TWO, keys: "Alt+Shift+I" } },
  exclude: { group: "Vectores e imágenes", keywords: "booleana excluir", mutates: true, need: { label: "Excluir selección", reason: TWO, keys: "Alt+Shift+X" } },
  removeBackground: { group: "Vectores e imágenes", keywords: "quitar fondo recortar persona ia", need: { label: "Quitar fondo", reason: IMAGE } },
  vectorize: { group: "Vectores e imágenes", keywords: "vectorizar trazar svg", need: { label: "Vectorizar…", reason: IMAGE } },
  makeComponent: { group: "Componentes", keywords: "componente reutilizable símbolo", mutates: true, need: { label: "Crear componente", reason: "Selecciona una capa que no sea componente", keys: "Alt+Meta+K" } },
  makeSlot: { group: "Componentes", keywords: "slot hueco contenido", mutates: true },
  removeSlot: { group: "Componentes", keywords: "slot hueco quitar", mutates: true },
  combineVariants: { group: "Componentes", keywords: "variantes conjunto combinar", mutates: true },
  addVariant: { group: "Componentes", keywords: "variante nueva", mutates: true },
  propVisible: { group: "Componentes", keywords: "propiedad booleana visible", mutates: true },
  propText: { group: "Componentes", keywords: "propiedad texto", mutates: true },
  propSwap: { group: "Componentes", keywords: "propiedad intercambio swap", mutates: true },
  goToComponent: { group: "Componentes", keywords: "principal maestro original", need: { label: "Ir al componente principal", reason: INSTANCE } },
  openLibrarySource: { group: "Componentes", keywords: "librería origen documento" },
  resetInstance: { group: "Componentes", keywords: "restablecer overrides cambios", mutates: true, need: { label: "Restablecer cambios", reason: INSTANCE } },
  detach: { group: "Componentes", keywords: "desvincular separar instancia", mutates: true, need: { label: "Desvincular instancia", reason: INSTANCE, keys: "Alt+Meta+B" } },
  zoomSelection: { group: "Vista", keywords: "zoom encuadrar selección", need: { label: "Zoom a la selección", reason: ONE, keys: "Shift+2" } },
  presentFrame: { group: "Vista", keywords: "presentar pantalla completa frame landing desplazar", need: { label: "Pantalla completa", reason: "Selecciona un frame raíz", keys: "Meta+Enter" } },
  liveFrame: { group: "Vista", keywords: "interactuar vivo prototipo scroll hover probar", need: { label: "Interactuar con el frame", reason: "Selecciona un frame raíz", keys: "Shift+I" } },
  webLayers: { group: "Vista", keywords: "web capas editables convertir reproducir importar frame", mutates: true, need: { label: "Convertir en capas editables", reason: "Selecciona un frame web" } },
  fit: { group: "Vista", keywords: "" },
  togglePanels: { group: "Vista", keywords: "" },
  copyPng: { group: "Exportar", keywords: "imagen portapapeles captura", need: { label: "Copiar como PNG", reason: ONE } },
  copySvg: { group: "Exportar", keywords: "vector imagen portapapeles", need: { label: "Copiar como SVG", reason: ONE } },
  exportImage: { group: "Exportar", keywords: "descargar png jpeg webp svg pdf imagen", need: { label: "Exportar imagen", reason: ONE } },
  copyReact: { group: "Exportar", keywords: "código jsx tailwind portapapeles", need: { label: "Copiar como React", reason: ONE } },
  copyHtml: { group: "Exportar", keywords: "código web portapapeles", need: { label: "Copiar como HTML", reason: ONE, keys: "Alt+Meta+C" } },
  copyHtmlTailwind: { group: "Exportar", keywords: "código html tailwind portapapeles", need: { label: "Copiar como HTML + Tailwind", reason: ONE } },
  copyTailwindCss: { group: "Exportar", keywords: "tema css tailwind portapapeles", need: { label: "Copiar CSS de Tailwind", reason: ONE } },
  requestVariants: { group: "Agente", keywords: "variantes ia agentes alternativas", mutates: true, need: { label: "Pedir variantes…", reason: "Selecciona un frame" } },
  pickVariant: { group: "Agente", keywords: "elegir variante ganadora", mutates: true },
  askAgent: { group: "Agente", keywords: "ia chat preguntar claude codex", need: { label: "Preguntar al agente", reason: ONE } },
  generateImage: { group: "Imágenes", keywords: "" },
  stockPhotos: { group: "Imágenes", keywords: "" },
  generateIcon: { group: "Imágenes", keywords: "" },
};
