import assert from "node:assert/strict";
import { test } from "node:test";
import { readFigFile } from "../../../src/core/figma/figArchive.ts";
import { readFigmaClipboard } from "../../../src/core/figma/figClipboard.ts";
import { FIG_CONVERT_LIMITS, figImageUses, figToDocument, figToPasteNode } from "../../../src/core/figma/figConvert.ts";
import type { FigImages } from "../../../src/core/figma/figPaints.ts";
import { parseNodeInput, repairDocument, validateDocument, type NodeInput } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import {
  FigBuilder, figCanvas, figFile, imagePaint, matrix, pasteHtml, pngBytes, sha1Hex, solid,
} from "../../helpers/figFixtures.ts";

/** Extremo a extremo (spec 026 · T3/T5): bytes sintéticos → `readFigFile`/`readFigmaClipboard` → conversión. */

const NOW = "2026-11-01T00:00:00.000Z";
const PNG = pngBytes(4, 3, [255, 0, 0, 255]);
const HASH = sha1Hex(PNG);
const SRC = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;

/** Imágenes de prueba: solo las que hay en el ZIP (como `prepareFigImages`), sin recomprimir. */
function testImages(images: ReadonlyMap<string, Uint8Array>): FigImages {
  return { get: (h) => (images.has(h) ? { src: `data:image/png;base64,${Buffer.from(images.get(h)!).toString("base64")}`, width: 4, height: 3 } : null) };
}

function all(nodes: readonly JavNode[]): JavNode[] {
  const out: JavNode[] = [];
  const visit = (n: JavNode) => {
    out.push(n);
    n.children?.forEach(visit);
  };
  nodes.forEach(visit);
  return out;
}
const docNodes = (doc: JavDocument) => all(doc.pages.flatMap((p) => p.children));

function assertValid(doc: JavDocument): string {
  const json = JSON.stringify(doc);
  validateDocument(JSON.parse(json));
  assert.deepEqual(repairDocument(JSON.parse(json)), []);
  assert.ok(json.length <= FIG_CONVERT_LIMITS.maxDocChars);
  return json;
}

/** Diseño de dos páginas: imagen del ZIP, componente con instancia fiel y otra redimensionada. */
function design() {
  const b = new FigBuilder("Diseño");
  const p1 = b.page("Portada");
  const card = b.add(p1, "FRAME", { name: "Tarjeta", size: { x: 320, y: 200 }, transform: matrix(40, 40), fillPaints: [solid(1, 1, 1)] });
  b.add(card, "RECTANGLE", { name: "Foto", size: { x: 120, y: 90 }, transform: matrix(16, 16), fillPaints: [imagePaint(HASH)] });
  const p2 = b.page("Componentes");
  const symbol = b.add(p2, "SYMBOL", { name: "Botón", size: { x: 120, y: 40 }, transform: matrix(0, 0), fillPaints: [solid(0, 0, 0)], cornerRadius: 8 });
  b.add(symbol, "TEXT", {
    name: "Etiqueta", size: { x: 80, y: 20 }, transform: matrix(20, 10), fillPaints: [solid(1, 1, 1)],
    textData: { characters: "OK" }, fontName: { family: "Inter", style: "Regular", postscript: "" }, fontSize: 14,
  });
  b.add(p2, "INSTANCE", { name: "Botón fiel", size: { x: 120, y: 40 }, transform: matrix(0, 80), symbolData: { symbolID: symbol, symbolOverrides: [] } });
  b.add(p2, "INSTANCE", { name: "Botón ancho", size: { x: 240, y: 40 }, transform: matrix(0, 160), symbolData: { symbolID: symbol, symbolOverrides: [] } });
  return b.message();
}

test("e2e .fig ZIP (esquema deflate, mensaje zstd, PNG): documento válido con imagen, componente e instancias", () => {
  const bytes = figFile(design(), { images: [PNG], fileName: "Diseño", canvas: { schemaCompression: "deflate", messageCompression: "zstd" } });
  const archive = readFigFile(bytes);
  assert.equal(archive.fileName, "Diseño");
  assert.ok(archive.images.has(HASH));
  const uses = figImageUses(archive.message);
  assert.deepEqual([...uses], [[HASH, 1]]);

  const res = figToDocument(archive.message, { name: archive.fileName!, images: testImages(archive.images), now: NOW });
  assertValid(res.doc);
  assert.deepEqual(res.doc.pages.map((p) => p.name), ["Portada", "Componentes"]);
  assert.equal(res.stats.pages, 2);

  const nodes = docNodes(res.doc);
  const image = nodes.find((n) => n.type === "image");
  assert.equal(image?.src, SRC);

  const component = nodes.find((n) => n.reusable === true);
  assert.equal(component?.name, "Botón");
  const instance = nodes.find((n) => n.type === "instance");
  assert.equal(instance?.ref, component!.id);
  assert.equal(instance?.name, "Botón fiel");
  // La redimensionada sale separada (un frame con su contenido), no como instancia.
  const wide = nodes.find((n) => n.name === "Botón ancho")!;
  assert.equal(wide.type, "frame");
  assert.equal(wide.reusable, undefined);
  assert.equal(nodes.filter((n) => n.type === "instance").length, 1);
  assert.ok(res.warnings.some((w) => /separ/i.test(w)), `aviso de separadas en ${JSON.stringify(res.warnings)}`);
});

