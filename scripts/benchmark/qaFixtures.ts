/** Documento de casos de geometría para el QA del culling (Sprint 7 · requisito 8). Determinista. */
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { benchmarkDocument } from "./fixtures.ts";

/** Casos de geometría alrededor del origen, con un relleno lejano que el culling debe quitar. */
export function casesDocument(): JavDocument {
  const doc = benchmarkDocument(1000);
  const far = doc.pages[0]!.children.slice(1).map((n) => ({ ...n, x: (n.x ?? 0) + 20_000, y: (n.y ?? 0) + 20_000 }));
  const cases: JavNode[] = [
    { id: "qa-scroll-clip", type: "frame", name: "Scroll bajo recorte", x: 100, y: 400, width: 200, height: 150, clip: true, children: [
      { id: "qa-scroll-inner", type: "frame", width: 180, height: 130, overflow: "scroll-y", children: [
        { id: "qa-scroll-content", type: "rect", width: 160, height: 600, fill: "#F59E0B" },
      ] },
      // Depende de un componente: editarlo invalida la medida de la raíz (RC3), que debe seguir conservando el scroll.
      { id: "qa-scroll-inst", type: "instance", name: "Instancia en el scroll", ref: "bench-card", x: 20, y: 132 } as JavNode,
    ] },
    // Caja fuera de la vista, hijo que pinta en ella (sin recorte).
    { id: "qa-overflow", type: "frame", name: "Sobresale", x: -5000, y: -5000, width: 100, height: 100, fill: "#334155",
      children: [{ id: "qa-overflow-child", type: "rect", name: "Hijo lejano", x: 5100, y: 5100, width: 120, height: 80, fill: "#F97316" }] },
    // Sombra desplazada que cae en la vista.
    { id: "qa-shadow", type: "rect", name: "Sombra", x: -2600, y: 300, width: 100, height: 100, fill: "#0EA5E9", shadow: { x: 2900, y: 0, blur: 0, spread: 0, color: "#22C55E" } },
    // Sin girar estaría arriba, fuera; girada 90° cruza la vista en vertical.
    { id: "qa-rot", type: "frame", name: "Girado", x: 500 - 3400, y: -3200 - 10, width: 6800, height: 20, rotation: 90, fill: "#A855F7", children: [] },
    // Grupo con un hijo lejano y otro en la vista.
    { id: "qa-group", type: "group", name: "Grupo", x: -4000, y: 0, children: [
      { id: "qa-group-a", type: "rect", name: "A", x: 0, y: 0, width: 50, height: 50, fill: "#EF4444" },
      { id: "qa-group-b", type: "rect", name: "B", x: 4700, y: 500, width: 90, height: 60, fill: "#10B981" },
    ] } as JavNode,
    // Auto layout con hug: su ancho solo lo sabe el navegador (texto largo).
    { id: "qa-hug", type: "frame", name: "Hug", x: -3000, y: 650, layout: "horizontal", padding: 8, width: "hug", height: "hug", fill: "#1E293B",
      children: [{ id: "qa-hug-text", type: "text", name: "Largo", text: "Texto largo ".repeat(60), fontSize: 20, color: "#F8FAFC" }] },
    // Instancia de un componente que vive lejos.
    { id: "qa-inst", type: "instance", name: "Instancia", ref: "bench-card", x: 300, y: 100 } as JavNode,
    // Rejilla de raíces lejanas con nombre fijo para buscarlas.
    { id: "qa-far", type: "frame", name: "Raíz lejana", x: 12_000, y: 12_000, width: 200, height: 200, fill: "#64748B", children: [] },
  ];
  doc.pages[0]!.children = [doc.pages[0]!.children[0]!, ...cases, ...far];
  return doc;
}


/** PNG de 2×2 (rojo, verde, azul, blanco) para el caso de imagen; sin red. */
const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwPCfgYGBgYGBgQEAHvEC/l8aD9wAAAAASUVORK5CYII=";

/**
 * Escena rica para comparar la captura por tramos con la de una sola pasada (exportación grande, Sprint 7):
 * raíces que se solapan en orden z, sombras que caen sobre otras raíces, giros y volteos, hijos que sobresalen,
 * textos, imagen, vector, instancias y, en medio, una raíz con `blendMode` y otra con `backdropBlur` sobre las
 * anteriores (las fronteras de tramo no pueden caer antes de ellas). Determinista.
 */
