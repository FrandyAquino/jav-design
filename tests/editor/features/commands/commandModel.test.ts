import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument, starterDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import {
  buildCommands,
  groupResults,
  isPaletteShortcut,
  normalizeSearch,
  paletteBlocker,
  resolveCommand,
  searchCommands,
  visibleResults,
  type Command,
  type CommandContext,
} from "../../../../src/editor/features/commands/commandModel.ts";

function ctx(over: Partial<CommandContext> = {}): CommandContext {
  const doc = "doc" in over ? over.doc! : starterDocument();
  return {
    doc,
    docId: "d1",
    documents: [
      { id: "d1", name: "Proyecto Jav" },
      { id: "d2", name: "Librería" },
    ],
    pageId: doc?.pages[0]?.id ?? "",
    selection: [],
    parentOf: () => null,
    panels: true,
    rightPanel: true,
    showGrid: true,
    snap: true,
    follow: false,
    tool: "select",
    tab: "design",
    connected: true,
    threads: {},
    slideCount: 2,
    rootCount: 3,
    importBlocked: null,
    webBlocked: null,
    captureBlocked: null,
    ...over,
  };
}

const byId = (list: Command[], id: string) => list.find((c) => c.id === id);
const labels = (list: Command[]) => list.map((c) => c.label);

test("búsqueda sin acentos ni mayúsculas: «RECTANGULO» encuentra Rectángulo", () => {
  const found = searchCommands(buildCommands(ctx()), "RECTANGULO");
  assert.equal(found[0]?.label, "Rectángulo");
  assert.equal(normalizeSearch("  Máscara   ÚNICA "), "mascara unica");
});

test("búsqueda por palabras clave en español: «eliminar» encuentra Borrar y «clonar» Duplicar", () => {
  const all = buildCommands(ctx({ selection: ["cta"] }));
  assert.ok(labels(searchCommands(all, "eliminar")).includes("Borrar"));
  assert.ok(labels(searchCommands(all, "clonar")).includes("Duplicar"));
});

test("varias palabras deben aparecer todas, en cualquier orden", () => {
  const found = searchCommands(buildCommands(ctx({ selection: ["cta"] })), "vertical voltear");
  assert.deepEqual(labels(found), ["Voltear en vertical"]);
});

test("el nombre que empieza por la búsqueda va antes que una coincidencia por palabra clave", () => {
  const found = searchCommands(buildCommands(ctx({ selection: ["cta"] })), "copiar");
  assert.equal(found[0]?.label, "Copiar");
  assert.ok(found.length > 1);
});

test("sin coincidencias devuelve una lista vacía", () => {
  assert.deepEqual(searchCommands(buildCommands(ctx()), "zzzz no existe"), []);
});

test("búsqueda vacía: solo lo que se puede hacer ahora; agrupar respeta el orden de los resultados", () => {
  const all = buildCommands(ctx());
  assert.deepEqual(searchCommands(all, "   "), all.filter((c) => !c.disabled));
  assert.ok(searchCommands(all, "duplicar").some((c) => c.disabled), "al buscarla, la desactivada sale con su motivo");
  const off = all.map((c) => ({ ...c, disabled: "Sin conexión" }));
  assert.equal(searchCommands(off, "").length, off.length, "si nada está disponible se ve todo con su motivo");
  const groups = groupResults(searchCommands(all, "pagina"));
  assert.ok(groups.length >= 1);
  assert.deepEqual(groups.flatMap((g) => g.items).length, searchCommands(all, "pagina").length);
  for (const g of groups) assert.ok(g.items.every((c) => c.group === g.group));
});

test("ids únicos con y sin selección, y con varias selecciones", () => {
  for (const selection of [[], ["cta"], ["cta", "stat-1"], ["cta/btn-label"]]) {
    const ids = buildCommands(ctx({ selection })).map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, `duplicados con ${JSON.stringify(selection)}`);
  }
});

test("sin selección: copiar y borrar se listan desactivados con el motivo", () => {
  const all = buildCommands(ctx());
  assert.match(byId(all, "menu:copy")!.disabled!, /Selecciona/);
  assert.match(byId(all, "menu:delete")!.disabled!, /Selecciona/);
  assert.equal(byId(all, "menu:paste")!.disabled, undefined);
});

test("con selección: copiar, duplicar y borrar quedan disponibles con su atajo", () => {
  const all = buildCommands(ctx({ selection: ["cta"] }));
  for (const id of ["menu:copy", "menu:duplicate", "menu:delete"]) assert.equal(byId(all, id)!.disabled, undefined, id);
  assert.equal(byId(all, "menu:duplicate")!.keys, "Meta+D");
  assert.equal(byId(all, "menu:delete")!.danger, true);
});

