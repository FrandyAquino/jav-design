/**
 * QA headless (Sprint 7 · P2 de `docs/sprint7-ui-qa.md`): capturas con el editor en un documento OCULTO de verdad.
 *
 *   npx vite build --outDir <dir> && npx tsx scripts/qa-hidden-capture.ts [--dist <dir>] [--out report.json]
 *
 * En hosts reales (Cursor/VS Code con la ventana tapada por otra app) el webview y el iframe del editor quedan con
 * `visibilityState: "hidden"` y el navegador no da `requestAnimationFrame`. html-to-image 1.11 esperaba un frame para
 * cada imagen intermedia: `jav_screenshot` no terminaba nunca y la cola de capturas del editor se quedaba atascada.
 *
 * Aquí la pestaña del editor pasa a segundo plano con otra pestaña activa en la misma ventana (Chrome la oculta él
 * mismo: no se simula nada en la página) y se comprueba: que de verdad está oculta y sin frames; que nodo, nodo con
 * contexto, página, nodo de otra página (escenario) y JPEG terminan; que traen los píxeles del color del nodo; y que
 * son idénticos (píxel a píxel) a las mismas capturas con la pestaña visible. Servidor, documentos y Chrome aislados.
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { blankDocument } from "../src/core/library/starter.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { ROOT, sleep, startSession, type Session } from "./benchmark/harness.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const distDir = resolve(arg("dist") ?? join(ROOT, "dist"));
const out = arg("out");

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  results.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stderr.write(`${ok ? "✔" : "✖"} ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

type Rgb = [number, number, number];
const BLUE: Rgb = [0x33, 0x55, 0xff];
const GREEN: Rgb = [0x22, 0xaa, 0x66];

function fixture(): JavDocument {
  const doc = blankDocument("QA captura oculta");
  const frame = (id: string, x: number, fill: string) => ({ type: "frame", id, name: id, x, y: 0, width: 240, height: 160, fill }) as const;
  const first = doc.pages[0]!;
  first.children = [frame("hc-a", 0, "#3355FF") as never, frame("hc-c", 320, "#3355FF") as never];
  doc.pages.push({ id: "page-hc-2", name: "Otra", children: [frame("hc-b", 0, "#22AA66") as never] } as never);
  return doc;
}

/** PNG de 8 bits RGB/RGBA sin entrelazar (lo que produce el editor) → RGBA. */
function decodePng(buf: Buffer): { width: number; height: number; data: Uint8Array } {
  if (buf.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("no es un PNG");
  let off = 8, width = 0, height = 0, colorType = 0;
  const idat: Buffer[] = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      colorType = body[9]!;
      if (body[8] !== 8 || body[12] !== 0 || (colorType !== 6 && colorType !== 2)) throw new Error("PNG no admitido");
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const px = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp]! : 0, b = prev[i]!, c = i >= bpp ? prev[i - bpp]! : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      line[i] = (line[i]! + [0, a, b, (a + b) >> 1, paeth][filter]!) & 0xff;
    }
    for (let x = 0; x < width; x++) for (let k = 0; k < 4; k++) px[(y * width + x) * 4 + k] = k < bpp ? line[x * bpp + k]! : 255;
    prev = line;
  }
  return { width, height, data: px };
}

/** Fracción de píxeles visibles cercanos a `rgb`. */
function nearFill(png: { data: Uint8Array }, [r, g, b]: Rgb) {
  let visible = 0, near = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    if (png.data[i + 3] === 0) continue;
    visible++;
    if (Math.abs(png.data[i]! - r) <= 8 && Math.abs(png.data[i + 1]! - g) <= 8 && Math.abs(png.data[i + 2]! - b) <= 8) near++;
  }
  return { visible, ratio: visible ? near / visible : 0 };
}

/** `min`: fracción mínima del color del nodo (con contexto 40 el nodo 240×160 ocupa la mitad de 320×240). */
const CASES: { name: string; method: string; params: Record<string, unknown>; fill: Rgb; mime?: string; min?: number }[] = [
  { name: "nodo", method: "screenshot", params: { id: "hc-a", scale: 1 }, fill: BLUE },
  { name: "nodo con contexto", method: "screenshot", params: { id: "hc-a", scale: 1, context: 40 }, fill: BLUE, min: 0.45 },
  { name: "página", method: "screenshot", params: { scale: 0.5 }, fill: BLUE },
  { name: "nodo de otra página (escenario)", method: "screenshot", params: { id: "hc-b", scale: 1 }, fill: GREEN },
  { name: "JPEG", method: "exportImage", params: { id: "hc-c", format: "jpeg", scale: 1 }, fill: BLUE, mime: "image/jpeg" },
];

