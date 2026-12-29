import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesKeyboardEvent } from "@tanstack/react-hotkeys";
import type { MenuItemConstructorOptions } from "electron";
import { menuTemplate, type MenuActions } from "../../../desktop/menu.ts";
import { KEYBOARD_COMMANDS, keyboardCommand, type CommandId } from "../../../src/core/keyboard/commands.ts";
import { bindingsFor, chordSignature, commandAccelerator, commandChords, concreteChords } from "../../../src/core/keyboard/resolve.ts";
import type { CommandSpec, KeyPlatform } from "../../../src/core/keyboard/types.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { composerKeyAction } from "../../../src/editor/features/agent/queueModel.ts";
import { isPixelSnapShortcut, isRulersShortcut, zoomShortcut } from "../../../src/editor/features/canvas/canvasShortcuts.ts";
import { buildMenu, type MenuItem } from "../../../src/editor/features/canvas/contextMenuModel.ts";
import { allowedInInteract } from "../../../src/editor/features/canvas/interactKeys.ts";
import { barKeyAction } from "../../../src/editor/features/capture/captureBarModel.ts";
import { buildCommands, isPaletteShortcut, type CommandContext } from "../../../src/editor/features/commands/commandModel.ts";
import { shortcutCatalog } from "../../../src/editor/features/shortcuts/shortcutCatalog.ts";
import { isNoteShortcut } from "../../../src/editor/features/whiteboard/whiteboardModel.ts";
import { presenterCommand, type PresenterCommand } from "../../../src/editor/lib/presentKeys.ts";
import { isMaskShortcut } from "../../../src/editor/state/maskActions.ts";
import { hotkeyDeclaration } from "../../../src/editor/state/appHotkeys.ts";
import { ALL_MODS, modsLabel, usEvent } from "../../helpers/keyEvents.ts";

/*
 * Paridad del registro (`core/keyboard/commands.ts`) con lo que la app ENSEÑA hoy (ayuda de atajos, paleta, menú
 * contextual, menú nativo) y con lo que los clasificadores puros ACEPTAN hoy. Fase 1: nada se arregla aquí en
 * silencio. Cada diferencia está en las tablas de excepciones del final, comentada, para que el dueño decida en la
 * fase que toque; una diferencia nueva (o una que desaparece) rompe la prueba.
 *
 * Cómo se lee una fila: `fuente | qué | detalle`. «registro» = lo que dice el registro; «actual» = lo que hace o
 * enseña hoy el código. Las firmas son posiciones de teclado US (`Control+Alt+Shift+Meta+Tecla`).
 */

const PLATFORMS: readonly KeyPlatform[] = ["mac", "windows"];
const commands: readonly CommandSpec[] = KEYBOARD_COMMANDS;

// ── Firmas de lo que enseñan las fuentes ────────────────────────────────────────────────────────────────

const POSITION: Record<string, string> = { "]": "BracketRight", "[": "BracketLeft", "\\": "Backslash", "'": "Quote", Plus: "+", Minus: "-", Space: "Space" };
/** «Shift+Meta+Z» (formato aria-keyshortcuts) → firma de posición US. */
function ariaSignature(aria: string): string {
  const parts = aria.split("+");
  const k = parts.pop()!;
  const pos = /^[A-Za-z]$/.test(k) ? `Key${k.toUpperCase()}` : /^[0-9]$/.test(k) ? `Digit${k}` : (POSITION[k] ?? k);
  return [parts.includes("Control") && "Control", parts.includes("Alt") && "Alt", parts.includes("Shift") && "Shift", parts.includes("Meta") && "Meta", pos].filter(Boolean).join("+");
}
/** «Shift+CmdOrCtrl+E» (acelerador de Electron) → firma de posición US en la plataforma. */
function acceleratorSignature(acc: string, platform: KeyPlatform): string {
  const parts = acc.split("+");
  const k = parts.pop()!;
  const has = (...names: string[]) => parts.some((p) => names.includes(p));
  const ctrl = has("Ctrl", "Control") || (platform !== "mac" && has("CmdOrCtrl", "CommandOrControl"));
  const meta = has("Cmd", "Command", "Super", "Meta") || (platform === "mac" && has("CmdOrCtrl", "CommandOrControl"));
  return [ctrl && "Control", has("Alt", "Option") && "Alt", has("Shift") && "Shift", meta && "Meta", ariaSignature(k)].filter(Boolean).join("+");
}
const signaturesOf = (ids: readonly CommandId[], platform: KeyPlatform) => new Set(ids.flatMap((id) => commandChords(keyboardCommand(id), platform).map(chordSignature)));

// ── Mapa fuente → comandos del registro ([] = no es un comando del registro; va a las excepciones) ─────

