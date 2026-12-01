import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, SHADOW_RESTING, small, t } from "../parts.ts";
import { box, card, gradient, iconBtn, initials, mono, muted, picture, root } from "./kit.ts";

/**
 * Datos y contenido de Arc: Data Grid (Pro), Tree Table, Reorderable List, JSON Viewer, Chat Thread,
 * Image Compare, Carousel y Card Stack. Las imágenes son degradados de marca (sin archivos).
 */

const COLS = [{ w: 40 }, { w: 150 }, { w: 90 }, { w: 90 }, { w: 100 }];
const GRID = [
  ["", "Producto", "Unidades", "Precio", "Total"],
  ["1", "Cuaderno A5", "120", "4,50 €", "540,00 €"],
  ["2", "Bolígrafo gel", "300", "1,20 €", "360,00 €"],
  ["3", "Archivador", "45", "6,80 €", "306,00 €"],
  ["4", "Post-it 76 mm", "80", "2,10 €", "168,00 €"],
];
/** Rango seleccionado: filas 1–3 de «Unidades» y «Precio»; activa la 1 de «Unidades». */
const inRange = (r: number, c: number) => r >= 1 && r <= 3 && (c === 2 || c === 3);

const gridCell = (r: number, c: number): JavNode => {
  const id = `arc-data-grid-c${r}${c}`;
  const head = r === 0 || c === 0;
  const active = r === 1 && c === 2;
  return line(id, 4, [
    t(`${id}-t`, GRID[r][c], { width: "fill", fontSize: head ? "$arc.text.size.xs" : "$arc.text.size.sm", color: head ? "$arc.text-muted" : "$arc.foreground", textAlign: c >= 2 ? "right" : c === 0 ? "center" : "left", ...(r === 0 ? { fontWeight: "$arc.text.weight.medium" } : {}), ...(c >= 2 && !head ? { fontFamily: "$arc.font.mono", letterSpacing: 0 } : {}) }),
    ...(r === 0 && c === 4 ? [icon(`${id}-sort`, "arrow-down", 12, "$arc.foreground")] : []),
  ], {
    name: GRID[r][c] || "Esquina",
    width: COLS[c].w,
    height: 36,
    padding: [0, 10],
    ...(head ? { fill: "$arc.surface-muted" } : inRange(r, c) ? { fill: "$arc.accent-subtle" } : {}),
    stroke: active ? { color: "$arc.accent", width: 2 } : { color: "$arc.border-subtle", width: 1, sides: ["right", "bottom"] },
  });
};

const dataGrid = col(
  "arc-data-grid",
  0,
  [
    ...GRID.map((_, r) => line(`arc-data-grid-r${r}`, 0, COLS.map((_, c) => gridCell(r, c)))),
    line("arc-data-grid-foot", "$arc.space.3", [small("arc-data-grid-sel", "6 celdas · suma 465,30", { width: "fill" }), small("arc-data-grid-hint", "Arrastra el punto para rellenar")], { width: "fill", height: 34, padding: [0, 12], fill: "$arc.surface-muted" }),
  ],
  root("DataGrid", { clip: true, ...card("$arc.radius.control") }),
);

type TreeRow = { name: string; depth: number; kind: "folder" | "file"; open?: boolean; check: "on" | "off" | "mixed"; size: string; date: string };
const TREE: TreeRow[] = [
  { name: "Diseño", depth: 0, kind: "folder", open: true, check: "mixed", size: "48 MB", date: "Hoy" },
  { name: "Marca", depth: 1, kind: "folder", open: false, check: "on", size: "32 MB", date: "Ayer" },
  { name: "portada.fig", depth: 1, kind: "file", check: "off", size: "16 MB", date: "12 oct" },
  { name: "Ingeniería", depth: 0, kind: "folder", open: false, check: "off", size: "120 MB", date: "8 oct" },
  { name: "Presupuesto 2027.xlsx", depth: 0, kind: "file", check: "off", size: "220 KB", date: "2 oct" },
];