test("hijo de instancia: copiar desactivado con el motivo del menú contextual", () => {
  const all = buildCommands(ctx({ selection: ["cta/btn-label"] }));
  assert.match(byId(all, "menu:copy")!.disabled!, /instancia/);
});

test("capa bloqueada: voltear se desactiva y explica por qué", () => {
  const doc = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { locked: true } }]).doc;
  assert.match(byId(buildCommands(ctx({ doc, selection: ["cta"] })), "menu:flipH")!.disabled!, /bloqueadas/);
});

test("sin documento: herramientas desactivadas, documentos y atajos sí", () => {
  const all = buildCommands(ctx({ doc: null, pageId: "" }));
  assert.match(byId(all, "tool:rect")!.disabled!, /documento/);
  assert.match(byId(all, "menu:copy")!.disabled!, /documento/);
  assert.equal(byId(all, "doc:d2")!.disabled, undefined);
  assert.equal(byId(all, "app:shortcuts")!.disabled, undefined);
});

test("sin conexión: deshacer, duplicar y abrir documentos se desactivan; copiar y herramientas no", () => {
  const all = buildCommands(ctx({ selection: ["cta"], connected: false }));
  for (const id of ["app:undo", "menu:duplicate", "doc:d2", "app:newDocument", "app:providerSettings"]) assert.match(byId(all, id)!.disabled!, /conexión/, id);
  assert.equal(byId(all, "menu:copy")!.disabled, undefined);
  assert.equal(byId(all, "tool:rect")!.disabled, undefined);
});

test("páginas: ir a otra página, la actual desactivada y sin vuelta en los extremos", () => {
  const doc = applyOps(blankDocument("Prueba"), [{ op: "addPage", name: "Móvil" }]).doc;
  const all = buildCommands(ctx({ doc, pageId: doc.pages[0]!.id }));
  assert.match(byId(all, `page:${doc.pages[0]!.id}`)!.disabled!, /Ya estás/);
  assert.equal(byId(all, `page:${doc.pages[1]!.id}`)!.disabled, undefined);
  assert.match(byId(all, "app:prevPage")!.disabled!, /primera/);
  assert.equal(byId(all, "app:nextPage")!.disabled, undefined);
  assert.ok(labels(searchCommands(all, "movil")).some((l) => l.includes("Móvil")));
});

test("presentar con vista del presentador y como tour: mismo bloqueo y atajo", () => {
  const all = buildCommands(ctx());
  const pp = byId(all, "app:presentPresenter")!;
  const tour = byId(all, "app:presentTour")!;
  assert.equal(pp.label, "Presentar con vista del presentador");
  assert.equal(pp.keys, "Meta+Alt+Enter");
  assert.equal(tour.label, "Presentar como tour");
  assert.equal(pp.disabled, byId(all, "app:present")!.disabled);
  assert.equal(tour.disabled, byId(all, "app:present")!.disabled);
  assert.deepEqual(pp.run, { kind: "app", action: "presentPresenter" });
  assert.deepEqual(tour.run, { kind: "app", action: "presentTour" });
  assert.ok(searchCommands(all, "notas orador").some((c) => c.id === "app:presentPresenter"));
});

test("presentar y exportar PDF sin diapositivas se desactivan", () => {
  const all = buildCommands(ctx({ slideCount: 0 }));
  assert.match(byId(all, "app:present")!.disabled!, /diapositivas/);
  assert.ok(byId(all, "app:exportPdf")!.disabled);
});

test("importar: los bloqueos del menú Documentos llegan tal cual", () => {
  const all = buildCommands(ctx({ importBlocked: "Ya se está importando un documento", webBlocked: "Ya se está importando una web" }));
  assert.equal(byId(all, "app:importDocuments")!.disabled, "Ya se está importando un documento");
  assert.equal(byId(all, "app:importWeb")!.disabled, "Ya se está importando una web");
});

test("assets: el motivo bloqueante desactiva; la pista deja usarlo", () => {
  const assets = {
    insert: { image: { blocked: null, hint: "Configura un proveedor" }, stock: { blocked: "Sin conexión con el servidor Jav", hint: null }, icon: { blocked: null, hint: null } },
    process: () => ({ removeBackground: null, vectorize: null }),
  };
  const all = buildCommands(ctx({ assets }));
  assert.equal(byId(all, "app:generateImage")!.disabled, undefined);
  assert.equal(byId(all, "app:generateImage")!.hint, "Configura un proveedor");
  assert.equal(byId(all, "app:stockPhotos")!.disabled, "Sin conexión con el servidor Jav");
});