test("e2e fig-kiwi en bruto (deflate) sin imágenes: marcadores grises con aviso", () => {
  const raw = figCanvas(design(), { messageCompression: "deflate" });
  const archive = readFigFile(raw);
  assert.equal(archive.images.size, 0);
  const res = figToDocument(archive.message, { name: "Antiguo", images: testImages(archive.images), now: NOW });
  assertValid(res.doc);
  const nodes = docNodes(res.doc);
  assert.equal(nodes.filter((n) => n.type === "image").length, 0);
  assert.ok(nodes.some((n) => n.name === "Foto" && n.fill === "#D9D9D9"));
  assert.equal(res.stats.placeholders, 1);
  assert.ok(res.warnings.some((w) => w.includes("marcador")), JSON.stringify(res.warnings));
});

test("e2e pegar: pasteHtml → readFigmaClipboard → figToPasteNode, sin ids, instancias separadas y aviso de imágenes", () => {
  const b = new FigBuilder("Copia");
  const page = b.page("Página 1");
  const symbol = b.add(page, "SYMBOL", { name: "Chip", size: { x: 60, y: 24 }, transform: matrix(0, 0), fillPaints: [solid(0, 0.5, 1)] });
  b.add(page, "INSTANCE", { name: "Chip", size: { x: 60, y: 24 }, transform: matrix(100, 0), symbolData: { symbolID: symbol, symbolOverrides: [] } });
  b.add(page, "RECTANGLE", { name: "Foto", size: { x: 40, y: 40 }, transform: matrix(0, 60), fillPaints: [imagePaint(HASH)] });

  const clip = readFigmaClipboard(pasteHtml(b.message()));
  assert.ok(clip);
  const res = figToPasteNode(clip.message, { x: 500, y: 300 });
  const parsed = parseNodeInput(res.node);
  assert.equal(parsed.type, "group");
  assert.deepEqual({ x: res.node.x, y: res.node.y }, { x: 500, y: 300 });
  const flat: NodeInput[] = [];
  const visit = (n: NodeInput) => {
    flat.push(n);
    n.children?.forEach(visit);
  };
  visit(res.node);
  assert.ok(flat.every((n) => n.id === undefined), "sin ids: los pone el editor");
  assert.ok(flat.every((n) => n.type !== "instance" && !n.reusable), "todo separado al pegar");
  assert.equal(res.nodes, flat.length);
  assert.ok(res.warnings.some((w) => w.startsWith("Las imágenes no vienen en el portapapeles de Figma")), JSON.stringify(res.warnings));
});

test("e2e nombres y textos hostiles: nombres de una línea ≤ 60 y texto como dato", () => {
  // Sin NUL: las cadenas Kiwi terminan en 0 (un NUL dentro no se puede ni codificar).
  const evil = `<script>alert(1)</script>\n\u2028línea\u0007\r\t${"x".repeat(200)}`;
  const b = new FigBuilder(evil);
  const page = b.page(evil);
  const frame = b.add(page, "FRAME", { name: evil, size: { x: 100, y: 100 }, transform: matrix(0, 0) });
  b.add(frame, "TEXT", {
    name: evil, size: { x: 80, y: 20 }, transform: matrix(0, 0), fillPaints: [solid(0, 0, 0)],
    textData: { characters: "<img src=x onerror=alert(1)>" }, fontName: { family: "Inter", style: "Regular", postscript: "" }, fontSize: 12,
  });
  const archive = readFigFile(figFile(b.message(), { fileName: evil }));
  const res = figToDocument(archive.message, { name: archive.fileName ?? "x", images: testImages(archive.images), now: NOW });
  assertValid(res.doc);
  const names = [res.doc.name, ...res.doc.pages.map((p) => p.name), ...docNodes(res.doc).map((n) => n.name ?? "")];
  for (const name of names) {
    assert.ok(!/[\u0000-\u001f\u2028\u2029]/.test(name), `nombre en una línea: ${JSON.stringify(name)}`);
  }
  for (const n of docNodes(res.doc)) assert.ok((n.name ?? "").length <= 60, `≤ 60: ${n.name}`);
  const text = docNodes(res.doc).find((n) => n.type === "text")!;
  assert.equal(text.text, "<img src=x onerror=alert(1)>");

  const paste = figToPasteNode(readFigmaClipboard(pasteHtml(b.message()))!.message, { x: 0, y: 0 });
  parseNodeInput(paste.node);
  const visit = (n: NodeInput) => {
    assert.ok(!/[\u0000-\u001f\u2028\u2029]/.test(n.name ?? "") && (n.name ?? "").length <= 60);
    n.children?.forEach(visit);
  };
  visit(paste.node);
});
