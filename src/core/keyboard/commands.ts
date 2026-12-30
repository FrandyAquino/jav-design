import type { Binding, Chord, CommandSpec, LogicalKeyName, PhysicalCodeName } from "./types.ts";

/**
 * Registro de atajos de la app: UNA declaración por comando. Desde la fase 2 los ámbitos `editor`, `interact`,
 * `ide` y `home` se escuchan desde aquí (`app/EditorHotkeys.tsx`, `features/home/Home.tsx`, vía `state/appHotkeys.ts`);
 * desde la fase 3 también los modos del lienzo (`pathEdit`, `pen`, `crop`, `gesture`, `toast`: `state/modeHotkeys.ts`), las filas
 * de Capas/Páginas (`layerRow`, `pageRow`) y la tecla mantenida `canvas`. El resto sigue describiendo lo que hacen sus oyentes de
 * siempre: la presentación (`lib/presentKeys.ts`), el prototipo, Capturar web, el compositor del chat, el código en el canvas
 * y `desktop/menu.ts`.
 *
 * Reglas:
 * - Se declara la combinación PRETENDIDA con modificadores exactos. Los alias accidentales de los oyentes que aún no
 *   se han migrado (Mayús o ⌥ de más) NO se copian: la tabla comentada de `tests/core/keyboard/parity.test.ts` los
 *   enumera. En los ámbitos migrados ya no existen: TanStack exige los modificadores exactos.
 * - `repeat: "once"` en todo lo que crea una transacción o abre algo: solo repiten las flechas, el zoom, el historial,
 *   las páginas, el Escape del editor y las herramientas. El Escape de los modos es de una vez: mantenerlo no baja la
 *   escalera entera.
 * - `primary` = «⌘ o Ctrl en cualquier sistema», la compatibilidad de hoy (`metaKey || ctrlKey`).
 * - Las teclas de widgets (listas, menús, árboles, campos, `role=radiogroup`…) no van aquí: siguen siendo locales.
 * - `undocumented: true` marca lo que funciona pero no aparece en la ayuda, la paleta ni el menú contextual.
 */

type Mods = Omit<Chord, "key" | "code">;
const key = (k: LogicalKeyName, mods: Mods = {}): Binding => ({ kind: "chord", chord: { key: k, ...mods } });
const code = (c: PhysicalCodeName, mods: Mods = {}): Binding => ({ kind: "chord", chord: { code: c, ...mods } });
const P = { primary: true } as const;
const PA = { primary: true, alt: true } as const;
const PS = { primary: true, shift: true } as const;
const S = { shift: true } as const;
const AS = { alt: true, shift: true } as const;
const all = (...bindings: Binding[]) => ({ default: bindings });
const ARROWS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] as const;
const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
const arrows = (mods: Mods = {}) => ARROWS.map((a) => key(a, mods));

/** Lo común: lógica, sin repetición limitada, bloqueada al escribir, escuchada por el editor. */
const base = { matching: "logical", when: "always", repeat: "allow", typing: "block", nativeOwner: "renderer" } as const;