test("resolveCommand revalida contra el catálogo actual: lo desactivado o desaparecido no se ejecuta", () => {
  const withSel = buildCommands(ctx({ selection: ["cta"] }));
  assert.equal(resolveCommand(withSel, "menu:duplicate").command?.id, "menu:duplicate");
  const now = buildCommands(ctx({ selection: [] }));
  const stale = resolveCommand(now, "menu:duplicate");
  assert.equal(stale.command, null);
  assert.match(stale.reason!, /Selecciona/);
  assert.equal(resolveCommand(now, "menu:pickVariant").command, null);
});

test("⌘K / Ctrl+K abre; K, ⌥⌘K, ⇧⌘K, repetición y composición no", () => {
  const e = (over: Partial<Parameters<typeof isPaletteShortcut>[0]>) =>
    isPaletteShortcut({ key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...over });
  assert.equal(e({ metaKey: true }), true);
  assert.equal(e({ ctrlKey: true, key: "K" }), true);
  assert.equal(e({}), false, "K sola es la herramienta Escala");
  assert.equal(e({ metaKey: true, altKey: true }), false, "⌥⌘K crea componente");
  assert.equal(e({ metaKey: true, shiftKey: true }), false);
  assert.equal(e({ metaKey: true, repeat: true }), false);
  assert.equal(e({ metaKey: true, isComposing: true }), false);
  assert.equal(e({ metaKey: true, key: "j" }), false);
});

test("la paleta no se abre en recorte, edición de trazado, presentación ni editando texto", () => {
  const base = { crop: null, pathEdit: null, presenting: null, editingText: null, contextMenu: null, shortcutsOpen: false };
  assert.equal(paletteBlocker(base), null);
  assert.ok(paletteBlocker({ ...base, crop: {} }));
  assert.ok(paletteBlocker({ ...base, pathEdit: {} }));
  assert.ok(paletteBlocker({ ...base, presenting: {} }));
  assert.ok(paletteBlocker({ ...base, editingText: "t1" }));
  assert.ok(paletteBlocker({ ...base, contextMenu: {} }));
  assert.ok(paletteBlocker({ ...base, shortcutsOpen: true }));
});

test("catálogo: herramientas, edición, vista, documento, exportar, imágenes y ayuda", () => {
  const ids = new Set(buildCommands(ctx({ selection: ["cta"] })).map((c) => c.id));
  const expected = [
    "tool:select", "tool:frame", "tool:rect", "tool:line", "tool:arrow", "tool:ellipse", "tool:polygon", "tool:star", "tool:pen", "tool:text", "tool:scale", "tool:interact", "tool:hand",
    "menu:copy", "menu:cut", "menu:paste", "menu:duplicate", "menu:delete", "menu:rename", "menu:group", "menu:wrapFrame", "menu:autoLayout",
    "menu:front", "menu:back", "menu:toggleVisible", "menu:toggleLock", "menu:flipH", "menu:flipV", "menu:mask", "menu:detach", "menu:copyHtml",
    "app:undo", "app:redo", "app:selectAll", "app:zoomIn", "app:zoomOut", "app:fit", "menu:zoomSelection", "app:togglePanels", "app:present",
    "tab:code", "tab:variables", "tab:agent", "app:newDocument", "app:importDocuments", "app:importWeb",
    "app:exportReact", "app:exportHtml", "menu:exportImage", "app:exportPdf", "app:generateImage", "app:providerSettings", "app:shortcuts",
  ];
  for (const id of expected) assert.ok(ids.has(id), `falta ${id}`);
});

test("orden canónico: con grupos intercalados el índice de pantalla es el de la lista de navegación", () => {
  const all = buildCommands(ctx());
  // Sin búsqueda el catálogo intercala Edición, Selección y otra vez Edición: `searchCommands` NO es el orden visible.
  const raw = searchCommands(all, "").map((c) => c.id);
  const { groups, list } = visibleResults(all, "");
  assert.notDeepEqual(list.map((c) => c.id), raw, "el escenario debe intercalar grupos");
  // Lo que se pinta (grupo a grupo) es exactamente lo que recorren flechas, hover, aria y Enter.
  assert.deepEqual(list.map((c) => c.id), groups.flatMap((g) => g.items.map((c) => c.id)));
  assert.equal(list.length, raw.length);
  // Cada grupo aparece una sola vez y contiguo.
  assert.equal(new Set(groups.map((g) => g.group)).size, groups.length);
  // Con búsqueda también (relevancia entre grupos): mismo contrato.
  for (const q of ["pagina", "capa", "copiar", "exportar", "a"]) {
    const v = visibleResults(buildCommands(ctx({ selection: ["cta"] })), q);
    assert.deepEqual(v.list.map((c) => c.id), v.groups.flatMap((g) => g.items.map((c) => c.id)), q);
  }
});

