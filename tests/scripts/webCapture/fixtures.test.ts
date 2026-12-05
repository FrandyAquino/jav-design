// Fixtures de captura web (spec 066 · F0-T1): solo lee archivos; sin navegador ni red.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isWebDevice, type WebDevice } from "../../../src/core/web/devices.ts";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../../fixtures/web-capture");
const CANARY = "CANARIO-066";
const MAX_BYTES = 64 * 1024;
const EXPECTED = [
  "dialogo",
  "popover",
  "shadow",
  "pseudo",
  "grid",
  "transform",
  "tabla",
  "formulario",
  "fuente-propia",
  "estado-vivo",
] as const;
/** Fixtures solo de la captura en vivo (spec 066 · F2-T14): `liveOnly`, fuera de `check-web-capture.ts`. */
const LIVE_ONLY = ["sesion-imagen"] as const;
const ENTRY_KEYS = new Set(["file", "device", "query", "regions", "target", "canary", "secrets", "font", "liveOnly"]);
const REGION_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface FixtureEntry {
  file: string;
  device: WebDevice;
  query?: string;
  regions: string[];
  target: string[];
  canary: true;
  /** Valores secretos sembrados (contraseña, `-webkit-text-security`) que nunca deben salir de la captura. */
  secrets?: string[];
  /** Fuente propia servida por el servidor de fixtures, ruta relativa a la página. */
  font?: { family: string; path: string; source: string };
  /** Solo captura en vivo: necesita la sesión (cookies) del navegador. */
  liveOnly?: true;
}

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function parseEntry(name: string, raw: unknown): FixtureEntry {
  assert.ok(raw !== null && typeof raw === "object" && !Array.isArray(raw), `${name}: entrada no es un objeto`);
  const entry = raw as Record<string, unknown>;
  for (const key of Object.keys(entry)) assert.ok(ENTRY_KEYS.has(key), `${name}: clave desconocida «${key}»`);
  assert.equal(entry.file, `${name}.html`, `${name}: file`);
  assert.ok(isWebDevice(entry.device), `${name}: device inválido`);
  if (entry.query !== undefined) {
    assert.ok(typeof entry.query === "string" && /^\?[a-z0-9=&-]+$/.test(entry.query), `${name}: query inválida`);
  }
  assert.ok(isStringList(entry.regions), `${name}: regions`);
  assert.ok(isStringList(entry.target), `${name}: target`);
  assert.equal(entry.canary, true, `${name}: canary`);
  if (entry.secrets !== undefined) assert.ok(isStringList(entry.secrets), `${name}: secrets`);
  if (entry.liveOnly !== undefined) assert.equal(entry.liveOnly, true, `${name}: liveOnly solo puede ser true`);
  if (entry.font !== undefined) {
    const font = entry.font as Record<string, unknown>;
    assert.ok(typeof font.family === "string" && typeof font.path === "string" && typeof font.source === "string");
  }
  return entry as unknown as FixtureEntry;
}

function loadManifest(): Map<string, FixtureEntry> {
  const raw: unknown = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8"));
  assert.ok(raw !== null && typeof raw === "object" && !Array.isArray(raw), "el manifiesto es un objeto por fixture");
  const out = new Map<string, FixtureEntry>();
  for (const [name, entry] of Object.entries(raw)) out.set(name, parseEntry(name, entry));
  return out;
}

const manifest = loadManifest();
const html = (entry: FixtureEntry): string => readFileSync(join(DIR, entry.file), "utf8");
const declaredRegions = (source: string): string[] =>
  [...source.matchAll(/data-capture-region="([^"]*)"/g)].map((match) => match[1]);

test("el manifiesto declara exactamente los diez fixtures de la fase 0 (más los `liveOnly` de la fase 2)", () => {
  assert.deepEqual([...manifest.keys()].filter((k) => !manifest.get(k)?.liveOnly).sort(), [...EXPECTED].sort());
  assert.deepEqual([...manifest.keys()].filter((k) => manifest.get(k)?.liveOnly).sort(), [...LIVE_ONLY].sort());
});

test("cada fixture existe, pesa ≤ 64 KB y es HTML completo con su script de estado vivo", () => {
  for (const [name, entry] of manifest) {
    const path = join(DIR, entry.file);
    assert.ok(existsSync(path), `${name}: falta ${entry.file}`);
    assert.ok(statSync(path).size <= MAX_BYTES, `${name}: pesa más de 64 KB`);
    const source = html(entry);
    assert.match(source, /^<!doctype html>/i, `${name}: doctype`);
    assert.match(source, /<meta charset="utf-8">/, `${name}: charset`);
    assert.match(source, /<script>[\s\S]*captureReady[\s\S]*<\/script>/, `${name}: script de estado vivo`);
  }
});