const triBox = (id: string, s: TreeRow["check"]): JavNode =>
  line(id, 0, s === "off" ? [] : [icon(`${id}-i`, s === "on" ? "check" : "minus", 12, "$arc.control-glyph")], { name: "Casilla", width: 16, height: 16, justify: "center", radius: 5, ...(s === "off" ? { fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } } : { fill: "$arc.control-on" }) });

const treeRow = (row: TreeRow, i: number): JavNode => {
  const id = `arc-tree-table-r${i}`;
  return line(id, 0, [
    line(`${id}-name`, "$arc.space.2", [
      triBox(`${id}-check`, row.check),
      box(`${id}-indent`, "Sangría", 4 + row.depth * 20, 1),
      row.kind === "folder" ? icon(`${id}-chevron`, row.open ? "chevron-down" : "chevron-right", 14) : box(`${id}-nochevron`, "Hueco", 14, 1),
      icon(`${id}-icon`, row.kind === "folder" ? "folder" : "file", 16, "$arc.text-secondary"),
      t(`${id}-t`, row.name, { maxLines: 1, width: "fill" }),
    ], { width: "fill" }),
    small(`${id}-size`, row.size, { width: 80, textAlign: "right" }),
    small(`${id}-date`, row.date, { width: 80, textAlign: "right" }),
  ], { name: row.name, width: "fill", height: 40, padding: [0, 14], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] }, ...(row.check === "on" ? { fill: "$arc.control-on-tint" } : {}) });
};

const treeTable = col(
  "arc-tree-table",
  0,
  [
    line("arc-tree-table-head", 0, [
      line("arc-tree-table-h-name", 4, [small("arc-tree-table-h-name-t", "Nombre", { fontWeight: "$arc.text.weight.medium" }), icon("arc-tree-table-h-sort", "arrow-up", 12)], { width: "fill" }),
      small("arc-tree-table-h-size", "Tamaño", { width: 80, textAlign: "right", fontWeight: "$arc.text.weight.medium" }),
      small("arc-tree-table-h-date", "Modificado", { width: 80, textAlign: "right", fontWeight: "$arc.text.weight.medium" }),
    ], { width: "fill", height: 36, padding: [0, 14], fill: "$arc.surface-muted" }),
    ...TREE.map(treeRow),
  ],
  root("TreeTable", { width: 520, clip: true, ...card("$arc.radius.control") }),
);

const listItem = (id: string, text: string, meta: string, extra: Partial<JavNode> = {}): JavNode =>
  line(id, "$arc.space.3", [icon(`${id}-grip`, "grip-vertical", 16), t(`${id}-t`, text, { width: "fill" }), small(`${id}-meta`, meta)], { name: text, width: "fill", height: 48, padding: [0, 14, 0, 10], radius: 16, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, ...extra });

const reorderableList = col(
  "arc-reorderable-list",
  6,
  [
    listItem("arc-reorderable-list-i1", "Investigación con clientes", "Semana 1"),
    listItem("arc-reorderable-list-i2", "Prototipo navegable", "Semana 2", { shadow: SHADOW_FLOATING, rotation: -1.5, stroke: { color: "$arc.border-strong", width: 1 } }),
    box("arc-reorderable-list-drop", "Destino", "fill", 48, { radius: 16, fill: "$arc.surface-muted", stroke: { color: "$arc.border-strong", width: 1, style: "dashed" } }),
    listItem("arc-reorderable-list-i3", "Pruebas de usabilidad", "Semana 3"),
    listItem("arc-reorderable-list-i4", "Lanzamiento", "Semana 5"),
  ],
  root("ReorderableList", { width: 340 }),
);