function withLibraryPage(): JavDocument {
  const doc = applyOps(blankDocument("Prueba"), [{ op: "addPage", name: "Móvil" }]).doc;
  return { ...doc, pages: [...doc.pages, { id: "lib-hidden", name: "Interna", children: [], library: "l0001" } as JavDocument["pages"][number]] };
}

test("páginas de librería: no se listan ni cuentan para ir, anterior/siguiente y mover", () => {
  const doc = withLibraryPage();
  const all = buildCommands(ctx({ doc, pageId: doc.pages[1]!.id }));
  assert.equal(byId(all, "page:lib-hidden"), undefined);
  assert.ok(byId(all, `page:${doc.pages[0]!.id}`));
  // La visible última es «Móvil»: aunque exista una oculta detrás, no hay siguiente ni bajar.
  assert.match(byId(all, "app:nextPage")!.disabled!, /última/);
  assert.match(byId(all, "app:pageMoveDown")!.disabled!, /última/);
  assert.equal(byId(all, "app:pageMoveUp")!.disabled, undefined);
  assert.ok(!labels(searchCommands(all, "interna")).some((l) => l.includes("Interna")));
});

test("acciones de páginas: nueva, renombrar, duplicar, mover y borrar con sus bloqueos", () => {
  const one = blankDocument("Solo");
  const a = buildCommands(ctx({ doc: one, pageId: one.pages[0]!.id }));
  for (const id of ["app:pageNew", "app:pageRename", "app:pageDuplicate"]) assert.equal(byId(a, id)!.disabled, undefined, id);
  assert.match(byId(a, "app:pageDelete")!.disabled!, /al menos una página/);
  assert.match(byId(a, "app:pageMoveUp")!.disabled!, /primera/);
  assert.match(byId(a, "app:pageMoveDown")!.disabled!, /última/);
  assert.equal(byId(a, "app:pageDelete")!.danger, true);

  const two = applyOps(one, [{ op: "addPage", name: "Móvil" }]).doc;
  const b = buildCommands(ctx({ doc: two, pageId: two.pages[0]!.id }));
  assert.equal(byId(b, "app:pageDelete")!.disabled, undefined);
  assert.equal(byId(b, "app:pageMoveDown")!.disabled, undefined);
  assert.match(byId(b, "app:pageRename")!.hint!, /«/);

  // Último visible no borrable aunque haya páginas de librería ocultas.
  const lib = { ...one, pages: [...one.pages, { id: "lib-hidden", name: "Interna", children: [], library: "l0001" } as JavDocument["pages"][number]] };
  assert.match(byId(buildCommands(ctx({ doc: lib, pageId: lib.pages[0]!.id })), "app:pageDelete")!.disabled!, /al menos una página/);
});

test("acciones de páginas: sin conexión, sin documento y en el tope MAX_PAGES", () => {
  const off = buildCommands(ctx({ connected: false }));
  for (const id of ["app:pageNew", "app:pageRename", "app:pageDuplicate", "app:pageDelete", "app:pageMoveUp", "app:pageMoveDown"]) assert.match(byId(off, id)!.disabled!, /conexión/, id);
  const none = buildCommands(ctx({ doc: null, pageId: "" }));
  for (const id of ["app:pageNew", "app:pageRename", "app:pageDelete"]) assert.match(byId(none, id)!.disabled!, /documento/, id);

  let full = blankDocument("Lleno");
  for (const [from, to] of [[0, 25], [25, 49]] as const) full = applyOps(full, Array.from({ length: to - from }, (_, i) => ({ op: "addPage" as const, name: `P${from + i}` }))).doc;
  assert.equal(full.pages.length, 50);
  const f = buildCommands(ctx({ doc: full, pageId: full.pages[0]!.id }));
  assert.match(byId(f, "app:pageNew")!.disabled!, /Máximo 50/);
  assert.match(byId(f, "app:pageDuplicate")!.disabled!, /Máximo 50/);
  assert.equal(byId(f, "app:pageRename")!.disabled, undefined);
});