const CATALOG: Record<string, CommandId[]> = {
  "Herramientas›Seleccionar": ["tool.select"],
  "Herramientas›Frame, rectángulo, elipse, texto": ["tool.frame", "tool.rect", "tool.ellipse", "tool.text"],
  "Herramientas›Pluma": ["tool.pen"],
  "Herramientas›Nota adhesiva": ["tool.note"],
  "Herramientas›Línea · flecha": ["tool.line", "tool.arrow"],
  "Herramientas›Escala": ["tool.scale"],
  "Herramientas›Interactuar": ["tool.interact"],
  "Herramientas›Mover lienzo": ["tool.hand"],
  "Herramientas›Zoom": ["tool.zoom"],
  "Selección›Seleccionar todo": ["editor.selectAll"],
  "Selección›Seleccionar similares": ["editor.selectSimilar"],
  "Selección›Entrar en el grupo · contenedor": ["editor.enter", "editor.escape"],
  "Selección›Menú de acciones": ["editor.contextMenu", "layerRow.contextMenu"],
  "Edición›Copiar, cortar, pegar": [],
  "Edición›Copiar como HTML": ["editor.copyHtml"],
  "Edición›Duplicar": ["editor.duplicate"],
  "Edición›Borrar": ["editor.delete"],
  "Edición›Renombrar capa": ["editor.rename", "layerRow.rename"],
  "Edición›Deshacer · rehacer": ["editor.undo", "editor.redo"],
  "Edición›Editar puntos": ["editor.enter"],
  "Edición›Recortar imagen": ["editor.enter"],
  "Edición›Convertir en trazado": ["editor.flatten"],
  "Edición›Usar como máscara · quitar máscara": ["editor.mask"],
  "Edición›Unir · restar · intersecar · excluir": ["editor.union", "editor.subtract", "editor.intersect", "editor.exclude"],
  "Editar trazado›Mover puntos · Pluma": ["pathEdit.moveMode", "pathEdit.penMode"],
  "Editar trazado›Salir": ["pathEdit.exit", "pathEdit.escape"],
  "Recortar›Aplicar": ["crop.apply"],
  "Recortar›Cancelar": ["crop.cancel"],
  "Organizar›Agrupar · desagrupar": ["editor.group", "editor.ungroup"],
  "Organizar›Envolver en frame": ["editor.wrapFrame"],
  "Organizar›Auto layout": ["editor.autoLayout"],
  "Organizar›Voltear en horizontal · vertical": ["editor.flipH", "editor.flipV"],
  "Organizar›Subir · bajar una capa": ["editor.forward", "editor.backward"],
  "Organizar›Traer al frente · enviar al fondo": ["editor.front", "editor.back"],
  "Organizar›Ocultar · bloquear": ["editor.toggleVisibility", "editor.toggleLock"],
  "Componentes›Crear componente": ["editor.makeComponent"],
  "Componentes›Desvincular instancia": ["editor.detach"],
  "Agente›Enviar · nueva línea": ["composer.send"],
  "Agente›Poner en cola con el agente trabajando": ["composer.send"],
  "Agente›Interrumpir y enviar ya": ["composer.interrupt"],
  "Vista›Zoom": ["editor.zoomIn", "editor.zoomOut"],
  "Vista›Zoom al 100 %": ["editor.zoom100"],
  "Vista›Ajustar a pantalla · a la selección": ["editor.fit", "editor.zoomSelection"],
  "Vista›Reglas y guías (arrastra desde una regla)": ["editor.toggleRulers"],
  "Vista›Ajuste a píxeles": ["editor.togglePixelSnap"],
  "Vista›Mostrar u ocultar paneles": ["editor.togglePanels"],
  "Vista›Presentar · con vista del presentador": ["editor.present", "editor.presentPresenter"],
  "Vista›Buscar acciones (paleta de comandos)": ["editor.palette"],
  "Vista›Atajos de teclado": ["editor.shortcuts"],
  "Dentro de la presentación›Láser · dibujar · foco": ["presentation.laser", "presentation.draw", "presentation.spotlight"],
  "Dentro de la presentación›Borrar dibujos de esta diapositiva": ["presentation.clearInk"],
  "Dentro de la presentación›Acercar · alejar · encajar": ["presentation.zoomIn", "presentation.zoomOut", "presentation.fit"],
  "Dentro de la presentación›Diapositivas ⇄ tour": ["presentation.toggleMode"],
  "Dentro de la presentación›Vista del presentador ⇄ esta ventana": ["presentation.toggleView"],
  "Dentro de la presentación›Pausar o reanudar el temporizador": ["presentation.toggleTimer"],
  "Dentro de la presentación›Pantalla completa de esta ventana": ["presentation.fullscreen"],
  "Dentro de la presentación›Terminar": ["presentation.escape"],
};

/** Acciones del menú contextual (y `menu:*` de la paleta). */
const MENU: Record<string, CommandId[]> = {
  copy: [], cut: [], paste: [],
  duplicate: ["editor.duplicate"], delete: ["editor.delete"], rename: ["editor.rename"], selectParent: ["editor.escape"],
  selectSimilar: ["editor.selectSimilar"], selectAll: ["editor.selectAll"], group: ["editor.group"], wrapFrame: ["editor.wrapFrame"],
  ungroup: ["editor.ungroup"], autoLayout: ["editor.autoLayout"], flipH: ["editor.flipH"], flipV: ["editor.flipV"],
  front: ["editor.front"], forward: ["editor.forward"], backward: ["editor.backward"], back: ["editor.back"],
  editPoints: ["editor.enter"], crop: ["editor.enter"], flatten: ["editor.flatten"],
  union: ["editor.union"], subtract: ["editor.subtract"], intersect: ["editor.intersect"], exclude: ["editor.exclude"],
  mask: ["editor.mask"], detach: ["editor.detach"], makeComponent: ["editor.makeComponent"],
  toggleVisible: ["editor.toggleVisibility"], toggleLock: ["editor.toggleLock"],
  zoomSelection: ["editor.zoomSelection"], copyHtml: ["editor.copyHtml"], fit: ["editor.fit"], togglePanels: ["editor.togglePanels"],
};

/** Comandos `app:*`/`tool:*` de la paleta. */
const PALETTE: Record<string, CommandId[]> = {
  "app:undo": ["editor.undo"], "app:redo": ["editor.redo"], "app:selectAll": ["editor.selectAll"], "app:editText": ["editor.enter"],
  "app:pageMoveUp": ["pageRow.moveUp"], "app:pageMoveDown": ["pageRow.moveDown"],
  "app:zoomIn": ["editor.zoomIn"], "app:zoomOut": ["editor.zoomOut"], "app:zoom100": ["editor.zoom100"], "app:fit": ["editor.fit"],
  "app:togglePanels": ["editor.togglePanels"], "app:toggleRulers": ["editor.toggleRulers"], "app:togglePixelSnap": ["editor.togglePixelSnap"],
  "app:present": ["editor.present"], "app:presentPresenter": ["editor.presentPresenter"], "app:prevPage": ["editor.prevPage"],
  "app:nextPage": ["editor.nextPage"], "app:shortcuts": ["editor.shortcuts"],
  ...Object.fromEntries(["select", "frame", "rect", "line", "arrow", "ellipse", "pen", "text", "note", "scale", "interact", "hand", "zoom"].map((t) => [`tool:${t}`, [`tool.${t}` as CommandId]])),
};