/** Cada captura con su propio tope: antes de la corrección, la oculta no terminaba (se mide, no se espera sin fin). */
async function captureAll(s: Session, label: string) {
  const shots: Record<string, { data?: string; error?: string; ms: number }> = {};
  for (const c of CASES) {
    const t0 = Date.now();
    try {
      const r = await Promise.race([s.rpc(c.method, c.params), sleep(25_000).then(() => { throw new Error("sin respuesta en 25 s"); })]);
      shots[c.name] = { data: String(r.data), ms: Date.now() - t0 };
    } catch (err) {
      shots[c.name] = { error: err instanceof Error ? err.message : String(err), ms: Date.now() - t0 };
    }
    process.stderr.write(`  · ${label} ${c.name}: ${shots[c.name]!.error ?? "ok"} (${shots[c.name]!.ms} ms)\n`);
  }
  return shots;
}

const s = await startSession({ docs: { qa: fixture() }, distDir, width: 1200, height: 800 });
try {
  await s.open(`try { localStorage.setItem("jav.camera.qa.page-1", JSON.stringify({ x: 40, y: 40, zoom: 1 })); } catch {}`);
  await s.page.evaluate(`document.fonts.ready`);
  await sleep(600);
  check("pestaña del editor visible al empezar", (await s.page.evaluate<string>(`document.visibilityState`)) === "visible");
  const visible = await captureAll(s, "visible");

  // Otra pestaña activa en la misma ventana: Chrome oculta la del editor (sin tocar nada dentro de la página).
  const { targetId } = await s.page.send("Target.createTarget", { url: "about:blank" });
  await s.page.send("Target.activateTarget", { targetId });
  await sleep(500);
  const state = await s.page.evaluate<{ vis: string; frame: boolean }>(`(async () => {
    const frame = await Promise.race([new Promise((r) => requestAnimationFrame(() => r(true))), new Promise((r) => setTimeout(() => r(false), 1500))]);
    return { vis: document.visibilityState, frame };
  })()`);
  check("pestaña del editor oculta de verdad (visibilityState) y sin frames durante 1,5 s", state.vis === "hidden" && !state.frame, state);

  const hidden = await captureAll(s, "oculta");
  for (const c of CASES) {
    const v = visible[c.name]!;
    const h = hidden[c.name]!;
    check(`visible · ${c.name}: termina`, !!v.data, v.error);
    check(`oculta · ${c.name}: termina (antes: sin respuesta)`, !!h.data, { error: h.error, ms: h.ms });
    if (!v.data || !h.data) continue;
    if (c.mime === "image/jpeg") {
      // JPEG: mismo codificador y mismos píxeles de entrada → mismos bytes.
      check(`oculta · ${c.name}: mismos bytes que visible`, v.data === h.data, { visible: v.data.length, oculta: h.data.length });
      continue;
    }
    const pv = decodePng(Buffer.from(v.data, "base64"));
    const ph = decodePng(Buffer.from(h.data, "base64"));
    const fill = nearFill(ph, c.fill);
    check(`oculta · ${c.name}: píxeles del color del nodo`, fill.visible >= 1000 && fill.ratio >= (c.min ?? 0.6), { ...fill, width: ph.width, height: ph.height });
    let diff = 0;
    if (pv.data.length === ph.data.length) for (let i = 0; i < pv.data.length; i++) if (pv.data[i] !== ph.data[i]) diff++;
    check(`oculta · ${c.name}: idéntica a la visible`, pv.width === ph.width && pv.height === ph.height && diff === 0, { visible: [pv.width, pv.height], oculta: [ph.width, ph.height], bytesDistintos: diff });
  }

  // Vuelve a la pestaña del editor: sigue capturando (la cola no quedó atascada).
  await s.page.send("Page.bringToFront");
  await sleep(300);
  const back = await s.rpc("screenshot", { id: "hc-a", scale: 1 }).then(() => true, () => false);
  check("de nuevo visible: la captura sigue funcionando", back);
  check("sin errores de JavaScript", s.page.errors.length === 0, s.page.errors.slice(0, 3));
} finally {
  await s.close();
}

const failed = results.filter((r) => !r.ok);
if (out) await writeFile(resolve(out), JSON.stringify({ at: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results }, null, 2) + "\n");
process.stderr.write(`\n${results.length - failed.length}/${results.length} comprobaciones\n`);
process.exitCode = failed.length ? 1 : 0;
