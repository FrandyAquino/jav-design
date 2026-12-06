import assert from "node:assert/strict";
import { test } from "node:test";
import { DESKTOP_CAPTURE_LIMITS } from "../../../src/core/editorProtocol.ts";
import { normalizeUrlInput } from "../../../src/core/web/urlPolicy.ts";
import {
  addressIntent,
  CAPTURE_SEARCH_ENGINES,
  CAPTURE_SEARCH_LIMITS,
  cleanQuery,
  historyEntryOf,
  historyListOf,
  historySuggestions,
  historyVisitLabel,
  historyVisitOf,
  isSearchResultsPage,
  searchUrl,
  type CaptureHistoryEntry,
  type CaptureSearchEngine,
} from "../../../src/core/web/captureSearch.ts";

test("addressIntent: direcciones (esquema, nombre con punto, localhost, IP, IPv6, puerto, IDN)", () => {
  const cases: [string, string][] = [
    ["https://ejemplo.com/a?b=1", "https://ejemplo.com/a?b=1"],
    ["ejemplo.com", "https://ejemplo.com/"],
    ["  ejemplo.com/ruta  ", "https://ejemplo.com/ruta"],
    ["sub.ejemplo.co.uk:8443/x", "https://sub.ejemplo.co.uk:8443/x"],
    ["localhost:3000", "http://localhost:3000/"],
    ["127.0.0.1:8080/app", "http://127.0.0.1:8080/app"],
    ["[::1]:5000", "http://[::1]:5000/"],
    ["español.es", "https://xn--espaol-zwa.es/"],
    ["HTTP://Ejemplo.COM", "http://ejemplo.com/"],
  ];
  for (const [raw, url] of cases) assert.deepEqual(addressIntent(raw), { kind: "url", url }, raw);
});

test("addressIntent: texto que se busca (espacios, una palabra, esquemas peligrosos como texto)", () => {
  const cases: [string, string][] = [
    ["recetas de pan", "recetas de pan"],
    ["react", "react"],
    ["hola.", "hola."],
    ["1.5", "1.5"],
    ["javascript:alert(1)", "javascript:alert(1)"],
    ["data:text/html,<script>x</script>", "data:text/html,<script>x</script>"],
    ["file:///etc/passwd", "file:///etc/passwd"],
    ["about:blank", "about:blank"],
    ["mailto:a@b.c", "mailto:a@b.c"],
    ["https://ejemplo.com con espacio", "https://ejemplo.com con espacio"],
    ["chrome://settings", "chrome://settings"],
  ];
  for (const [raw, query] of cases) assert.deepEqual(addressIntent(raw), { kind: "search", query }, raw);
});

test("addressIntent: vacío, solo espacios, controles o no-cadena", () => {
  assert.deepEqual(addressIntent(""), { kind: "empty" });
  assert.deepEqual(addressIntent("   \t "), { kind: "empty" });
  assert.deepEqual(addressIntent(42), { kind: "empty" });
  assert.deepEqual(addressIntent(null), { kind: "empty" });
  // Un control dentro (salto de línea, NUL, bidi) no es nunca una dirección: se busca limpio en una línea.
  assert.deepEqual(addressIntent("ejemplo.com\nevil.com"), { kind: "search", query: "ejemplo.com evil.com" });
  assert.deepEqual(addressIntent("a\u0000b"), { kind: "search", query: "a b" });
  assert.deepEqual(addressIntent("x‮y.com"), { kind: "search", query: "x y.com" });
});

test("searchUrl: origen fijo por buscador y el texto solo como parámetro codificado", () => {
  const expected: Record<CaptureSearchEngine, string> = {
    duckduckgo: "https://duckduckgo.com/?q=",
    google: "https://www.google.com/search?q=",
    bing: "https://www.bing.com/search?q=",
    brave: "https://search.brave.com/search?q=",
  };
  for (const engine of CAPTURE_SEARCH_ENGINES) {
    const url = searchUrl(engine, "a&b=c#frag ?x/../y");
    assert.ok(url?.startsWith(expected[engine]), engine);
    const parsed = new URL(url!);
    assert.equal(parsed.hash, "");
    assert.deepEqual([...parsed.searchParams.keys()], ["q"]);
    assert.equal(parsed.searchParams.get("q"), "a&b=c#frag ?x/../y");
  }
});

test("searchUrl: texto hostil (saltos, controles, demasiado largo) y buscador desconocido", () => {
  assert.equal(searchUrl("duckduckgo", ""), null);
  assert.equal(searchUrl("duckduckgo", "  \n "), null);
  assert.equal(new URL(searchUrl("duckduckgo", "uno\r\ndos tres")!).searchParams.get("q"), "uno dos tres");
  const long = searchUrl("duckduckgo", "x".repeat(10_000))!;
  assert.equal(new URL(long).searchParams.get("q")!.length, CAPTURE_SEARCH_LIMITS.queryChars);
  // Un valor fuera de la lista (de un archivo manipulado) cae al buscador por defecto, nunca a otro origen.
  assert.ok(searchUrl("https://evil.example/?q=" as CaptureSearchEngine, "hola")!.startsWith("https://duckduckgo.com/?"));
  assert.equal(searchUrl("__proto__" as CaptureSearchEngine, "hola")!.startsWith("https://duckduckgo.com/"), true);
});

test("cleanQuery: una línea, sin controles y con tope", () => {
  assert.equal(cleanQuery("  a   b\tc "), "a b c");
  assert.equal(cleanQuery({}), "");
  assert.equal(cleanQuery("​"), "");
});