type J = { k?: string; v?: string; kind?: "string" | "number" | "keyword" | "punct"; depth: number; toggle?: "open" | "closed"; active?: boolean };
const JSON_LINES: J[] = [
  { v: "{", kind: "punct", depth: 0, toggle: "open" },
  { k: "id", v: "\"ord_8F2k\"", kind: "string", depth: 1 },
  { k: "total", v: "128.4", kind: "number", depth: 1, active: true },
  { k: "pagado", v: "true", kind: "keyword", depth: 1 },
  { k: "cliente", v: "{ 3 claves }", kind: "punct", depth: 1, toggle: "closed" },
  { k: "lineas", v: "[", kind: "punct", depth: 1, toggle: "open" },
  { v: "{ 4 claves }", kind: "punct", depth: 2, toggle: "closed" },
  { v: "Mostrar 48 más", kind: "punct", depth: 2 },
  { v: "]", kind: "punct", depth: 1 },
  { v: "}", kind: "punct", depth: 0 },
];
const INK = { string: "$arc.code.string", number: "$arc.code.number", keyword: "$arc.code.keyword", punct: "$arc.text-muted" };

const jsonLine = (l: J, i: number): JavNode => {
  const id = `arc-json-viewer-l${i}`;
  return line(id, 4, [
    box(`${id}-indent`, "Sangría", 4 + l.depth * 16, 1),
    l.toggle ? icon(`${id}-toggle`, l.toggle === "open" ? "chevron-down" : "chevron-right", 12) : box(`${id}-notoggle`, "Hueco", 12, 1),
    ...(l.k ? [mono(`${id}-k`, `${l.k}:`, { color: "$arc.code.property" })] : []),
    mono(`${id}-v`, l.v ?? "", { color: l.v === "Mostrar 48 más" ? "$arc.accent-strong" : INK[l.kind ?? "punct"], ...(l.v === "Mostrar 48 más" ? { textDecoration: "underline" } : {}) }),
    ...(l.active ? [box(`${id}-sp`, "Hueco", "fill", 1), small(`${id}-path`, "pedido.total", { fontFamily: "$arc.font.mono" }), iconBtn(`${id}-copy`, "copy", 24)] : []),
  ], { name: l.k ?? l.v ?? "", width: "fill", height: 26, padding: [0, 8, 0, 0], radius: 8, ...(l.active ? { fill: "$arc.surface-muted" } : {}) });
};

const jsonViewer = col(
  "arc-json-viewer",
  "$arc.space.2",
  [
    line("arc-json-viewer-search", "$arc.space.2", [icon("arc-json-viewer-search-i", "search", 14), muted("arc-json-viewer-search-t", "Buscar claves o valores", { width: "fill", fontSize: "$arc.text.size.xs" }), small("arc-json-viewer-size", "2,1 KB")], { width: "fill", height: 34, padding: [0, 10], radius: 12, fill: "$arc.surface-muted" }),
    col("arc-json-viewer-tree", 0, JSON_LINES.map(jsonLine), { width: "fill" }),
  ],
  root("JsonViewer", { width: 380, padding: "$arc.space.3", ...card(20) }),
);

const bubble = (id: string, text: string, mine = false, extra: Partial<JavNode> = {}): JavNode =>
  line(id, 0, [t(`${id}-t`, text, { color: mine ? "$arc.accent-foreground" : "$arc.foreground", width: "fill" })], { name: "Mensaje", width: 240, padding: [8, 12], radius: "$arc.radius.control", ...(mine ? { fill: "$arc.accent" } : { fill: "$arc.surface-muted" }), ...extra });