export const KEYBOARD_COMMANDS = [
  // ── IDE ────────────────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "ide.save", label: "Guardar en el IDE", group: "Documento", scope: "ide", keys: all(key("S", P)), typing: "allow", undocumented: true, repeat: "once",
    note: "Antes que cualquier otro filtro: vale también con el foco en un campo. Fuera del IDE la tecla sigue su camino." },

  // ── Editor: herramientas ───────────────────────────────────────────────────────────────────────────────
  { ...base, id: "tool.select", label: "Seleccionar", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("V")), when: "boardTool" },
  { ...base, id: "tool.frame", label: "Frame", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("F")), when: "boardTool" },
  { ...base, id: "tool.rect", label: "Rectángulo", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("R")), when: "boardTool" },
  { ...base, id: "tool.ellipse", label: "Elipse", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("O")), when: "boardTool" },
  { ...base, id: "tool.text", label: "Texto", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("T")), when: "boardTool" },
  { ...base, id: "tool.pen", label: "Pluma", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("P")), when: "boardTool" },
  { ...base, id: "tool.scale", label: "Escala", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("K")), when: "boardTool" },
  { ...base, id: "tool.interact", label: "Interactuar", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("I")), when: "boardTool" },
  { ...base, id: "tool.hand", label: "Mano", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("H")), when: "boardTool" },
  { ...base, id: "tool.zoom", label: "Zoom", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(key("Z")), when: "boardTool" },
  { ...base, id: "tool.note", label: "Nota adhesiva", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(code("KeyN")), matching: "physical", when: "noteToolAllowed", repeat: "once",
    note: "Por código; solo si el evento no trae `code` se mira la letra N (`isNoteShortcut`)." },
  { ...base, id: "tool.line", label: "Línea", group: "Herramientas", scope: "editor", alsoIn: ["interact"], keys: all(code("KeyL")), matching: "physical", when: "boardTool" },
  { ...base, id: "tool.arrow", label: "Flecha", group: "Herramientas", scope: "editor", keys: all(code("KeyL", S)), matching: "physical", when: "boardTool",
    note: "En Interactuar no vale: `allowedInInteract` solo deja ⇧0/⇧1/⇧2 con Mayús." },

  // ── Lienzo: teclas mantenidas ──────────────────────────────────────────────────────────────────────────
  { ...base, id: "canvas.panHold", label: "Mover lienzo (mantener Espacio)", group: "Herramientas", scope: "canvas", keys: all(code("Space")), matching: "physical", when: "canvasHold",
    note: "Tecla MANTENIDA, no un comando por pulsación: la acepta el keydown (fuera de campos y controles) y la suelta el keyup de la misma tecla, perder el foco, ocultar la pestaña, cambiar de documento o desmontar, sea cual sea la elegibilidad en ese momento (`state/modeHotkeys.ts · useKeyHold`). También en Editar trazado." },

  // ── Editor: selección ──────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "editor.selectAll", label: "Seleccionar todo", group: "Selección", scope: "editor", keys: all(key("A", P)), when: "documentOpen", repeat: "once" },
  { ...base, id: "editor.selectSimilar", label: "Seleccionar similares", group: "Selección", scope: "editor", keys: all(code("KeyA", PA)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.escape", label: "Volver a Seleccionar · seleccionar contenedor", group: "Selección", scope: "editor", alsoIn: ["interact"], keys: all(key("Escape")),
    note: "Una sola acción con dos efectos: con otra herramienta vuelve a Seleccionar; con Seleccionar sube al contenedor." },
  { ...base, id: "editor.enter", label: "Entrar en el grupo · editar texto, puntos o recorte", group: "Selección", scope: "editor", keys: all(key("Enter")), when: "singleSelection",
    note: "Según la capa: texto o nota → editar; vector → puntos; imagen → recorte; contenedor → primer hijo. Las dos últimas no se repiten." },
  { ...base, id: "editor.selectContainer", label: "Seleccionar contenedor", group: "Selección", scope: "editor", keys: all(key("Enter", S)), when: "singleSelection", repeat: "once",
    note: "En una raíz no hace nada: soltarla es Escape." },
  { ...base, id: "editor.nextSibling", label: "Capa hermana siguiente", group: "Selección", scope: "editor", keys: all(key("Tab")), when: "documentOpen", undocumented: true,
    note: "Solo con el foco dentro del lienzo; en el resto, Tab mueve el foco como siempre." },
  { ...base, id: "editor.prevSibling", label: "Capa hermana anterior", group: "Selección", scope: "editor", keys: all(key("Tab", S)), when: "documentOpen", undocumented: true,
    note: "Solo con el foco dentro del lienzo; en el resto, Tab mueve el foco como siempre." },
  { ...base, id: "editor.searchLayers", label: "Buscar capas", group: "Selección", scope: "editor", keys: all(key("F", P)), when: "documentOpen", repeat: "once" },
  { ...base, id: "editor.contextMenu", label: "Menú de acciones", group: "Selección", scope: "editor", keys: all(key("F10", S), key("ContextMenu")), repeat: "once",
    note: "La tecla Menú (ContextMenu) funciona pero la ayuda solo enseña ⇧F10." },

  // ── Editor: edición ────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "editor.undo", label: "Deshacer", group: "Edición", scope: "editor", alsoIn: ["interact"], keys: all(key("Z", P)), when: "documentOpen" },
  { ...base, id: "editor.redo", label: "Rehacer", group: "Edición", scope: "editor", alsoIn: ["interact"], keys: all(key("Z", PS), key("Y", P)), when: "documentOpen",
    note: "⌘Y / Ctrl+Y es una alternativa que funciona pero ni la ayuda ni la paleta la enseñan." },
  { ...base, id: "editor.duplicate", label: "Duplicar", group: "Edición", scope: "editor", keys: all(key("D", P)), when: "selection", repeat: "once" },
  { ...base, id: "editor.delete", label: "Borrar", group: "Edición", scope: "editor", keys: all(key("Backspace"), key("Delete")), when: "editableSelection", repeat: "once",
    note: "Supr es alternativa de Retroceso (la ayuda solo enseña ⌫). La repetición nunca cuenta como la segunda pulsación de un borrado grande." },
  { ...base, id: "editor.rename", label: "Renombrar capa", group: "Edición", scope: "editor", keys: all(key("F2")), when: "singleSelection", repeat: "once" },
  { ...base, id: "editor.copyHtml", label: "Copiar como HTML", group: "Edición", scope: "editor", keys: all(code("KeyC", PA)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.flatten", label: "Convertir en trazado", group: "Edición", scope: "editor", keys: all(code("KeyE", P)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.mask", label: "Usar como máscara · quitar máscara", group: "Edición", scope: "editor", matching: "physical", when: "selection", repeat: "once",
    keys: { default: [code("KeyM", { control: true, alt: true })], mac: [code("KeyM", { control: true, meta: true })] },
    note: "Sin `primary`: ⌃⌘M en Mac y Ctrl+Alt+M fuera (allí Ctrl+Meta sería la tecla Windows)." },
  { ...base, id: "editor.union", label: "Unir selección", group: "Edición", scope: "editor", keys: all(code("KeyU", AS)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.subtract", label: "Restar selección", group: "Edición", scope: "editor", keys: all(code("KeyS", AS)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.intersect", label: "Intersecar selección", group: "Edición", scope: "editor", keys: all(code("KeyI", AS)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.exclude", label: "Excluir selección", group: "Edición", scope: "editor", keys: all(code("KeyX", AS)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.pasteReplace", label: "Pegar para reemplazar la selección", group: "Edición", scope: "editor", keys: all(code("KeyR", PS)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.pasteStyle", label: "Pegar estilo", group: "Edición", scope: "editor", keys: { default: [code("KeyV", PA)], mac: [code("KeyV", { meta: true, alt: true })] }, matching: "physical", when: "selection", repeat: "once",
    note: "En Mac solo con ⌘: ⌃⌥V es repartir en vertical." },
  { ...base, id: "editor.eyedropper", label: "Cuentagotas", group: "Edición", scope: "editor", keys: all(code("KeyC")), matching: "physical", when: "always", repeat: "once" },
  { ...base, id: "editor.opacity", label: "Opacidad de la selección", group: "Edición", scope: "editor", keys: all(...DIGITS.map((d) => key(d))), when: "selection", repeat: "once",
    note: "5 = 50 %, 4 y 5 seguidos = 45 %, 0 = 100 %." },
  { ...base, id: "editor.bold", label: "Negrita", group: "Texto", scope: "editor", keys: all(key("B", P)), when: "selection", repeat: "once" },
  { ...base, id: "editor.italic", label: "Cursiva", group: "Texto", scope: "editor", keys: all(key("I", P)), when: "selection", repeat: "once" },
  { ...base, id: "editor.underline", label: "Subrayado", group: "Texto", scope: "editor", keys: all(key("U", P)), when: "selection", repeat: "once",
    note: "Siempre se queda la tecla: en el navegador ⌘U abriría el código de la página." },
  { ...base, id: "editor.textLarger", label: "Agrandar el texto", group: "Texto", scope: "editor", keys: all(code("Period", PS)), matching: "physical", when: "selection" },
  { ...base, id: "editor.textSmaller", label: "Reducir el texto", group: "Texto", scope: "editor", keys: all(code("Comma", PS)), matching: "physical", when: "selection" },
  { ...base, id: "editor.textLeft", label: "Alinear texto a la izquierda", group: "Texto", scope: "editor", keys: all(code("KeyL", PA)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.textCenter", label: "Centrar texto", group: "Texto", scope: "editor", keys: all(code("KeyT", PA)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.textRight", label: "Alinear texto a la derecha", group: "Texto", scope: "editor", keys: all(code("KeyR", PA)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.textJustify", label: "Justificar texto", group: "Texto", scope: "editor", keys: all(code("KeyJ", PA)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.nudge", label: "Mover selección", group: "Edición", scope: "editor", keys: all(...arrows()), when: "documentOpen" },
  { ...base, id: "editor.nudgeLarge", label: "Mover selección · paso mayor", group: "Edición", scope: "editor", keys: all(...arrows(S)), when: "documentOpen" },

  // ── Editor: organizar y componentes ────────────────────────────────────────────────────────────────────
  { ...base, id: "editor.group", label: "Agrupar", group: "Organizar", scope: "editor", keys: all(key("G", P)), when: "selection", repeat: "once" },
  { ...base, id: "editor.ungroup", label: "Desagrupar", group: "Organizar", scope: "editor", keys: all(key("G", PS)), when: "selection", repeat: "once" },
  { ...base, id: "editor.wrapFrame", label: "Envolver en frame", group: "Organizar", scope: "editor", keys: all(code("KeyG", PA)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.autoLayout", label: "Auto layout", group: "Organizar", scope: "editor", keys: all(key("A", S)), when: "selection", repeat: "once" },
  { ...base, id: "editor.flipH", label: "Voltear en horizontal", group: "Organizar", scope: "editor", keys: all(code("KeyH", S)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.flipV", label: "Voltear en vertical", group: "Organizar", scope: "editor", keys: all(code("KeyV", S)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.forward", label: "Subir una capa", group: "Organizar", scope: "editor", keys: all(code("BracketRight", P)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.backward", label: "Bajar una capa", group: "Organizar", scope: "editor", keys: all(code("BracketLeft", P)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.front", label: "Traer al frente", group: "Organizar", scope: "editor", matching: "physical", when: "selection", repeat: "once",
    keys: { default: [code("BracketRight", PA)], windows: [code("BracketRight", PS)] },
    note: "En Windows Ctrl+Mayús+]: Ctrl+Alt es AltGr y en teclados como el español AltGr+] escribe «]». Mac y Linux conservan ⌥⌘]." },
  { ...base, id: "editor.back", label: "Enviar al fondo", group: "Organizar", scope: "editor", matching: "physical", when: "selection", repeat: "once",
    keys: { default: [code("BracketLeft", PA)], windows: [code("BracketLeft", PS)] },
    note: "En Windows Ctrl+Mayús+[ (AltGr+[ escribe «[» en el teclado español). Mac y Linux conservan ⌥⌘[." },
  { ...base, id: "editor.alignLeft", label: "Alinear a la izquierda", group: "Organizar", scope: "editor", keys: all(code("KeyA", { alt: true })), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.alignHCenter", label: "Alinear al centro en horizontal", group: "Organizar", scope: "editor", keys: all(code("KeyH", { alt: true })), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.alignRight", label: "Alinear a la derecha", group: "Organizar", scope: "editor", keys: all(code("KeyD", { alt: true })), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.alignTop", label: "Alinear arriba", group: "Organizar", scope: "editor", keys: all(code("KeyW", { alt: true })), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.alignVCenter", label: "Alinear en medio", group: "Organizar", scope: "editor", keys: all(code("KeyV", { alt: true })), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.alignBottom", label: "Alinear abajo", group: "Organizar", scope: "editor", keys: all(code("KeyS", { alt: true })), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.distributeH", label: "Distribuir en horizontal", group: "Organizar", scope: "editor", keys: { default: [], mac: [code("KeyH", { control: true, alt: true })] }, matching: "physical", when: "selection", repeat: "once",
    note: "Solo en Mac: en otros sistemas Ctrl+Alt es el ⌥⌘ de otros atajos." },
  { ...base, id: "editor.distributeV", label: "Distribuir en vertical", group: "Organizar", scope: "editor", keys: { default: [], mac: [code("KeyV", { control: true, alt: true })] }, matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.toggleVisibility", label: "Ocultar · mostrar", group: "Organizar", scope: "editor", keys: all(code("KeyH", PS)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.toggleLock", label: "Bloquear · desbloquear", group: "Organizar", scope: "editor", keys: all(code("KeyL", PS)), matching: "physical", when: "selection", repeat: "once" },
  { ...base, id: "editor.makeComponent", label: "Crear componente", group: "Componentes", scope: "editor", keys: all(key("K", PA)), when: "selection", repeat: "once",
    note: "Lógica (`e.key`), a diferencia del resto de combinaciones con ⌥: en Mac ⌥K escribe «˚» y hoy no dispara." },
  { ...base, id: "editor.detach", label: "Desvincular instancia", group: "Componentes", scope: "editor", keys: all(code("KeyB", PA)), matching: "physical", when: "selection", repeat: "once" },

  // ── Editor: vista, páginas, ayuda ──────────────────────────────────────────────────────────────────────
  { ...base, id: "editor.palette", label: "Buscar acciones (paleta de comandos)", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(key("K", P)), when: "paletteAllowed", repeat: "once" },
  { ...base, id: "editor.present", label: "Presentar", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(key("Enter", P)), when: "slidesAvailable", repeat: "once" },
  { ...base, id: "editor.presentPresenter", label: "Presentar con vista del presentador", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(key("Enter", PA)), when: "slidesAvailable", repeat: "once" },
  { ...base, id: "editor.zoomIn", label: "Acercar", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(key("=", P), key("+", P)), when: "documentOpen" },
  { ...base, id: "editor.zoomOut", label: "Alejar", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(key("-", P)), when: "documentOpen" },
  { ...base, id: "editor.zoom100", label: "Zoom al 100 %", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(key("0", P), code("Digit0", S)), matching: "mixed", when: "documentOpen",
    note: "⌘0/Ctrl+0 por letra y ⇧0 por código (con Mayús la tecla cambia según la distribución)." },
  { ...base, id: "editor.fit", label: "Ajustar a pantalla", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(code("Digit1", S)), matching: "physical", when: "documentOpen" },
  { ...base, id: "editor.zoomSelection", label: "Zoom a la selección", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(code("Digit2", S)), matching: "physical", when: "selection" },
  { ...base, id: "editor.togglePanels", label: "Mostrar u ocultar paneles", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(code("Backslash", P)), matching: "physical", repeat: "once" },
  { ...base, id: "editor.toggleRulers", label: "Reglas y guías", group: "Vista", scope: "editor", keys: all(code("KeyR", S)), matching: "physical", repeat: "once" },
  { ...base, id: "editor.togglePixelSnap", label: "Ajuste a píxeles", group: "Vista", scope: "editor", keys: all(key("'", P), code("Quote", P)), matching: "mixed", repeat: "once",
    note: "Por letra y por código: en distribuciones como la española la tecla de ' está en otro sitio." },
  { ...base, id: "editor.toggleLive", label: "Interactuar con el frame en su sitio", group: "Vista", scope: "editor", keys: all(code("KeyI", S)), matching: "physical", when: "documentOpen", repeat: "once",
    note: "El frame raíz elegido se vuelve vivo; sin uno, la herramienta Interactuar." },
  { ...base, id: "editor.toggleChatWide", label: "Ampliar o reducir el chat", group: "Vista", scope: "editor", alsoIn: ["interact"], keys: all(code("Backslash", PS)), matching: "physical", when: "always", repeat: "once" },
  { ...base, id: "editor.previousDocument", label: "Volver al documento anterior", group: "Documento", scope: "editor", alsoIn: ["interact"], typing: "allow", keys: all(key("Tab", { control: true })), repeat: "once",
    note: "El navegador se queda la tecla; la app de escritorio no. Vale también escribiendo." },
  { ...base, id: "editor.reopenDocument", label: "Reabrir la última pestaña cerrada", group: "Documento", scope: "editor", alsoIn: ["interact"], keys: all(code("KeyT", PS)), matching: "physical", when: "always", repeat: "once",
    note: "El navegador se queda la tecla; la app de escritorio no." },
  { ...base, id: "editor.prevPage", label: "Página anterior", group: "Páginas", scope: "editor", alsoIn: ["interact"], keys: all(key("PageUp")), when: "documentOpen" },
  { ...base, id: "editor.nextPage", label: "Página siguiente", group: "Páginas", scope: "editor", alsoIn: ["interact"], keys: all(key("PageDown")), when: "documentOpen" },
  { ...base, id: "editor.shortcuts", label: "Atajos de teclado", group: "Ayuda", scope: "editor", alsoIn: ["interact"], keys: all(key("?")), repeat: "once" },

  // ── Interactuar ────────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "interact.scroll", label: "Desplazar el frame activo", group: "Vista", scope: "interact", keys: all(...arrows()), undocumented: true,
    note: "40 px; nunca mueve capas (spec 017 · D4)." },
  { ...base, id: "interact.scrollLarge", label: "Desplazar el frame activo · paso mayor", group: "Vista", scope: "interact", keys: all(...arrows(S)), undocumented: true, note: "400 px." },

  // ── Inicio ─────────────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "home.search", label: "Buscar en Recientes", group: "Documento", scope: "home", typing: "allow", keys: all(key("K", P)), repeat: "once", undocumented: true },
  { ...base, id: "home.newDocument", label: "Nuevo documento", group: "Documento", scope: "home", typing: "allow", keys: all(key("N", P)), repeat: "once", undocumented: true },
  { ...base, id: "home.import", label: "Importar documento", group: "Documento", scope: "home", typing: "allow", keys: all(key("O", P)), repeat: "once", undocumented: true },
  { ...base, id: "home.importSystems", label: "Importar en Sistemas de diseño", group: "Documento", scope: "home", typing: "allow", keys: all(key("I", P)), repeat: "once", undocumented: true,
    note: "Solo en la vista Sistemas; en las demás la tecla no hace nada." },
  { ...base, id: "home.escape", label: "Cancelar la preparación · limpiar la búsqueda", group: "Documento", scope: "home", typing: "allow", keys: all(key("Escape")), undocumented: true,
    note: "Escalonado: preparación → búsqueda. El cierre de Inicio de `App.tsx` es otra capa." },

  // ── Editar trazado ─────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "pathEdit.escape", label: "Salir (por pasos)", group: "Editar trazado", scope: "pathEdit", keys: all(key("Escape")), repeat: "once",
    note: "Escalonado: arrastre → submodo Pluma → puntos elegidos → salir. Un paso por pulsación: mantener Esc no baja la escalera entera." },
  { ...base, id: "pathEdit.exit", label: "Salir", group: "Editar trazado", scope: "pathEdit", keys: all(key("Enter")), repeat: "once" },
  { ...base, id: "pathEdit.moveMode", label: "Mover puntos", group: "Editar trazado", scope: "pathEdit", keys: all(code("KeyV")), matching: "physical" },
  { ...base, id: "pathEdit.penMode", label: "Pluma", group: "Editar trazado", scope: "pathEdit", keys: all(code("KeyP")), matching: "physical" },
  { ...base, id: "pathEdit.deletePoints", label: "Borrar puntos", group: "Editar trazado", scope: "pathEdit", keys: all(key("Delete"), key("Backspace")), when: "pathPointsSelected", repeat: "once", undocumented: true,
    note: "Con un punto pendiente, lo quita en vez de borrar." },
  { ...base, id: "pathEdit.nudge", label: "Mover puntos con flechas", group: "Editar trazado", scope: "pathEdit", keys: all(...arrows()), when: "pathPointsSelected", undocumented: true,
    note: "Acumula en la vista previa y confirma un solo lote al soltar (keyup)." },
  { ...base, id: "pathEdit.nudgeLarge", label: "Mover puntos · paso mayor", group: "Editar trazado", scope: "pathEdit", keys: all(...arrows(S)), when: "pathPointsSelected", undocumented: true },
  { ...base, id: "pathEdit.selectAllPoints", label: "Seleccionar todos los puntos", group: "Editar trazado", scope: "pathEdit", keys: all(code("KeyA", P)), matching: "physical", undocumented: true },
  { ...base, id: "pathEdit.undoPending", label: "Quitar el punto pendiente", group: "Editar trazado", scope: "pathEdit", keys: all(code("KeyZ", P)), matching: "physical", when: "pathPendingPoint", undocumented: true,
    note: "Sin punto pendiente la tecla sigue hacia el Deshacer del documento." },

  // ── Pluma ──────────────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "pen.finish", label: "Terminar trazado", group: "Pluma", scope: "pen", keys: all(key("Enter")), repeat: "once", undocumented: true },
  { ...base, id: "pen.escape", label: "Terminar, descartar o salir", group: "Pluma", scope: "pen", keys: all(key("Escape")), repeat: "once", undocumented: true,
    note: "Según los puntos: ≥2 termina (o descarta sin conexión), 1 descarta, 0 vuelve a Seleccionar." },
  { ...base, id: "pen.undoPoint", label: "Quitar el último punto", group: "Pluma", scope: "pen", keys: all(key("Backspace"), key("Delete"), code("KeyZ", P)), matching: "mixed", when: "penDraftPoints", undocumented: true,
    note: "El borrador gana al Deshacer del documento." },

  // ── Recortar ───────────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "crop.apply", label: "Aplicar", group: "Recortar", scope: "crop", keys: all(key("Enter")), when: "cropReady", repeat: "once" },
  { ...base, id: "crop.cancel", label: "Cancelar", group: "Recortar", scope: "crop", keys: all(key("Escape")), repeat: "once", note: "Primero cancela el arrastre; después el recorte." },
  { ...base, id: "crop.nudge", label: "Mover la imagen", group: "Recortar", scope: "crop", keys: all(...arrows()), when: "cropReady" },
  { ...base, id: "crop.nudgeLarge", label: "Mover la imagen · paso mayor", group: "Recortar", scope: "crop", keys: all(...arrows(S)), when: "cropReady", undocumented: true },

  // ── Arrastres en curso ─────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "gesture.cancel", label: "Cancelar el arrastre", group: "Arrastre", scope: "gesture", keys: all(key("Escape")), repeat: "once", when: "gestureActive", undocumented: true,
    note: "Transformación, recuadro de Zoom, guía de regla o dibujo: cancela antes que el Escape del editor." },

  // ── Presentación ───────────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "presentation.next", label: "Siguiente", group: "Presentación", scope: "presentation", keys: all(key("ArrowRight"), key("ArrowDown"), key("Space"), key("PageDown")),
    note: "AvPág funciona pero la ayuda no lo enseña." },
  { ...base, id: "presentation.prev", label: "Anterior", group: "Presentación", scope: "presentation", keys: all(key("ArrowLeft"), key("ArrowUp"), key("Space", S), key("PageUp")),
    note: "RePág funciona pero la ayuda no lo enseña." },
  { ...base, id: "presentation.first", label: "Primera diapositiva", group: "Presentación", scope: "presentation", keys: all(key("Home")) },
  { ...base, id: "presentation.last", label: "Última diapositiva", group: "Presentación", scope: "presentation", keys: all(key("End")) },
  { ...base, id: "presentation.gotoDigit", label: "Teclear el número de diapositiva", group: "Presentación", scope: "presentation",
    keys: all(...(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const).map((d) => key(d))),
    note: "Búfer variable con 2 s de espera (no es una secuencia fija); lo conserva el presentador." },
  { ...base, id: "presentation.goto", label: "Ir a la diapositiva tecleada", group: "Presentación", scope: "presentation", keys: all(key("Enter")), when: "gotoPending" },
  { ...base, id: "presentation.help", label: "Ayuda de la presentación", group: "Presentación", scope: "presentation", keys: all(key("?")), undocumented: true },
  { ...base, id: "presentation.zoomIn", label: "Acercar", group: "Presentación", scope: "presentation", keys: all(key("+"), key("=")), note: "= funciona pero la ayuda solo enseña +." },
  { ...base, id: "presentation.zoomOut", label: "Alejar", group: "Presentación", scope: "presentation", keys: all(key("-"), key("_")), note: "_ funciona pero la ayuda solo enseña -." },
  { ...base, id: "presentation.fit", label: "Encajar", group: "Presentación", scope: "presentation", keys: all(key("Z")) },
  { ...base, id: "presentation.laser", label: "Láser", group: "Presentación", scope: "presentation", keys: all(key("L")) },
  { ...base, id: "presentation.draw", label: "Dibujar", group: "Presentación", scope: "presentation", keys: all(key("D")) },
  { ...base, id: "presentation.spotlight", label: "Foco", group: "Presentación", scope: "presentation", keys: all(key("S")) },
  { ...base, id: "presentation.clearInk", label: "Borrar dibujos de esta diapositiva", group: "Presentación", scope: "presentation", keys: all(key("E")) },
  { ...base, id: "presentation.toggleMode", label: "Diapositivas ⇄ tour", group: "Presentación", scope: "presentation", keys: all(key("T")) },
  { ...base, id: "presentation.toggleView", label: "Vista del presentador ⇄ esta ventana", group: "Presentación", scope: "presentation", keys: all(key("V")) },
  { ...base, id: "presentation.toggleTimer", label: "Pausar o reanudar el temporizador", group: "Presentación", scope: "presentation", keys: all(key("P")) },
  { ...base, id: "presentation.fullscreen", label: "Pantalla completa de esta ventana", group: "Presentación", scope: "presentation", keys: all(key("F")) },
  { ...base, id: "presentation.escape", label: "Terminar (por pasos)", group: "Presentación", scope: "presentation", keys: all(key("Escape")),
    note: "Escalonado: ayuda → número tecleado → herramienta → zoom → terminar. Vale también con modificadores." },

  // ── Prototipo, Capturar web, código, avisos ────────────────────────────────────────────────────────────
  { ...base, id: "prototype.back", label: "Volver · cerrar el prototipo", group: "Prototipo", scope: "prototype", keys: all(key("Escape")), when: "notFullscreen", undocumented: true,
    note: "En pantalla completa el navegador se queda el primer Escape." },
  { ...base, id: "capture.take", label: "Capturar", group: "Capturar web", scope: "capture", keys: all(key("Enter")), undocumented: true,
    note: "No en botones, casillas, menús ni dentro de la propuesta de página parcial (`barKeyAction`)." },
  { ...base, id: "capture.close", label: "Cerrar o cancelar", group: "Capturar web", scope: "capture", keys: all(key("Escape")), undocumented: true },
  { ...base, id: "capture.navigate", label: "Ir a la dirección", group: "Capturar web", scope: "captureAddress", keys: all(key("Enter")), typing: "targetOnly", undocumented: true },
  { ...base, id: "codeRuntime.stop", label: "Detener el código", group: "Código", scope: "codeRuntime", keys: all(key("Escape")), typing: "targetOnly", undocumented: true,
    note: "El resto de teclas son entrada del componente, nunca atajos del editor." },
  { ...base, id: "toast.dismiss", label: "Cerrar el aviso de confirmación", group: "Avisos", scope: "toast", keys: all(key("Escape")), repeat: "once", when: "confirmToast", undocumented: true,
    note: "Captura y `stopImmediatePropagation`, salvo con un diálogo modal abierto." },

  // ── Compositor del chat ────────────────────────────────────────────────────────────────────────────────
  { ...base, id: "composer.send", label: "Enviar · poner en cola", group: "Agente", scope: "composer", keys: all(key("Enter")), typing: "targetOnly",
    note: "Con el agente trabajando pone en cola. El selector de skills y el IME van antes." },
  { ...base, id: "composer.interrupt", label: "Interrumpir y enviar ya", group: "Agente", scope: "composer", typing: "targetOnly",
    keys: { default: [key("Enter", { control: true })], mac: [key("Enter", { meta: true })] },
    note: "Modificador del sistema, sin `primary`: el otro (Ctrl en Mac, Meta fuera) anula la tecla. Sin agente trabajando, envía." },
  { ...base, id: "composer.togglePlan", label: "Activar o desactivar el modo plan", group: "Agente", scope: "composer", keys: all(key("Tab", S)), typing: "targetOnly", when: "composerPlanAvailable", repeat: "once", undocumented: true,
    note: "Solo con el campo vacío; si no, Mayús+Tab navega hacia atrás." },
  { ...base, id: "composer.exitGroup", label: "Salir del modo grupo", group: "Agente", scope: "composer", keys: all(key("Escape")), typing: "targetOnly", when: "composerGroup", undocumented: true },

  // ── Texto en edición (U9) ──────────────────────────────────────────────────────────────────────────────
  { ...base, id: "textEdit.bold", label: "Negrita en la selección del texto", group: "Texto", scope: "textEdit", keys: all(key("B", P)), typing: "targetOnly", repeat: "once", undocumented: true,
    note: "Solo dentro del texto que se edita en el lienzo (`features/canvas/EditableText.tsx`); sin texto en edición, ⌘B no hace nada. Se enseña en el título del botón de la barra del texto." },
  { ...base, id: "textEdit.italic", label: "Cursiva en la selección del texto", group: "Texto", scope: "textEdit", keys: all(key("I", P)), typing: "targetOnly", repeat: "once", undocumented: true,
    note: "Solo dentro del texto que se edita en el lienzo. El enlace no tiene atajo: se pone desde la barra del texto (Tab)." },

  // ── Filas enfocadas de Capas y Páginas ─────────────────────────────────────────────────────────────────
  { ...base, id: "layerRow.contextMenu", label: "Menú de la capa", group: "Capas", scope: "layerRow", keys: all(key("F10", S), key("ContextMenu")), repeat: "once",
    note: "Primero elige la fila enfocada (puede no estar seleccionada)." },
  { ...base, id: "layerRow.rename", label: "Renombrar la capa enfocada", group: "Capas", scope: "layerRow", keys: all(key("F2")), repeat: "once" },
  { ...base, id: "pageRow.rename", label: "Renombrar la página enfocada", group: "Páginas", scope: "pageRow", keys: all(key("F2")), repeat: "once", undocumented: true },
  { ...base, id: "pageRow.contextMenu", label: "Menú de la página", group: "Páginas", scope: "pageRow", keys: all(key("F10", S), key("ContextMenu")), repeat: "once", undocumented: true },
  { ...base, id: "pageRow.moveUp", label: "Mover página hacia arriba", group: "Páginas", scope: "pageRow", keys: all(key("ArrowUp", { alt: true })), repeat: "once",
    note: "Solo en la fila de la página; la paleta lo enseña sin decirlo." },
  { ...base, id: "pageRow.moveDown", label: "Mover página hacia abajo", group: "Páginas", scope: "pageRow", keys: all(key("ArrowDown", { alt: true })), repeat: "once" },

  // ── Menú nativo (Electron) ─────────────────────────────────────────────────────────────────────────────
  { ...base, id: "native.newDocument", label: "Nuevo documento", group: "Documento", scope: "native", nativeOwner: "electron",
    keys: { default: [key("N", { control: true })], mac: [key("N", { meta: true })] } },
  { ...base, id: "native.open", label: "Abrir…", group: "Documento", scope: "native", nativeOwner: "electron",
    keys: { default: [key("O", { control: true })], mac: [key("O", { meta: true })] } },
  { ...base, id: "native.exportReact", label: "Exportar selección a React…", group: "Documento", scope: "native", nativeOwner: "electron",
    keys: { default: [key("E", { control: true, shift: true })], mac: [key("E", { meta: true, shift: true })] } },
  { ...base, id: "native.undo", label: "Deshacer", group: "Edición", scope: "native", nativeOwner: "electron",
    keys: { default: [key("Z", { control: true })], mac: [key("Z", { meta: true })] } },
  { ...base, id: "native.redo", label: "Rehacer", group: "Edición", scope: "native", nativeOwner: "electron",
    keys: { default: [key("Z", { control: true, shift: true })], mac: [key("Z", { meta: true, shift: true })] } },
  { ...base, id: "native.closeTab", label: "Cerrar pestaña", group: "Documento", scope: "native", nativeOwner: "electron",
    keys: { default: [key("W", { control: true })], mac: [key("W", { meta: true })] } },
  { ...base, id: "native.closeWindow", label: "Cerrar ventana", group: "Documento", scope: "native", nativeOwner: "electron",
    keys: { default: [key("W", { control: true, shift: true })], mac: [key("W", { meta: true, shift: true })] } },
  { ...base, id: "native.quit", label: "Salir", group: "Documento", scope: "native", nativeOwner: "electron",
    keys: { default: [key("Q", { control: true })], mac: [] }, note: "En Mac lo pone el rol `quit` del menú de la app." },
] as const satisfies readonly CommandSpec[];

export type CommandId = (typeof KEYBOARD_COMMANDS)[number]["id"];
export type KeyboardCommand = (typeof KEYBOARD_COMMANDS)[number];

const BY_ID: ReadonlyMap<string, CommandSpec> = new Map(KEYBOARD_COMMANDS.map((c) => [c.id, c]));

/** Comando por id (los ids salen del registro literal; un id inventado no compila). */
export function keyboardCommand(id: CommandId): CommandSpec {
  return BY_ID.get(id)!;
}