/** Elementos del menú nativo con acelerador. */
const NATIVE: Record<string, CommandId[]> = {
  "Nuevo documento": ["native.newDocument"], "Abrir…": ["native.open"], "Exportar selección a React…": ["native.exportReact"],
  Deshacer: ["native.undo"], Rehacer: ["native.redo"], Salir: ["native.quit"],
};

/** Comandos que la ayuda explica con un gesto en texto («Flechas», «N + ↵»…) en vez de una combinación. */
const GESTURE_DOCUMENTED: readonly CommandId[] = [
  "editor.nudge", "editor.nudgeLarge", "crop.nudge",
  "presentation.next", "presentation.prev", "presentation.first", "presentation.last", "presentation.gotoDigit", "presentation.goto",
];

// ── Contexto de la paleta (como en commandModel.test.ts) ─────────────────────────────────────────────────

function ctx(over: Partial<CommandContext> = {}): CommandContext {
  const doc = starterDocument();
  return {
    doc, docId: "d1", documents: [{ id: "d1", name: "Proyecto Jav" }], pageId: doc.pages[0]!.id, selection: [], parentOf: () => null,
    panels: true, rightPanel: true, showGrid: true, snap: true, follow: false, tool: "select", tab: "design", connected: true,
    threads: {}, slideCount: 2, rootCount: 3, importBlocked: null, webBlocked: null, captureBlocked: null, ...over,
  };
}

interface Advertised { source: string; platform: KeyPlatform; label: string; keys: string; ids: CommandId[] | undefined }

/**
 * `maskKeys()` lee `navigator` (Node 26 lo tiene y en macOS dice «MacIntel»). Para que la prueba no dependa de la
 * máquina, la paleta y el menú contextual se construyen con la plataforma fijada.
 */
function withNavigator<T>(platform: KeyPlatform, run: () => T): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: platform === "mac" ? "MacIntel" : "Win32", userAgent: "" } });
  try {
    return run();
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
}

/** Todo lo que enseñan la ayuda, la paleta y el menú contextual, en Mac y en Windows. Cadenas en formato ARIA. */
function advertised(): Advertised[] {
  const out: Advertised[] = [];
  for (const platform of PLATFORMS) {
    const { groups, extra } = shortcutCatalog(platform === "mac");
    for (const section of [...groups, ...extra]) {
      for (const [label, bindings] of [...section.items, ...(section.more ?? [])]) {
        const name = `${section.title}›${label}`;
        for (const b of bindings) if (typeof b === "string") out.push({ source: "ayuda", platform, label: name, keys: b, ids: CATALOG[name] });
      }
    }
    withNavigator(platform, () => {
      for (const c of buildCommands(ctx({ selection: ["cta"] }))) {
        if (!c.keys) continue;
        const ids = c.id.startsWith("menu:") ? MENU[c.id.slice(5)] : PALETTE[c.id];
        out.push({ source: "paleta", platform, label: c.id, keys: c.keys, ids });
      }
      const doc = starterDocument();
      const items: MenuItem[] = [...buildMenu(doc, [], () => null, true).flat(), ...buildMenu(doc, ["cta"], () => null, true).flat()];
      for (const i of items) if (i.keys) out.push({ source: "menú contextual", platform, label: i.action, keys: i.keys, ids: MENU[i.action] });
    });
  }
  return out;
}

const noop = () => {};
const ACTIONS: MenuActions = { newDocument: noop, open: noop, importWeb: noop, revealDocuments: noop, exportReact: noop, exportHtml: noop, undo: noop, redo: noop };
/** Elementos del menú nativo con acelerador (incluido Salir, que además tiene el rol `quit`). */
function nativeItems(platform: NodeJS.Platform): MenuItemConstructorOptions[] {
  const walk = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
    items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? walk(i.submenu) : [])]);
  return walk(menuTemplate(platform, false, ACTIONS)).filter((i) => i.accelerator);
}

/**
 * Fuera de Mac las fuentes escriben «Meta» en formato ARIA y `formatShortcut` lo PINTA como Ctrl. Para lo que se ve
 * cuenta la traducción; para lo que oye un lector de pantalla cuenta el literal. Se comprueban las dos cosas.
 */
const ORDER = ["Control", "Alt", "Shift", "Meta"];
/** Separa una firma en modificadores y tecla (la tecla puede ser «+»). */
const splitSignature = (sig: string): [string[], string] => {
  const key = sig.endsWith("++") || sig === "+" ? "+" : sig.slice(sig.lastIndexOf("+") + 1);
  return [sig.slice(0, Math.max(0, sig.length - key.length - 1)).split("+").filter(Boolean), key];
};
const shownOnPc = (sig: string) => {
  const [mods, key] = splitSignature(sig);
  const pc = new Set(mods.map((m) => (m === "Meta" ? "Control" : m)));
  return [...ORDER.filter((m) => pc.has(m)), key].join("+");
};