test("ningún fixture contiene URLs absolutas ni recursos externos", () => {
  const forbidden: [string, RegExp][] = [
    ["esquema://", /\b[a-z][a-z0-9+.-]*:\/\//i],
    ["URL sin esquema", /(?:src|href|action|poster|srcset)\s*=\s*["']?\s*\/\//i],
    ["url() sin esquema", /url\(\s*["']?\s*\/\//i],
    ["@import", /@import\b/i],
    ["<script src>", /<script\b[^>]*\bsrc\s*=/i],
    ["<link>", /<link\b/i],
    ["<iframe>", /<iframe\b/i],
    ["red desde el script", /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b/],
    ["data: o javascript:", /\b(?:data|javascript):/i],
  ];
  for (const [name, entry] of manifest) {
    const source = html(entry);
    for (const [label, pattern] of forbidden) assert.doesNotMatch(source, pattern, `${name}: ${label}`);
  }
});

test("cada fixture tiene ≥ 2 regiones, todas declaradas en el HTML y únicas, y targets ⊂ regions", () => {
  for (const [name, entry] of manifest) {
    assert.ok(entry.regions.length >= 2, `${name}: menos de dos regiones`);
    assert.equal(new Set(entry.regions).size, entry.regions.length, `${name}: regiones repetidas`);
    for (const region of entry.regions) assert.match(region, REGION_RE, `${name}: nombre de región «${region}»`);
    const inHtml = declaredRegions(html(entry));
    assert.equal(new Set(inHtml).size, inHtml.length, `${name}: región repetida en el HTML`);
    assert.deepEqual([...inHtml].sort(), [...entry.regions].sort(), `${name}: regiones del HTML ≠ manifiesto`);
    for (const region of entry.target) assert.ok(entry.regions.includes(region), `${name}: target «${region}» fuera de regions`);
  }
});

test("las regiones que la fase 0 nombra como huecos de v1 tienen target", () => {
  for (const name of ["formulario", "shadow", "pseudo", "transform", "estado-vivo"]) {
    assert.ok((manifest.get(name)?.target.length ?? 0) > 0, `${name}: sin target`);
  }
});

test("el canario está en un texto de cada fixture", () => {
  for (const [name, entry] of manifest) {
    const source = html(entry);
    assert.ok(source.includes(CANARY), `${name}: sin canario`);
    // Fuera de <script>, <style> y atributos: el canario está en el contenido visible de la página.
    const body = source
      .replace(/<script\b[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ");
    assert.ok(body.includes(CANARY), `${name}: el canario no está en un texto visible`);
  }
});

test("formulario siembra la contraseña y el campo enmascarado con el canario, solo por propiedades", () => {
  const entry = manifest.get("formulario");
  assert.ok(entry);
  const source = html(entry);
  assert.deepEqual(entry.secrets, ["CANARIO-066-CLAVE", "CANARIO-066-PIN"]);
  assert.match(source, /<input id="clave" type="password"/);
  assert.match(source, /-webkit-text-security:\s*disc/);
  assert.match(source, /<input id="pin" class="pin"/);
  for (const secret of entry.secrets ?? []) {
    assert.ok(secret.includes(CANARY));
    // Sembrado solo como `.value` desde el script: nunca en atributos ni en texto.
    const occurrences = source.split(secret).length - 1;
    assert.equal(occurrences, 1, `${secret}: debe aparecer una sola vez`);
    assert.match(source, new RegExp(`\\.value = "${secret}";`));
  }
});

test("fuente-propia declara «Propia Fixture» con la ruta relativa del manifiesto", () => {
  const entry = manifest.get("fuente-propia");
  assert.ok(entry?.font);
  assert.equal(entry.font.family, "Propia Fixture");
  assert.match(entry.font.path, /^[a-z0-9-]+(?:\/[a-z0-9-]+)*\.woff2$/);
  const source = html(entry);
  assert.ok(source.includes(`font-family: "Propia Fixture"; src: url("${entry.font.path}")`));
  assert.match(source, /\.propia \{ font-family: "Propia Fixture", sans-serif; \}/);
  for (const [name, other] of manifest) {
    if (name === "fuente-propia") continue;
    assert.doesNotMatch(html(other), /Propia Fixture|fonts\/propia/, `${name}: «Propia Fixture» es solo de fuente-propia`);
  }
});

const INTER_FACE =
  '@font-face { font-family: "Inter"; src: url("fonts/inter.woff2") format("woff2"); font-weight: 100 900; font-style: normal; font-display: block; }';

test("fuentes deterministas (D14): solo Inter servida por el servidor de fixtures y «Propia Fixture», nunca del sistema", () => {
  for (const [name, entry] of manifest) {
    const source = html(entry);
    assert.doesNotMatch(source, /system-ui|-apple-system|BlinkMacSystemFont|Segoe UI|Roboto|Helvetica|Arial/i, `${name}: fuente del sistema`);
    assert.ok(source.includes(INTER_FACE), `${name}: falta la @font-face de Inter`);
    assert.match(source, /body \{ font: \d+px\/[\d.]+ Inter, sans-serif;/, `${name}: el cuerpo no usa Inter`);
    // Los controles no heredan la fuente por defecto del navegador (la del sistema).
    assert.ok(source.includes("button, input, select, textarea { font-family: inherit; }"), `${name}: controles sin heredar Inter`);
    // Toda familia nombrada es Inter, «Propia Fixture», `inherit` o la genérica final `sans-serif`.
    const families = [...source.matchAll(/font-family:\s*([^;}]+)/g)].flatMap((m) => m[1]!.split(",").map((f) => f.trim().replace(/^"|"$/g, "")));
    for (const family of families) assert.ok(["Inter", "Propia Fixture", "inherit", "sans-serif"].includes(family), `${name}: familia «${family}»`);
    // Solo se marca listo después de cargar Inter: nunca se captura con la fuente de reserva.
    const script = source.slice(source.lastIndexOf("<script>"));
    const load = script.indexOf(`document.fonts.load('400 14px "Inter"')`);
    assert.ok(load !== -1, `${name}: no carga Inter antes de marcarse listo`);
    assert.ok(script.indexOf("captureReady") > load, `${name}: data-capture-ready no espera a Inter`);
  }
});

test("tabla lee ?filas=N con 2000 por defecto y el manifiesto usa el valor por defecto", () => {
  const entry = manifest.get("tabla");
  assert.ok(entry);
  assert.equal(entry.query, "?filas=2000");
  const source = html(entry);
  assert.match(source, /new URLSearchParams\(location\.search\)\.get\("filas"\)/);
  assert.match(source, /: 2000;/);
  assert.equal((source.match(/<th>/g) ?? []).length, 7, "siete columnas");
});

test("estado-vivo aplica los estados de la investigación § 3.2", () => {
  const entry = manifest.get("estado-vivo");
  assert.ok(entry);
  const source = html(entry);
  for (const needle of [
    "window.scrollTo(0, 500)",
    "scrollTop = 180",
    ".showModal()",
    ".showPopover()",
    "attachShadow({ mode: \"open\" })",
    "getContext(\"2d\")",
    "::before",
    "selectedIndex = 2",
    ".checked = true",
    "document.body.appendChild(portal)",
  ]) {
    assert.ok(source.includes(needle), `estado-vivo: falta ${needle}`);
  }
});

test("sesion-imagen (F2-T14): liveOnly, cookie puesta por la propia página y foto pedida solo después", async () => {
  const entry = manifest.get("sesion-imagen");
  assert.ok(entry);
  assert.equal(entry.liveOnly, true);
  const { FIXTURE_SESSION } = await import("../../../scripts/web-capture/fixtureServer.ts");
  const source = html(entry);
  const script = source.slice(source.lastIndexOf("<script>"));
  const cookieAt = script.indexOf(`document.cookie = COOKIE + "; Max-Age=`);
  const srcAt = script.indexOf(`foto.src = "${FIXTURE_SESSION.path}"`);
  assert.ok(script.includes(`var COOKIE = "${FIXTURE_SESSION.cookie}=${FIXTURE_SESSION.value}";`), "la cookie es la que espera el servidor");
  assert.ok(cookieAt !== -1 && srcAt !== -1 && cookieAt < srcAt, "la foto se pide después de poner la cookie");
  // Persistente (Max-Age): sobrevive a cerrar el navegador solo si el perfil se conserva.
  assert.match(script, /Max-Age=\d+; Path=\/; SameSite=Lax/);
  // La foto no está en el HTML (sin `src` en la etiqueta): solo la pide el script, con la cookie ya puesta.
  assert.match(source, /<img class="foto" id="foto" alt="[^"]+" width="300" height="300">/);
  // El secreto solo entra como `.value` (C2) y el canario común está en un texto visible.
  for (const secret of entry.secrets ?? []) {
    assert.ok(secret.includes(CANARY));
    assert.equal(source.split(secret).length - 1, 1, `${secret}: una sola vez`);
    assert.match(source, new RegExp(`\\.value = "${secret}";`));
  }
});

test("solo los fixtures `liveOnly` usan cookies", () => {
  for (const [name, entry] of manifest) {
    if (entry.liveOnly) continue;
    assert.doesNotMatch(html(entry), /document\.cookie/, `${name}: cookies solo en fixtures liveOnly`);
  }
});

test("parseFixtureManifest lee `liveOnly` y check-web-capture salta esos fixtures", async () => {
  const { parseFixtureManifest } = await import("../../../scripts/web-capture/runner.ts");
  const parsed = parseFixtureManifest(JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8")));
  assert.deepEqual(parsed.filter((f) => f.liveOnly).map((f) => f.name), [...LIVE_ONLY]);
  assert.ok(parsed.filter((f) => !f.liveOnly).every((f) => !("liveOnly" in f)), "sin `liveOnly` no aparece la clave");
  const check = readFileSync(join(DIR, "../../../scripts/check-web-capture.ts"), "utf8");
  assert.match(check, /parseFixtureManifest\(rawManifest\)\.filter\(\(f\) => !f\.liveOnly\)/);
});