test("Editar texto: solo con un texto seleccionado; bloqueado y sin conexión se desactivan", () => {
  assert.equal(byId(buildCommands(ctx()), "app:editText"), undefined, "sin selección");
  assert.equal(byId(buildCommands(ctx({ selection: ["cta"] })), "app:editText"), undefined, "no es texto");
  assert.equal(byId(buildCommands(ctx({ selection: ["cta/btn-label"] })), "app:editText"), undefined, "hijo de instancia");
  assert.equal(byId(buildCommands(ctx({ selection: ["kit-title", "badge-label"] })), "app:editText"), undefined, "dos capas");
  const ok = byId(buildCommands(ctx({ selection: ["kit-title"] })), "app:editText")!;
  assert.equal(ok.disabled, undefined);
  assert.equal(ok.keys, "Enter");
  assert.match(byId(buildCommands(ctx({ selection: ["kit-title"], connected: false })), "app:editText")!.disabled!, /conexión/);
  const doc = applyOps(starterDocument(), [{ op: "update", id: "kit-title", props: { locked: true } }]).doc;
  assert.match(byId(buildCommands(ctx({ doc, selection: ["kit-title"] })), "app:editText")!.disabled!, /bloqueada/);
  // Un texto dentro de un frame bloqueado hereda el bloqueo.
  const parent = applyOps(starterDocument(), [{ op: "update", id: "jav-button", props: { locked: true } }]).doc;
  assert.match(byId(buildCommands(ctx({ doc: parent, selection: ["btn-label"] })), "app:editText")!.disabled!, /bloqueada/);
});

test("Ajustes generales: siempre disponible (sin documento ni conexión) y se encuentra por sus palabras", () => {
  for (const c of [ctx(), ctx({ doc: null, connected: false })]) {
    const cmd = buildCommands(c).find((x) => x.id === "app:generalSettings");
    assert.ok(cmd, "falta app:generalSettings");
    assert.equal(cmd.disabled, undefined);
    assert.equal(cmd.group, "Ajustes");
    assert.deepEqual(cmd.run, { kind: "app", action: "generalSettings" });
  }
  for (const q of ["tema claro", "animaciones", "invertir zoom", "flechas", "preferencias"]) {
    assert.ok(searchCommands(buildCommands(ctx()), q).some((x) => x.id === "app:generalSettings"), q);
  }
});

test("pizarra: «Nota adhesiva» (N) en Herramientas y «Modo pizarra» en Vista", () => {
  const all = buildCommands(ctx());
  const note = byId(all, "tool:note");
  assert.equal(note?.label, "Nota adhesiva");
  assert.equal(note?.keys, "N");
  assert.equal(note?.disabled, undefined);
  assert.equal(searchCommands(all, "post-it")[0]?.id, "tool:note");
  const board = byId(all, "app:toggleWhiteboard");
  assert.equal(board?.label, "Modo pizarra");
  assert.equal(board?.group, "Vista");
  assert.ok(labels(searchCommands(all, "planificar")).includes("Modo pizarra"));
  assert.ok(byId(buildCommands(ctx({ doc: null })), "app:toggleWhiteboard")?.disabled, "sin documento no se entra");
});

test("pizarra activa: salir siempre disponible y herramientas fuera de la barra desactivadas", () => {
  const all = buildCommands(ctx({ whiteboard: true, connected: false }));
  const board = byId(all, "app:toggleWhiteboard");
  assert.equal(board?.label, "Salir del modo pizarra");
  assert.equal(board?.disabled, undefined, "sin conexión también se sale");
  for (const t of ["pen", "scale", "interact"]) assert.ok(byId(all, `tool:${t}`)?.disabled, t);
  for (const t of ["note", "rect", "text", "hand"]) assert.equal(byId(all, `tool:${t}`)?.disabled, undefined, t);
});

test("«Editar texto» con una nota adhesiva elegida apunta a su texto", async () => {
  const { stickyNoteOp } = await import("../../../../src/core/library/stickyNote.ts");
  const { collectIds } = await import("../../../../src/core/model/tree.ts");
  const base = blankDocument("Pizarra");
  const { op, ids } = stickyNoteOp(collectIds(base), { x: 0, y: 0, width: 200, height: 200 });
  const doc = applyOps(base, [op]).doc;
  const edit = byId(buildCommands(ctx({ doc, selection: [ids.frame] })), "app:editText");
  assert.equal(edit?.disabled, undefined);
  const locked = applyOps(doc, [{ op: "update", id: ids.text, props: { locked: true } }]).doc;
  assert.ok(byId(buildCommands(ctx({ doc: locked, selection: [ids.frame] })), "app:editText")?.disabled);
});