/** Diferencias entre las fuentes y el registro. */
function surfaceDisagreements(): string[] {
  const rows = new Set<string>();
  const documented = new Set<string>(GESTURE_DOCUMENTED);
  const shown = new Map<string, Set<string>>();
  for (const a of advertised()) {
    if (a.ids === undefined) { rows.add(`${a.source} | sin mapa | ${a.label} ${a.keys} @${a.platform}`); continue; }
    if (a.ids.length === 0) { rows.add(`${a.source} | no es comando del registro | ${a.label} ${a.keys} @${a.platform}`); continue; }
    const literal = ariaSignature(a.keys);
    const seen = a.platform === "mac" ? literal : shownOnPc(literal);
    const hitSeen = a.ids.filter((id) => signaturesOf([id], a.platform).has(seen));
    const hitLiteral = a.ids.filter((id) => signaturesOf([id], a.platform).has(literal));
    if (!hitSeen.length) { rows.add(`${a.source} | enseña algo que el registro no tiene | ${a.label} ${a.keys} @${a.platform}`); continue; }
    if (!hitLiteral.length) rows.add(`${a.source} | aria-keyshortcuts dice Meta, se ve y funciona Ctrl | ${a.label} ${a.keys} @${a.platform}`);
    for (const id of hitSeen) {
      const scope = keyboardCommand(id).scope;
      if (a.source === "paleta" && (scope === "pageRow" || scope === "layerRow")) rows.add(`paleta | enseña sin decir que solo vale en la fila enfocada | ${a.label} ${a.keys} → ${id}`);
      documented.add(id);
      shown.set(`${id}@${a.platform}`, (shown.get(`${id}@${a.platform}`) ?? new Set()).add(seen));
    }
  }
  for (const platform of ["darwin", "win32", "linux"] as const) {
    const p: KeyPlatform = platform === "darwin" ? "mac" : platform === "win32" ? "windows" : "linux";
    for (const item of nativeItems(platform)) {
      const ids = NATIVE[item.label!];
      if (!ids) { rows.add(`menú nativo | sin mapa | ${item.label} ${String(item.accelerator)} @${p}`); continue; }
      const sig = acceleratorSignature(String(item.accelerator), p);
      if (!signaturesOf(ids, p).has(sig)) rows.add(`menú nativo | acelerador distinto del registro | ${item.label} ${String(item.accelerator)} @${p}`);
      const generated = commandAccelerator(keyboardCommand(ids[0]!), p);
      if (!generated.ok || acceleratorSignature(generated.accelerator, p) !== sig) rows.add(`menú nativo | el acelerador generado no coincide | ${item.label} @${p}`);
      documented.add(ids[0]!);
    }
  }
  for (const c of commands) {
    if (documented.has(c.id) === !!c.undocumented) rows.add(`registro | marca undocumented incoherente | ${c.id}`);
  }
  // Alternativas que funcionan pero ninguna fuente enseña (solo en comandos que alguna fuente sí enseña).
  for (const c of commands) {
    for (const platform of PLATFORMS) {
      const seen = shown.get(`${c.id}@${platform}`);
      if (!seen) continue;
      for (const b of bindingsFor(c, platform)) {
        if (b.kind !== "chord") continue;
        const native = chordSignature(concreteChords(b.chord, platform)[0]!);
        if (!seen.has(native)) rows.add(`registro | alternativa sin enseñar | ${c.id} ${native} @${platform}`);
      }
    }
  }
  // Menú nativo frente al editor: dos caminos para la misma acción.
  for (const [nativeId, editorId] of [["native.undo", "editor.undo"], ["native.redo", "editor.redo"]] as const) {
    for (const platform of ["mac", "windows", "linux"] as const) {
      const nat = signaturesOf([nativeId], platform), ed = signaturesOf([editorId], platform);
      for (const sig of ed) if (!nat.has(sig)) rows.add(`menú nativo ↔ editor | el editor acepta y el menú no | ${editorId} ${sig} @${platform}`);
      for (const sig of nat) if (!ed.has(sig)) rows.add(`menú nativo ↔ editor | el menú acepta y el editor no | ${nativeId} ${sig} @${platform}`);
    }
  }
  return [...rows].sort();
}

// ── Clasificadores puros actuales frente al registro con el emparejador de TanStack ─────────────────────

const CODES = [
  ...Array.from({ length: 26 }, (_, i) => `Key${String.fromCharCode(65 + i)}`),
  ...Array.from({ length: 10 }, (_, i) => `Digit${i}`),
  "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Quote", "Slash", "Space",
  "Enter", "Escape", "Backspace", "Delete", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "F2", "F10",
];

/** Qué comando del registro (entre `ids`) dispara TanStack con este evento. */
function registryHit(ids: readonly CommandId[], e: KeyboardEvent, platform: KeyPlatform): string | null {
  const hit = ids.filter((id) => hotkeyDeclaration(id, platform).chords.some((c) => matchesKeyboardEvent(e, c, platform)));
  return hit.length ? hit.join(",") : null;
}

const PRESENTER: Record<string, CommandId> = {
  "nav:next": "presentation.next", "nav:prev": "presentation.prev", "nav:first": "presentation.first", "nav:last": "presentation.last",
  digit: "presentation.gotoDigit", goto: "presentation.goto", "tool:laser": "presentation.laser", "tool:draw": "presentation.draw",
  "tool:spotlight": "presentation.spotlight", clearInk: "presentation.clearInk", "zoom:in": "presentation.zoomIn", "zoom:out": "presentation.zoomOut",
  fit: "presentation.fit", toggleMode: "presentation.toggleMode", toggleView: "presentation.toggleView", toggleTimer: "presentation.toggleTimer",
  fullscreen: "presentation.fullscreen", help: "presentation.help", escape: "presentation.escape",
};
const presenterId = (c: PresenterCommand | null): string | null => {
  if (!c) return null;
  const sub = c.kind === "nav" ? `nav:${c.action}` : c.kind === "tool" ? `tool:${c.tool}` : c.kind === "zoom" ? `zoom:${c.dir}` : c.kind;
  return PRESENTER[sub] ?? null;
};
const pick = <T extends string>(map: Partial<Record<T, string>>, value: T | null): string | null => (value === null ? null : (map[value] ?? null));

interface Classifier { name: string; ids: readonly CommandId[]; legacy: (e: KeyboardEvent, platform: KeyPlatform) => string | null }
/** Los de Interactuar que pasan por el filtro (paleta, presentar y desplazar salen antes en `useShortcuts`). */
const INTERACT_FILTERED = commands
  .filter((c) => (c.scope === "interact" || c.alsoIn?.includes("interact")) && !["editor.palette", "editor.present", "editor.presentPresenter", "interact.scroll", "interact.scrollLarge"].includes(c.id))
  .map((c) => c.id as CommandId);