const chatThread = col(
  "arc-chat-thread",
  "$arc.space.3",
  [
    small("arc-chat-thread-day", "Hoy, 10:24", { width: "fill", textAlign: "center" }),
    line("arc-chat-thread-in", "$arc.space.2", [
      initials("arc-chat-thread-in-av", "LC", 28),
      col("arc-chat-thread-in-msgs", 3, [
        small("arc-chat-thread-in-name", "Lucía"),
        bubble("arc-chat-thread-in-1", "¿Te va bien revisar la portada antes de comer?", false, { radius: ["$arc.radius.control", "$arc.radius.control", "$arc.radius.control", 6] }),
        col("arc-chat-thread-in-2-wrap", 0, [
          bubble("arc-chat-thread-in-2", "Te dejo el enlace en el documento.", false, { radius: [6, "$arc.radius.control", "$arc.radius.control", "$arc.radius.control"], width: "hug" }),
          line("arc-chat-thread-react", 3, [t("arc-chat-thread-react-e", "👍", { fontSize: "$arc.text.size.xs", letterSpacing: 0 }), small("arc-chat-thread-react-n", "1")], { height: 22, padding: [0, 7], radius: "$arc.radius.pill", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING }),
        ], { gap: 2 }),
      ]),
    ], { width: "fill", align: "end" }),
    col("arc-chat-thread-out", 3, [
      bubble("arc-chat-thread-out-1", "Claro, a las 13:00 la vemos.", true, { width: "hug", radius: ["$arc.radius.control", "$arc.radius.control", 6, "$arc.radius.control"] }),
      line("arc-chat-thread-read", 4, [icon("arc-chat-thread-read-i", "check-check", 14, "$arc.accent-strong"), small("arc-chat-thread-read-t", "Leído")]),
    ], { width: "fill", align: "end" }),
    line("arc-chat-thread-typing", 4, [0, 1, 2].map((i) => box(`arc-chat-thread-dot${i}`, "Punto", 6, 6, { radius: 999, fill: "$arc.text-muted", opacity: i === 1 ? 0.6 : 1 })), { height: 30, padding: [0, 12], radius: 15, fill: "$arc.surface-muted" }),
    line("arc-chat-thread-composer", "$arc.space.2", [
      iconBtn("arc-chat-thread-attach", "paperclip", 32),
      muted("arc-chat-thread-placeholder", "Escribe un mensaje…", { width: "fill" }),
      iconBtn("arc-chat-thread-send", "arrow-up", 32, "$arc.background", { radius: 999, fill: "$arc.foreground" }),
    ], { width: "fill", height: 48, padding: [0, 8], radius: "$arc.radius.pill", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
  ],
  root("ChatThread", { width: 380, padding: "$arc.space.4", ...card() }),
);

const tag = (id: string, text: string, x: number): JavNode =>
  line(id, 0, [small(`${id}-t`, text, { color: "#FFFFFF", fontWeight: "$arc.text.weight.medium" })], { x, y: 12, height: 24, padding: [0, 9], radius: "$arc.radius.pill", fill: "rgba(0,0,0,0.45)" });

const imageCompare = {
  id: "arc-image-compare",
  type: "frame" as const,
  layout: "none" as const,
  width: 440,
  height: 260,
  clip: true,
  ...root("ImageCompare", { radius: "$arc.radius.panel" }),
  children: [
    box("arc-image-compare-before", "Antes", 440, 260, { x: 0, y: 0, fill: gradient("$arc.surface-muted", "$arc.border-strong", 160) }),
    {
      id: "arc-image-compare-after-clip",
      type: "frame" as const,
      name: "Después",
      x: 200,
      y: 0,
      width: 240,
      height: 260,
      layout: "none" as const,
      clip: true,
      children: [box("arc-image-compare-after", "Imagen", 440, 260, { x: -200, y: 0, fill: gradient("$arc.gradient-from", "$arc.gradient-to", 160) })],
    },
    box("arc-image-compare-divider", "Divisor", 2, 260, { x: 199, y: 0, fill: "#FFFFFF" }),
    line("arc-image-compare-handle", 0, [icon("arc-image-compare-handle-i", "chevrons-left-right", 16, "$arc.foreground")], { x: 182, y: 112, width: 36, height: 36, justify: "center", radius: 999, fill: "$arc.surface", shadow: SHADOW_RAISED }),
    tag("arc-image-compare-l", "Antes", 12),
    tag("arc-image-compare-r", "Después", 356),
  ],
};

const slide = (id: string, title: string, meta: string, angle: number): JavNode =>
  col(id, "$arc.space.2", [picture(`${id}-img`, 220, 150, "image", angle, { radius: 20 }), medium(`${id}-t`, title), small(`${id}-m`, meta)], { name: title, width: 220 });

const carousel = col(
  "arc-carousel",
  "$arc.space.4",
  [
    line("arc-carousel-head", "$arc.space.2", [medium("arc-carousel-title", "Destinos de otoño", { fontSize: "$arc.text.size.base", width: "fill" }), iconBtn("arc-carousel-prev", "chevron-left", 32, "$arc.text-muted", { radius: 999, stroke: { color: "$arc.border", width: 1 } }), iconBtn("arc-carousel-next", "chevron-right", 32, "$arc.foreground", { radius: 999, stroke: { color: "$arc.border", width: 1 } })], { width: "fill" }),
    {
      id: "arc-carousel-viewport",
      type: "frame",
      name: "Viewport",
      width: "fill",
      height: 206,
      layout: "none",
      clip: true,
      children: [line("arc-carousel-track", "$arc.space.4", [slide("arc-carousel-s1", "Lisboa", "4 noches · desde 320 €", 120), slide("arc-carousel-s2", "Florencia", "3 noches · desde 290 €", 160), slide("arc-carousel-s3", "Oporto", "2 noches · desde 180 €", 200)], { x: 0, y: 0, align: "start" })],
    },
    line("arc-carousel-dots", 6, [box("arc-carousel-d1", "Actual", 18, 6, { radius: 3, fill: "$arc.foreground" }), box("arc-carousel-d2", "Punto", 6, 6, { radius: 3, fill: "$arc.border-strong" }), box("arc-carousel-d3", "Punto", 6, 6, { radius: 3, fill: "$arc.border-strong" })], { width: "fill", justify: "center" }),
  ],
  root("Carousel", { width: 480 }),
);

const deckCard = (id: string, x: number, y: number, rotation: number, extra: Partial<JavNode> = {}): JavNode => box(id, "Tarjeta", 260, 320, { x, y, rotation, radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED, ...extra });

const cardStack = col(
  "arc-card-stack",
  "$arc.space.4",
  [
    {
      id: "arc-card-stack-deck",
      type: "frame",
      name: "Mazo",
      width: 300,
      height: 350,
      layout: "none",
      children: [
        deckCard("arc-card-stack-c3", 20, 22, 6),
        deckCard("arc-card-stack-c2", 20, 14, -4),
        col("arc-card-stack-front", "$arc.space.2", [
          picture("arc-card-stack-front-img", "fill", 200, "armchair", 150, { radius: "$arc.radius.control" }),
          medium("arc-card-stack-front-t", "Sillón Nórdico", { fontSize: "$arc.text.size.base" }),
          small("arc-card-stack-front-m", "Roble y lana · 489 €"),
        ], { x: 20, y: 8, width: 260, height: 320, padding: 10, radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
      ],
    },
    line("arc-card-stack-actions", "$arc.space.3", [
      iconBtn("arc-card-stack-no", "x", 48, "$arc.danger", { radius: 999, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
      iconBtn("arc-card-stack-undo", "undo-2", 36, "$arc.text-secondary", { radius: 999, fill: "$arc.surface-muted" }),
      iconBtn("arc-card-stack-yes", "heart", 48, "$arc.success", { radius: 999, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
    ]),
  ],
  root("CardStack", { align: "center", width: 300 }),
);

export const ARC_FORMS_DATA = { dataGrid, treeTable, reorderableList, jsonViewer, chatThread, imageCompare, carousel, cardStack };