export function richExportDocument(): JavDocument {
  const doc = benchmarkDocument(400);
  const base = doc.pages[0]!.children;
  const overlap: JavNode[] = [
    { id: "rx-shadow", type: "rect", name: "Sombra encima", x: 150, y: 150, width: 300, height: 120, fill: "#0EA5E9", radius: 16,
      // Lista de sombras: forma de `PaintProps`, que `NodeProps` aún no declara (ver types.ts).
      shadow: [{ x: 40, y: 60, blur: 30, spread: 6, color: "#22C55EAA" }, { x: -30, y: -20, blur: 0, spread: 2, color: "#F43F5E" }] } as unknown as JavNode,
    { id: "rx-rot", type: "frame", name: "Girado", x: 300, y: 80, width: 420, height: 160, rotation: 33, flipX: true, fill: "#A855F7CC",
      stroke: { color: "#FDE68A", width: 6, align: "outside" }, children: [
        { id: "rx-rot-text", type: "text", name: "Texto girado", x: 16, y: 16, text: "Giro y volteo · Ñandú", fontSize: 28, fontWeight: 700, color: "#FFFFFF" },
        { id: "rx-rot-out", type: "rect", name: "Sobresale", x: 380, y: 120, width: 140, height: 90, fill: "#F97316" },
      ] },
    { id: "rx-img", type: "image", name: "Imagen", x: 520, y: 300, width: 160, height: 160, src: TINY_PNG, fit: "cover", radius: 24 } as JavNode,
    { id: "rx-path", type: "path", name: "Vector", x: 60, y: 420, width: 200, height: 120, viewBox: [0, 0, 100, 60], fill: "#FACC15",
      stroke: { color: "#1E293B", width: 3 }, paths: [{ closed: true, points: [{ x: 0, y: 60 }, { x: 50, y: 0, in: [-20, 10], out: [20, 10] }, { x: 100, y: 60 }] }] } as JavNode,
    { id: "rx-inst", type: "instance", name: "Instancia", ref: "bench-card", x: 260, y: 360, rotation: -12 } as JavNode,
  ];
  const blending: JavNode[] = [
    { id: "rx-blend", type: "rect", name: "Fusión", x: 200, y: 200, width: 400, height: 260, fill: "#FF00FF", blendMode: "multiply", radius: 40 } as JavNode,
    { id: "rx-glass", type: "frame", name: "Vidrio", x: 120, y: 260, width: 360, height: 200, fill: "#FFFFFF33", backdropBlur: 12, radius: 20,
      children: [{ id: "rx-glass-text", type: "text", name: "Vidrio", x: 20, y: 20, text: "Backdrop blur", fontSize: 24, color: "#0F172A" }] } as JavNode,
  ];
  const later: JavNode[] = [
    { id: "rx-late", type: "ellipse", name: "Encima de todo", x: 420, y: 140, width: 180, height: 180, fill: "#10B981",
      shadow: { x: 0, y: 0, blur: 50, spread: 20, color: "#000000AA" } } as JavNode,
    { id: "rx-group", type: "group", name: "Grupo lejano", x: 900, y: -300, children: [
      { id: "rx-group-a", type: "rect", name: "A", x: 0, y: 0, width: 80, height: 80, fill: "#EF4444" },
      { id: "rx-group-b", type: "text", name: "B", x: -700, y: 900, text: "Hijo lejano del grupo", fontSize: 18, color: "#F8FAFC" },
    ] } as JavNode,
    // Frame con scroll para `expand` (docs/perf/S1-CAPTURE.md): el contenido mide más que la caja.
    { id: "rx-scroll", type: "frame", name: "Con scroll", x: 1500, y: -450, width: 240, height: 140, fill: "#334155", overflow: "scroll-y", layout: "vertical", gap: 8, padding: 12,
      children: Array.from({ length: 8 }, (_, i) => ({ id: `rx-scroll-${i}`, type: "text", name: `Línea ${i}`, text: `Línea desplegada ${i}`, fontSize: 16, color: "#F8FAFC" }) as JavNode) } as JavNode,
  ];
  // Lámina de fondo sin girar que encierra todo: la región de la página es entera (2800 × 1700) y la captura de una
  // pasada y la de tramos tienen la misma geometría de salida.
  const sheet: JavNode = { id: "rx-sheet", type: "frame", name: "Lámina", x: -600, y: -500, width: 2800, height: 1700, fill: "#1B1B24", children: [] };
  // Orden z: lámina, solapes, rejilla, fusión y vidrio en medio, más rejilla y lo que va encima al final.
  const mid = Math.floor(base.length / 2);
  doc.pages[0]!.children = [sheet, base[0]!, ...overlap, ...base.slice(1, mid), ...blending, ...base.slice(mid), ...later];
  return doc;
}