const CLASSIFIERS: Classifier[] = [
  { name: "zoomShortcut", ids: ["editor.zoomIn", "editor.zoomOut", "editor.zoom100", "editor.fit"],
    legacy: (e) => pick({ in: "editor.zoomIn", out: "editor.zoomOut", actual: "editor.zoom100", fit: "editor.fit" }, zoomShortcut(e)) },
  { name: "isPixelSnapShortcut", ids: ["editor.togglePixelSnap"], legacy: (e) => (isPixelSnapShortcut(e) ? "editor.togglePixelSnap" : null) },
  { name: "isRulersShortcut", ids: ["editor.toggleRulers"], legacy: (e) => (isRulersShortcut(e) ? "editor.toggleRulers" : null) },
  { name: "isMaskShortcut", ids: ["editor.mask"], legacy: (e, p) => (isMaskShortcut(e, p === "mac") ? "editor.mask" : null) },
  { name: "isPaletteShortcut", ids: ["editor.palette"], legacy: (e) => (isPaletteShortcut(e) ? "editor.palette" : null) },
  { name: "isNoteShortcut", ids: ["tool.note"], legacy: (e) => (isNoteShortcut(e) ? "tool.note" : null) },
  // allowedInInteract es un filtro (sí/no): se compara con «algún comando de Interactuar».
  { name: "allowedInInteract", ids: INTERACT_FILTERED, legacy: (e) => (allowedInInteract(e) ? "permitido" : null) },
  { name: "presenterCommand", ids: Object.values(PRESENTER), legacy: (e) => presenterId(presenterCommand(e, true)) },
  { name: "composerKeyAction", ids: ["composer.send", "composer.interrupt"],
    legacy: (e, p) => pick({ send: "composer.send", queue: "composer.send", interrupt: "composer.interrupt" }, composerKeyAction(e, true, p === "mac")) },
  { name: "barKeyAction", ids: ["capture.take", "capture.close"],
    legacy: (e) => pick({ capture: "capture.take", close: "capture.close" }, barKeyAction(e.key, { role: null, tag: "DIV" })) },
];

/**
 * Diferencias agrupadas por clasificador, resultado y tecla; los modificadores de cada grupo van al final («∅» = sin
 * modificadores). Si Mac y Windows coinciden se escribe una sola fila `@mac+windows`.
 */
function classifierDisagreements(): string[] {
  const groups = new Map<string, Map<KeyPlatform, string[]>>();
  for (const cl of CLASSIFIERS) {
    for (const platform of PLATFORMS) {
      for (const code of CODES) {
        for (const mods of ALL_MODS) {
          const e = usEvent(code, mods, platform);
          const legacy = cl.legacy(e, platform);
          let registry = registryHit(cl.ids, e, platform);
          if (cl.name === "allowedInInteract" && registry) registry = "permitido";
          if (legacy === registry) continue;
          const k = `${cl.name} | actual=${legacy ?? "—"} registro=${registry ?? "—"} | ${code}`;
          const byPlatform = groups.get(k) ?? new Map<KeyPlatform, string[]>();
          byPlatform.set(platform, [...(byPlatform.get(platform) ?? []), modsLabel(mods)]);
          groups.set(k, byPlatform);
        }
      }
    }
  }
  return [...groups].flatMap(([k, byPlatform]) => {
    const mac = byPlatform.get("mac")?.join(" "), win = byPlatform.get("windows")?.join(" ");
    if (mac === win) return [`${k} @mac+windows | ${mac}`];
    return [...(mac ? [`${k} @mac | ${mac}`] : []), ...(win ? [`${k} @windows | ${win}`] : [])];
  }).sort();
}

// ── Ramas en línea (no exportadas) de los manejadores actuales ──────────────────────────────────────────

/**
 * Lo que los manejadores con ramas en línea (`useShortcuts`, Inicio, trazado, pluma) aceptan hoy y el registro no,
 * o al revés. No se pueden ejecutar sin DOM, así que cada fila cita la línea que lo decide (leída en esta fase) y la
 * prueba comprueba el lado del registro: si `actual` dispara, el registro NO; si `actual` falla, el registro SÍ.
 */