test("historyVisitOf: origen + ruta de http(s), sin query, fragmento ni credenciales", () => {
  assert.equal(historyVisitOf("https://ejemplo.com/a/b?token=secreto#x"), "https://ejemplo.com/a/b");
  assert.equal(historyVisitOf("http://localhost:3000/"), "http://localhost:3000/");
  assert.equal(historyVisitOf("https://user:pass@ejemplo.com/"), null);
  assert.equal(historyVisitOf("jav-local://token/index.html"), null);
  assert.equal(historyVisitOf("about:blank"), null);
  assert.equal(historyVisitOf("javascript:alert(1)"), null);
  assert.equal(historyVisitOf(`https://e.com/${"a".repeat(600)}`), null);
  assert.equal(historyVisitOf(null), null);
});

test("historyEntryOf / historyListOf: forma exacta, sin repetir ids y con tope", () => {
  const ok: CaptureHistoryEntry = { id: "a1b2c3d4e5f60718", kind: "visit", text: "https://e.com/x", at: 1 };
  assert.deepEqual(historyEntryOf(ok), ok);
  assert.deepEqual(historyEntryOf({ ...ok, kind: "search", text: "hola" }), { ...ok, kind: "search", text: "hola" });
  for (const bad of [
    { ...ok, id: "ZZ" },
    { ...ok, id: "../../x" },
    { ...ok, kind: "otra" },
    { ...ok, at: -1 },
    { ...ok, at: 1.5 },
    { ...ok, text: "https://e.com/x?token=1" },
    { ...ok, text: "javascript:alert(1)" },
    { ...ok, kind: "search", text: "con\nsalto" },
    { ...ok, kind: "search", text: "" },
    [ok],
    null,
  ]) assert.equal(historyEntryOf(bad), null, JSON.stringify(bad));
  const many = Array.from({ length: 500 }, (_, i) => ({ ...ok, id: i.toString(16).padStart(8, "0") }));
  assert.equal(historyListOf([...many, ok, ok]).length, CAPTURE_SEARCH_LIMITS.historyEntries);
  assert.equal(historyListOf([ok, ok]).length, 1);
  assert.deepEqual(historyListOf("no"), []);
});

test("historySuggestions: contiene lo escrito sin tildes ni mayúsculas; primero los que empiezan; sin repetidos", () => {
  const e = (id: string, kind: "visit" | "search", text: string, at: number): CaptureHistoryEntry => ({ id, kind, text, at });
  const entries = [
    e("00000001", "search", "Canción de cuna", 5),
    e("00000002", "visit", "https://cancionero.es/", 4),
    e("00000003", "search", "mi cancion", 6),
    e("00000004", "search", "otra cosa", 7),
    e("00000005", "search", "mi cancion", 1),
  ];
  const out = historySuggestions(entries, "CANCION");
  assert.deepEqual(out.map((x) => x.id), ["00000001", "00000002", "00000003"]);
  // Sin texto: las más recientes primero.
  assert.deepEqual(historySuggestions(entries, "").map((x) => x.id), ["00000004", "00000003", "00000001", "00000002"]);
  // Lo escrito igual a una entrada no se sugiere (ya está en la barra).
  assert.deepEqual(historySuggestions(entries, "otra cosa"), []);
  assert.equal(historySuggestions(entries, "", 2).length, 2);
});

test("isSearchResultsPage y historyVisitLabel", () => {
  assert.equal(isSearchResultsPage("https://duckduckgo.com/"), true);
  assert.equal(isSearchResultsPage("https://www.google.com/search"), true);
  assert.equal(isSearchResultsPage("https://www.google.com/maps"), false);
  assert.equal(historyVisitLabel("https://e.com/"), "e.com");
  assert.equal(historyVisitLabel("http://e.com/a/"), "e.com/a/");
});

test("revisión: IDN en punycode y Unicode se tratan igual; `@` y `\\` se buscan; CJK largo cabe en la navegación", () => {
  assert.equal(addressIntent("ejemplo.xn--p1ai/manual").kind, "url");
  assert.equal(addressIntent("ejemplo.рф/manual").kind, "url");
  assert.deepEqual(addressIntent("ejemplo。com"), { kind: "url", url: normalizeUrlInput("ejemplo。com") });
  assert.equal(addressIntent("ana@ejemplo.com").kind, "search");
  assert.equal(addressIntent("evil.com\\@good.com").kind, "search");
  assert.equal(addressIntent("C:\\Users\\x").kind, "search");
  const url = searchUrl("duckduckgo", "漢".repeat(256))!;
  assert.ok(url.length <= DESKTOP_CAPTURE_LIMITS.urlChars, String(url.length));
  assert.ok(new URL(url).searchParams.get("q")!.length > 0);
});

test("recomprobación: `\\` en la ruta (no en la autoridad) es dirección; un host local con separador Unicode va por http", () => {
  assert.deepEqual(addressIntent("localhost:3000/docs\\manual"), { kind: "url", url: "http://localhost:3000/docs/manual" });
  assert.deepEqual(addressIntent("equipo。localhost:3000"), addressIntent("equipo.localhost:3000"));
  assert.equal((addressIntent("equipo.localhost:3000") as { url: string }).url, "http://equipo.localhost:3000/");
});

test("tercera revisión: un puerto con letras se busca, también con IDN", () => {
  assert.equal(addressIntent("español.es:abc").kind, "search");
  assert.equal(addressIntent("xn--espaol-zwa.es:abc").kind, "search");
  assert.equal(addressIntent("español.es:8080").kind, "url");
});