test("capturar web: va en «Documento» justo tras importar web y hereda su motivo de bloqueo", () => {
  const all = buildCommands(ctx());
  const ids = all.map((c) => c.id);
  assert.equal(ids.indexOf("app:captureWeb"), ids.indexOf("app:importWeb") + 1);
  const cmd = byId(all, "app:captureWeb")!;
  assert.equal(cmd.group, "Documento");
  assert.equal(cmd.disabled, undefined);
  assert.equal(searchCommands(all, "navegador")[0]?.id, "app:captureWeb");
  const blocked = buildCommands(ctx({ captureBlocked: "Ya hay una captura en curso" }));
  assert.equal(byId(blocked, "app:captureWeb")!.disabled, "Ya hay una captura en curso");
});

const ids = (list: Command[]) => list.map((c) => c.id);
/** Lo que se ve al escribir `query` (el primero es el que ejecuta Enter). */
const seen = (over: Partial<CommandContext>, query: string) => visibleResults(buildCommands(ctx(over)), query).list;

test("verbo + capa: Enter ejecuta la acción de la selección, no otro comando (#49)", () => {
  const expected: [string, string][] = [
    ["ocultar capa", "menu:toggleVisible"],
    ["borrar capa", "menu:delete"],
    ["eliminar capa", "menu:delete"],
    ["duplicar capa", "menu:duplicate"],
    ["bloquear capa", "menu:toggleLock"],
    ["agrupar capas", "menu:group"],
    ["copiar capa", "menu:copy"],
    ["cortar capa", "menu:cut"],
    ["renombrar capa", "menu:rename"],
    // Plural, sinónimos del objeto, acentos, orden de las palabras y la palabra a medio escribir.
    ["ocultar capas", "menu:toggleVisible"],
    ["borrar selección", "menu:delete"],
    ["BLOQUEAR SELECCION", "menu:toggleLock"],
    ["duplicar elemento", "menu:duplicate"],
    ["duplicar elementos", "menu:duplicate"],
    ["capa ocultar", "menu:toggleVisible"],
    ["ocultar cap", "menu:toggleVisible"],
  ];
  for (const selection of [["cta"], ["cta", "stat-1"]]) {
    for (const [query, id] of expected) {
      const first = seen({ selection }, query)[0];
      assert.equal(first?.id, id, `«${query}» con ${selection.length} capa(s)`);
      if (id !== "menu:rename" && id !== "menu:group") assert.equal(first?.disabled, undefined, query);
    }
  }
});

test("verbo + capa sin selección: la acción sale primero, desactivada y con su motivo (#49)", () => {
  for (const [query, id] of [["ocultar capa", "menu:toggleVisible"], ["borrar capa", "menu:delete"], ["eliminar capa", "menu:delete"], ["duplicar capa", "menu:duplicate"], ["bloquear capa", "menu:toggleLock"], ["agrupar capas", "menu:group"]] as const) {
    const first = seen({}, query)[0];
    assert.equal(first?.id, id, query);
    assert.equal(first?.disabled, "Selecciona una capa", query);
  }
});

test("verbo + capa conserva los motivos del menú: hijo de instancia, sin conexión y sin documento (#49)", () => {
  const inside = seen({ selection: ["cta/btn-label"] }, "ocultar capa")[0];
  assert.equal(inside?.id, "menu:toggleVisible");
  assert.match(inside!.disabled!, /instancia/);
  const offline = seen({ selection: ["cta"], connected: false }, "borrar capa")[0];
  assert.equal(offline?.id, "menu:delete");
  assert.match(offline!.disabled!, /conexión/);
  const none = seen({ doc: null, pageId: "" }, "ocultar capa")[0];
  assert.equal(none?.id, "menu:toggleVisible");
  assert.match(none!.disabled!, /documento/);
});

test("capa ya oculta o bloqueada: «mostrar capa» y «desbloquear capa» encuentran la acción contraria (#49)", () => {
  const doc = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { visible: false, locked: true } }]).doc;
  for (const panels of [true, false]) {
    const show = seen({ doc, selection: ["cta"], panels }, "mostrar capa")[0];
    assert.equal(show?.id, "menu:toggleVisible");
    assert.equal(show?.label, "Mostrar");
  }
  assert.equal(seen({ doc, selection: ["cta"] }, "desbloquear capa")[0]?.label, "Desbloquear");
});