interface InlineException { id: CommandId; platform: KeyPlatform; code: string; mods: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean }; actual: "dispara" | "no dispara"; ref: string; key?: string }
const INLINE_EXCEPTIONS: readonly InlineException[] = [
  // ── Modificadores de más que hoy también valen (accidentales; el registro los rechaza) ──
  { id: "editor.duplicate", platform: "mac", code: "KeyD", mods: { meta: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:162 `mod && key === \"d\"`" },
  { id: "editor.duplicate", platform: "windows", code: "KeyD", mods: { ctrl: true, alt: true }, actual: "dispara", ref: "app/useShortcuts.ts:162" },
  { id: "editor.togglePanels", platform: "mac", code: "Backslash", mods: { meta: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:151 `mod && e.code === \"Backslash\"`" },
  { id: "editor.togglePanels", platform: "windows", code: "Backslash", mods: { ctrl: true, alt: true }, actual: "dispara", ref: "app/useShortcuts.ts:151" },
  { id: "tool.frame", platform: "mac", code: "KeyF", mods: { shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:242 `TOOL_KEYS[e.key.toLowerCase()]` sin mirar Mayús (⇧F/⇧O/⇧T/⇧P/⇧K/⇧I/⇧Z)" },
  { id: "tool.zoom", platform: "windows", code: "KeyZ", mods: { shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:242" },
  { id: "editor.rename", platform: "mac", code: "F2", mods: { alt: true }, actual: "dispara", ref: "app/useShortcuts.ts:148 `!mod && e.key === \"F2\"` (⌥ y ⇧ valen)" },
  { id: "editor.rename", platform: "windows", code: "F2", mods: { shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:148" },
  { id: "editor.delete", platform: "mac", code: "Backspace", mods: { meta: true }, actual: "dispara", ref: "app/useShortcuts.ts:199 sin comprobar modificadores (⌘⌫ borra la selección)" },
  { id: "editor.delete", platform: "windows", code: "Delete", mods: { ctrl: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:199" },
  { id: "editor.nudge", platform: "mac", code: "ArrowLeft", mods: { alt: true }, actual: "dispara", ref: "app/useShortcuts.ts:223 + lib/editorPreferences.ts:156 `nudgeDelta(key, shift)` ignora ⌥ y ⌘" },
  { id: "editor.nudge", platform: "windows", code: "ArrowUp", mods: { ctrl: true }, actual: "dispara", ref: "app/useShortcuts.ts:223" },
  { id: "editor.escape", platform: "mac", code: "Escape", mods: { meta: true }, actual: "dispara", ref: "app/useShortcuts.ts:209 `key === \"escape\"` con cualquier modificador" },
  { id: "editor.enter", platform: "mac", code: "Enter", mods: { shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:212 (⇧↵ y ⌥↵ entran)" },
  { id: "editor.enter", platform: "windows", code: "Enter", mods: { alt: true }, actual: "dispara", ref: "app/useShortcuts.ts:212" },
  { id: "editor.contextMenu", platform: "windows", code: "ContextMenu", key: "ContextMenu", mods: { ctrl: true }, actual: "dispara", ref: "app/useShortcuts.ts:114 `e.key === \"ContextMenu\"` con cualquier modificador" },
  { id: "editor.forward", platform: "mac", code: "BracketRight", mods: { meta: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:131 (⇧ no se mira en ⌘[ ⌘])" },
  { id: "editor.toggleVisibility", platform: "windows", code: "KeyH", mods: { ctrl: true, alt: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:136 (⌥ no se mira)" },
  { id: "editor.toggleLock", platform: "mac", code: "KeyL", mods: { meta: true, alt: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:139 (⌥ no se mira)" },
  { id: "editor.detach", platform: "windows", code: "KeyB", mods: { ctrl: true, alt: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:142 (⇧ no se mira)" },
  { id: "editor.undo", platform: "windows", code: "KeyZ", mods: { ctrl: true, alt: true }, actual: "dispara", ref: "app/useShortcuts.ts:155 (⌥ no se mira; en Mac ⌥Z escribe «Ω» y no llega)" },
  { id: "editor.redo", platform: "windows", code: "KeyY", mods: { ctrl: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:159 (⇧ no se mira)" },
  { id: "editor.autoLayout", platform: "windows", code: "KeyA", mods: { alt: true, shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:176 (⌥ no se mira)" },
  { id: "editor.prevPage", platform: "mac", code: "PageUp", mods: { shift: true }, actual: "dispara", ref: "app/useShortcuts.ts:186 (⇧ no se mira)" },
  { id: "home.newDocument", platform: "mac", code: "KeyN", mods: { meta: true, shift: true }, actual: "dispara", ref: "features/home/Home.tsx:303 (⇧ no se mira; también ⌃⌘)" },
  { id: "pathEdit.exit", platform: "mac", code: "Enter", mods: { shift: true }, actual: "dispara", ref: "features/canvas/PathEditLayer.tsx:474 (⇧ y ⌥ valen)" },
  { id: "pathEdit.undoPending", platform: "windows", code: "KeyZ", mods: { ctrl: true, alt: true }, actual: "dispara", ref: "features/canvas/PathEditLayer.tsx:518 (⌥ no se mira)" },
  { id: "pen.finish", platform: "mac", code: "Enter", mods: { shift: true }, actual: "dispara", ref: "features/canvas/PenLayer.tsx:131 (⇧ no se mira)" },
  // ── Lo contrario: hoy NO dispara y con el registro (TanStack) sí. Cambio de comportamiento al migrar (fase 2) ──
  { id: "editor.makeComponent", platform: "mac", code: "KeyK", mods: { meta: true, alt: true }, actual: "no dispara", ref: "app/useShortcuts.ts:165 `key === \"k\"`: ⌥K escribe «˚»; TanStack usa el keyCode y acierta" },
  { id: "editor.zoom100", platform: "windows", code: "Digit0", key: "à", mods: { ctrl: true }, actual: "no dispara", ref: "features/canvas/canvasShortcuts.ts:22 `e.key === \"0\"`: en AZERTY Ctrl+à; TanStack usa la posición de la fila de números" },
];

test("ramas en línea: el registro hace lo contrario que el código actual en cada fila de la tabla (y nada más se comprueba aquí)", () => {
  for (const row of INLINE_EXCEPTIONS) {
    const e = row.key ? usEvent(row.code, row.mods, row.platform, { key: row.key }) : usEvent(row.code, row.mods, row.platform, row.code === "KeyK" ? { keyCode: 75 } : {});
    const fires = hotkeyDeclaration(row.id, row.platform).chords.some((c) => matchesKeyboardEvent(e, c, row.platform));
    assert.equal(fires, row.actual === "no dispara", `${row.id} ${modsLabel(row.mods)}+${row.code} @${row.platform} (${row.ref})`);
  }
});

test("las fuentes (ayuda, paleta, menú contextual, menú nativo) coinciden con el registro salvo las excepciones", () => {
  const found = surfaceDisagreements();
  if (process.env.JAV_DUMP_PARITY) console.log(JSON.stringify(found, null, 1));
  assert.deepEqual(found, [...SURFACE_EXCEPTIONS].sort());
});

test("los clasificadores puros actuales coinciden con el registro (TanStack 1.1.0) salvo las excepciones", () => {
  const found = classifierDisagreements();
  if (process.env.JAV_DUMP_PARITY) console.log(JSON.stringify(found, null, 1));
  assert.deepEqual(found, [...CLASSIFIER_EXCEPTIONS].sort());
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════
// EXCEPCIONES (para que el dueño decida; ninguna se ha arreglado en esta fase)
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════

const SURFACE_EXCEPTIONS: readonly string[] = [
  // Copiar, cortar y pegar llegan como eventos `copy`/`cut`/`paste` del navegador (y roles nativos en Electron),
  // no como teclas: no se declaran como atajos ni se sustituirán por callbacks ⌘C/⌘X/⌘V sintéticos.
  "ayuda | no es comando del registro | Edición›Copiar, cortar, pegar Meta+C @mac",
  "ayuda | no es comando del registro | Edición›Copiar, cortar, pegar Meta+C @windows",
  "ayuda | no es comando del registro | Edición›Copiar, cortar, pegar Meta+V @mac",
  "ayuda | no es comando del registro | Edición›Copiar, cortar, pegar Meta+V @windows",
  "ayuda | no es comando del registro | Edición›Copiar, cortar, pegar Meta+X @mac",
  "ayuda | no es comando del registro | Edición›Copiar, cortar, pegar Meta+X @windows",
  "menú contextual | no es comando del registro | copy Meta+C @mac",
  "menú contextual | no es comando del registro | copy Meta+C @windows",
  "menú contextual | no es comando del registro | cut Meta+X @mac",
  "menú contextual | no es comando del registro | cut Meta+X @windows",
  "menú contextual | no es comando del registro | paste Meta+V @mac",
  "menú contextual | no es comando del registro | paste Meta+V @windows",
  "paleta | no es comando del registro | menu:copy Meta+C @mac",
  "paleta | no es comando del registro | menu:copy Meta+C @windows",
  "paleta | no es comando del registro | menu:cut Meta+X @mac",
  "paleta | no es comando del registro | menu:cut Meta+X @windows",
  "paleta | no es comando del registro | menu:paste Meta+V @mac",
  "paleta | no es comando del registro | menu:paste Meta+V @windows",
  // Mayús+↵ en el compositor es el salto de línea nativo del textarea, no un comando.
  "ayuda | enseña algo que el registro no tiene | Agente›Enviar · nueva línea Shift+Enter @mac",
  "ayuda | enseña algo que el registro no tiene | Agente›Enviar · nueva línea Shift+Enter @windows",
  // Espacio es una tecla MANTENIDA (mano temporal, `useCanvasKeys`), no un comando: su ciclo de vida sigue local.
  "ayuda | enseña algo que el registro no tiene | Herramientas›Mover lienzo Space @mac",
  "ayuda | enseña algo que el registro no tiene | Herramientas›Mover lienzo Space @windows",
  // En PC la ayuda escribe «Meta+Enter» y `formatShortcut` lo pinta «Ctrl+↵» (bien), pero el lector de pantalla oye
  // Meta, y Meta+↵ en Windows NO interrumpe (`composerKeyAction` exige el modificador del sistema). Decidir: ARIA
  // desde el registro (`ariaKeyshortcuts`) en la fase 5.
  "ayuda | aria-keyshortcuts dice Meta, se ve y funciona Ctrl | Agente›Interrumpir y enviar ya Meta+Enter @windows",
  // La paleta enseña ⌥↑/⌥↓ para mover páginas, pero solo funcionan con el foco en la fila de la página (`PageRow`).
  "paleta | enseña sin decir que solo vale en la fila enfocada | app:pageMoveDown Alt+ArrowDown → pageRow.moveDown",
  "paleta | enseña sin decir que solo vale en la fila enfocada | app:pageMoveUp Alt+ArrowUp → pageRow.moveUp",
  // La tecla Menú abre el menú contextual (lienzo y fila de Capas); la ayuda solo enseña ⇧F10.
  "registro | alternativa sin enseñar | editor.contextMenu ContextMenu @mac",
  "registro | alternativa sin enseñar | editor.contextMenu ContextMenu @windows",
  "registro | alternativa sin enseñar | layerRow.contextMenu ContextMenu @mac",
  "registro | alternativa sin enseñar | layerRow.contextMenu ContextMenu @windows",
  // Supr borra igual que Retroceso; la ayuda, la paleta y el menú solo enseñan ⌫.
  "registro | alternativa sin enseñar | editor.delete Delete @mac",
  "registro | alternativa sin enseñar | editor.delete Delete @windows",
  // ⌘Y / Ctrl+Y rehace; ninguna fuente lo enseña (la paleta y la ayuda dicen ⇧⌘Z).
  "registro | alternativa sin enseñar | editor.redo Control+KeyY @windows",
  "registro | alternativa sin enseñar | editor.redo Meta+KeyY @mac",
  // ⌘= acerca (sin Mayús); la ayuda y la paleta solo enseñan ⌘+.
  "registro | alternativa sin enseñar | editor.zoomIn Control+= @windows",
  "registro | alternativa sin enseñar | editor.zoomIn Meta+= @mac",
  // En la presentación = acerca y _ aleja; la ayuda solo enseña + y -.
  "registro | alternativa sin enseñar | presentation.zoomIn = @mac",
  "registro | alternativa sin enseñar | presentation.zoomIn = @windows",
  "registro | alternativa sin enseñar | presentation.zoomOut _ @mac",
  "registro | alternativa sin enseñar | presentation.zoomOut _ @windows",
  // Dos caminos para Deshacer/Rehacer: el menú nativo usa el modificador del sistema (CmdOrCtrl) y el editor acepta
  // «⌘ o Ctrl» y además ⌘Y/Ctrl+Y. Con el menú nativo, la combinación del menú la consume el acelerador antes que
  // el editor; las demás llegan al editor. Riesgo de doble despacho a vigilar en la fase 6 (no es prueba de que ocurra).
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Control+KeyY @linux",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Control+KeyY @mac",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Control+KeyY @windows",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Control+Shift+KeyZ @mac",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Meta+KeyY @linux",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Meta+KeyY @mac",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Meta+KeyY @windows",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Shift+Meta+KeyZ @linux",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.redo Shift+Meta+KeyZ @windows",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.undo Control+KeyZ @mac",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.undo Meta+KeyZ @linux",
  "menú nativo ↔ editor | el editor acepta y el menú no | editor.undo Meta+KeyZ @windows",
];

const CLASSIFIER_EXCEPTIONS: readonly string[] = [
  // Interactuar deja pasar ⌘C/Ctrl+C (copiar es un evento `copy`, no un comando del registro).
  "allowedInInteract | actual=permitido registro=— | KeyC @mac+windows | Meta Control Control+Meta",
  // El filtro de Interactuar (y el Escape del editor) aceptan Escape con CUALQUIER modificador; el registro declara Escape solo.
  "allowedInInteract | actual=permitido registro=— | Escape @mac+windows | Meta Control Control+Meta Alt Alt+Meta Control+Alt Control+Alt+Meta Shift Shift+Meta Control+Shift Control+Shift+Meta Alt+Shift Alt+Shift+Meta Control+Alt+Shift Control+Alt+Shift+Meta",
  // Alias accidentales del filtro de Interactuar: ⌃⌘ a la vez, ⌘⇧Y, ⌘⇧= con ⌃… (`mod = metaKey || ctrlKey` sin exigir uno).
  "allowedInInteract | actual=permitido registro=— | Backslash @mac+windows | Control+Meta",
  "allowedInInteract | actual=permitido registro=— | Digit0 @mac+windows | Control+Meta",
  "allowedInInteract | actual=permitido registro=— | Equal @mac+windows | Control+Meta Control+Shift+Meta",
  "allowedInInteract | actual=permitido registro=— | KeyY @mac+windows | Control+Meta Shift+Meta Control+Shift Control+Shift+Meta",
  "allowedInInteract | actual=permitido registro=— | KeyZ @mac+windows | Control+Meta Control+Shift+Meta",
  "allowedInInteract | actual=permitido registro=— | Minus @mac+windows | Control+Meta",
  // La barra de Capturar web mira solo `e.key`: Enter y Escape con cualquier modificador capturan / cierran.
  "barKeyAction | actual=capture.close registro=— | Escape @mac+windows | Meta Control Control+Meta Alt Alt+Meta Control+Alt Control+Alt+Meta Shift Shift+Meta Control+Shift Control+Shift+Meta Alt+Shift Alt+Shift+Meta Control+Alt+Shift Control+Alt+Shift+Meta",
  "barKeyAction | actual=capture.take registro=— | Enter @mac+windows | Meta Control Control+Meta Alt Alt+Meta Control+Alt Control+Alt+Meta Shift Shift+Meta Control+Shift Control+Shift+Meta Alt+Shift Alt+Shift+Meta Control+Alt+Shift Control+Alt+Shift+Meta",
  // «⌘ o Ctrl» se implementa como `metaKey || ctrlKey`: con los DOS pulsados también dispara. El registro solo
  // acepta cada uno por separado (alternativas exactas).
  "isPaletteShortcut | actual=editor.palette registro=— | KeyK @mac+windows | Control+Meta",
  "isPixelSnapShortcut | actual=editor.togglePixelSnap registro=— | Quote @mac+windows | Control+Meta",
  "zoomShortcut | actual=editor.zoom100 registro=— | Digit0 @mac+windows | Control+Meta",
  "zoomShortcut | actual=editor.zoomIn registro=— | Equal @mac+windows | Control+Meta Control+Shift+Meta",
  "zoomShortcut | actual=editor.zoomOut registro=— | Minus @mac+windows | Control+Meta",
  // INTENCIONAL según `presentKeys.ts` («salvo Esc»): Escape termina con cualquier modificador. El registro lo
  // declara sin modificadores; la fase 4 decide si añade alternativas o un comodín.
  "presenterCommand | actual=presentation.escape registro=— | Escape @mac+windows | Meta Control Control+Meta Alt Alt+Meta Control+Alt Control+Alt+Meta Shift Shift+Meta Control+Shift Control+Shift+Meta Alt+Shift Alt+Shift+Meta Control+Alt+Shift Control+Alt+Shift+Meta",
  // La presentación acepta Mayús con letras, flechas, Inicio/Fin, RePág/AvPág e Intro (el comentario lo justifica
  // por ?/+ y Bloq Mayús, que no es Mayús). El registro declara la tecla sin Mayús.
  "presenterCommand | actual=presentation.clearInk registro=— | KeyE @mac+windows | Shift",
  "presenterCommand | actual=presentation.draw registro=— | KeyD @mac+windows | Shift",
  "presenterCommand | actual=presentation.first registro=— | Home @mac+windows | Shift",
  "presenterCommand | actual=presentation.fit registro=— | KeyZ @mac+windows | Shift",
  "presenterCommand | actual=presentation.fullscreen registro=— | KeyF @mac+windows | Shift",
  "presenterCommand | actual=presentation.goto registro=— | Enter @mac+windows | Shift",
  "presenterCommand | actual=presentation.laser registro=— | KeyL @mac+windows | Shift",
  "presenterCommand | actual=presentation.last registro=— | End @mac+windows | Shift",
  "presenterCommand | actual=presentation.next registro=— | ArrowDown @mac+windows | Shift",
  "presenterCommand | actual=presentation.next registro=— | ArrowRight @mac+windows | Shift",
  "presenterCommand | actual=presentation.next registro=— | PageDown @mac+windows | Shift",
  "presenterCommand | actual=presentation.prev registro=— | ArrowLeft @mac+windows | Shift",
  "presenterCommand | actual=presentation.prev registro=— | ArrowUp @mac+windows | Shift",
  "presenterCommand | actual=presentation.prev registro=— | PageUp @mac+windows | Shift",
  "presenterCommand | actual=presentation.spotlight registro=— | KeyS @mac+windows | Shift",
  "presenterCommand | actual=presentation.toggleMode registro=— | KeyT @mac+windows | Shift",
  "presenterCommand | actual=presentation.toggleTimer registro=— | KeyP @mac+windows | Shift",
  "presenterCommand | actual=presentation.toggleView registro=— | KeyV @mac+windows | Shift",
];