test("pedir lo que la capa ya tiene no ejecuta la acción contraria (#49)", () => {
  const changed = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { visible: false, locked: true } }]).doc;
  const cases: [Partial<CommandContext>, string, string][] = [
    [{ selection: ["cta"] }, "mostrar capa", "menu:toggleVisible"],
    [{ selection: ["cta"] }, "desbloquear capa", "menu:toggleLock"],
    [{ doc: changed, selection: ["cta"] }, "ocultar capa", "menu:toggleVisible"],
    [{ doc: changed, selection: ["cta"] }, "bloquear capa", "menu:toggleLock"],
  ];
  for (const [over, query, opposite] of cases) assert.ok(!ids(seen(over, query)).includes(opposite), query);
});

test("«capa» sola no trae todas las acciones y lo que ya se encontraba sigue primero (#49)", () => {
  const over = { selection: ["cta"] };
  const alone = ids(seen(over, "capa"));
  assert.equal(alone[0], "menu:forward");
  assert.ok(!alone.includes("menu:delete") && !alone.includes("menu:toggleVisible"));
  assert.equal(seen(over, "ocultar paneles")[0]?.id, "app:togglePanels");
  assert.ok(ids(seen(over, "ocultar capa")).includes("app:togglePanels"));
  assert.equal(seen(over, "seleccionar capas")[0]?.id, "app:selectAll");
  assert.equal(seen(over, "exportar selección")[0]?.id, "app:exportHtml");
  assert.equal(seen(over, "subir capa")[0]?.id, "menu:forward");
  // El objeto solo sobra en las acciones de la selección: borrar una página no es borrar una capa.
  assert.ok(!ids(seen(over, "borrar capa")).includes("app:pageDelete"));
});

test("un plural encuentra el nombre en singular (#49)", () => {
  assert.equal(seen({ selection: ["cta"] }, "bajar capas")[0]?.id, "menu:backward");
  assert.equal(seen({}, "generar imágenes")[0]?.id, "app:generateImage");
  assert.equal(seen({}, "rectángulos")[0]?.id, "tool:rect");
});

/** `starterDocument` con una imagen y con las acciones de imagen disponibles (el modelo de «Quitar fondo» está listo). */
function withImage(): Partial<CommandContext> {
  const base = starterDocument();
  const doc = applyOps(base, [{ op: "insert", parent: null, node: { id: "foto", type: "image", name: "Foto", x: 0, y: 0, width: 40, height: 40, src: "data:image/png;base64,iVBORw0KGgo=" } }]).doc;
  const free = { blocked: null, hint: null };
  return { doc, assets: { insert: { image: free, stock: free, icon: free }, process: () => ({ removeBackground: null, vectorize: null }) } };
}

test("«quitar capa» borra la capa: una acción con otro objeto en el nombre no responde a «capa» (#49)", () => {
  const image = withImage();
  const fondo = byId(buildCommands(ctx({ ...image, selection: ["foto"] })), "menu:removeBackground");
  assert.equal(fondo?.disabled, undefined, "el escenario necesita «Quitar fondo» disponible");
  for (const selection of [["foto"], ["cta"], []]) {
    for (const query of ["quitar capa", "quitar selección", "quitar elemento"]) {
      const found = seen({ ...image, selection }, query);
      assert.equal(found[0]?.id, "menu:delete", `«${query}» con ${JSON.stringify(selection)}`);
      assert.ok(!ids(found).includes("menu:removeBackground"), query);
      assert.equal(found[0]?.disabled, selection.length ? undefined : "Selecciona una capa");
    }
  }
  // Un frame permite «Crear componente», que no es crear una capa.
  const root = starterDocument().pages[0]!.children.find((n) => n.type === "frame" && !n.reusable)!;
  assert.equal(byId(buildCommands(ctx({ selection: [root.id] })), "menu:makeComponent")?.disabled, undefined);
  assert.deepEqual(seen({ selection: [root.id] }, "crear capa"), []);
  // Sin objeto, lo de siempre; y con el suyo se sigue encontrando.
  assert.equal(seen({ ...image, selection: ["foto"] }, "quitar")[0]?.id, "menu:removeBackground");
  assert.equal(seen({ ...image, selection: ["foto"] }, "quitar fondo")[0]?.id, "menu:removeBackground");
});

test("si el nombre habla de lo seleccionado o lleva un complemento, «capa» sí vale (#49)", () => {
  const image = withImage();
  assert.equal(seen({ ...image, selection: ["foto"] }, "recortar capa")[0]?.id, "menu:crop");
  assert.equal(seen({ ...image, selection: ["foto"] }, "exportar capa")[0]?.id, "menu:exportImage");
  assert.equal(seen({ selection: ["cta"] }, "voltear capa")[0]?.id, "menu:flipH");
  assert.equal(seen({ selection: ["cta"] }, "subir elemento")[0]?.id, "menu:forward");
  // Sin una imagen no se corta la capa por parecido: sale «Recortar imagen» con su motivo.
  const crop = seen({ ...image, selection: ["cta"] }, "recortar capa")[0];
  assert.equal(crop?.id, "menu:crop");
  assert.match(crop!.disabled!, /imagen/);
});

test("⌘K «100» o «tamaño real» encuentra «Zoom al 100 %», con ⌘0 y el motivo de Vista sin documento (#50)", () => {
  const zoom = buildCommands(ctx()).find((c) => c.id === "app:zoom100");
  assert.ok(zoom, "existe el comando");
  assert.equal(zoom.label, "Zoom al 100 %");
  assert.equal(zoom.group, "Vista");
  assert.equal(zoom.keys, "Meta+0");
  assert.equal(zoom.disabled, undefined);
  assert.match(`${zoom.label} ${zoom.keywords}`, /100/);
  assert.match(zoom.keywords ?? "", /tamaño real/);
  const fit = buildCommands(ctx({ doc: null })).find((c) => c.id === "app:fit");
  assert.equal(buildCommands(ctx({ doc: null })).find((c) => c.id === "app:zoom100")?.disabled, fit?.disabled);
});

test("⌘K «tema», «claro» u «oscuro» encuentra el cambio directo de tema, con la etiqueta del destino (#48)", () => {
  for (const [theme, label] of [["light", "Cambiar a tema oscuro"], ["dark", "Cambiar a tema claro"]] as const) {
    const list = buildCommands(ctx({ theme, doc: null, connected: false }));
    const cmd = byId(list, "app:toggleTheme");
    assert.ok(cmd, theme);
    assert.equal(cmd.label, label);
    assert.equal(cmd.group, "Ajustes");
    assert.equal(cmd.disabled, undefined, "preferencia local: sin documento ni conexión también");
    assert.deepEqual(cmd.run, { kind: "app", action: "toggleTheme" });
    for (const query of ["tema", "claro", "oscuro", "tema oscuro"]) {
      assert.equal(searchCommands(list, query)[0]?.id, "app:toggleTheme", `${theme} · «${query}»`);
    }
  }
});

test("lo de «Más acciones» también se encuentra en la paleta", () => {
  const doc = starterDocument();
  const all = buildCommands(ctx({ doc, selection: [doc.pages[0]!.children.find((n) => n.type === "frame" && !n.note)!.id] }));
  for (const [q, id] of [["historial", "app:history"], ["compartir", "app:share"], ["ramas", "app:branches"], ["personas", "app:people"], ["plugins", "app:plugins"], ["motion", "app:motion"], ["jugar prototipo", "app:playPrototype"], ["auditoria", "app:creativeTools"]] as const) {
    assert.equal(visibleResults(all, q).list[0]?.id, id, q);
  }
});

test("Motion y el prototipo solo se ofrecen cuando pueden abrirse", () => {
  const empty = buildCommands(ctx({ doc: blankDocument("Vacío") }));
  for (const id of ["app:motion", "app:playPrototype"]) {
    assert.ok(byId(empty, id)!.disabled, id);
    assert.ok(!searchCommands(empty, "").some((c) => c.id === id), id);
  }
  const without = buildCommands(ctx());
  assert.ok(byId(without, "app:motion")!.disabled, "sin frame elegido");
  assert.equal(byId(without, "app:playPrototype")!.disabled, undefined, "vale el primero de la página");
});

test("alinear, repartir y formato del texto se encuentran en la paleta con su motivo si no aplican", () => {
  const all = buildCommands(ctx({ selection: [] }));
  assert.equal(searchCommands(all, "alinear")[0]?.disabled, "Selecciona una capa");
  assert.equal(searchCommands(buildCommands(ctx({ selection: ["cta"] })), "distribuir")[0]?.disabled, "Selecciona al menos tres capas");
  assert.equal(searchCommands(buildCommands(ctx({ selection: ["cta"] })), "alinear izquierda")[0]?.id, "arrange:left");
  assert.equal(searchCommands(all, "negrita")[0]?.disabled, "Selecciona un texto");
});
