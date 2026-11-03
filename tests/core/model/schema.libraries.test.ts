import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LIBRARY_ID, LINK_PREFIX } from "../../../src/core/library/shared.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { JavValidationError, parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, LibraryLink } from "../../../src/core/model/types.ts";

const LIB = "lib-abcdefghij";
const link = (over: Partial<LibraryLink> = {}): LibraryLink => ({
  id: LIB,
  docId: "kit-marca",
  name: "Kit Marca",
  prefix: "labcd_",
  page: "libpage",
  variables: "keep",
  syncedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

function withLibrary(): JavDocument {
  const doc = starterDocument("App");
  doc.libraries = [link()];
  doc.pages.push({
    id: "libpage",
    name: "Librería · Kit Marca",
    library: LIB,
    children: [{ id: "labcd_btn", type: "frame", reusable: true, locked: true, libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" } }],
  });
  return doc;
}

const invalid = (doc: unknown, pattern: RegExp) =>
  assert.throws(() => validateDocument(structuredClone(doc)), (e: unknown) => e instanceof JavValidationError && pattern.test(e.message));

test("LIBRARY_ID y LINK_PREFIX", () => {
  assert.ok(LIBRARY_ID.test("lib-a1b2c3d4e5"));
  for (const bad of ["lib-ABCDEFGHIJ", "lib-abc", "lib-abcdefghijk", "xlib-abcdefghij", "lib-abcdefghij\n"]) assert.ok(!LIBRARY_ID.test(bad), bad);
  assert.ok(LINK_PREFIX.test("l0a9z_"));
  for (const bad of ["la_", "labcde_", "Labcd_", "labcd-", "labcd"]) assert.ok(!LINK_PREFIX.test(bad), bad);
});

test("validateDocument: library, libraries y page.library válidos", () => {
  const doc = withLibrary();
  doc.library = { id: "lib-zzzzzzzzzz", name: "App", publishedAt: "2026-11-03T10:00:00.000Z" };
  assert.doesNotThrow(() => validateDocument(structuredClone(doc)));
});

test("validateDocument: rechaza campos de librería inválidos", () => {
  const doc = withLibrary();
  invalid({ ...doc, library: { id: "lib-x", name: "A", publishedAt: "2026-01-01T00:00:00Z" } }, /documento\.library\.id/);
  invalid({ ...doc, library: { id: LIB, name: "a\nb", publishedAt: "2026-01-01T00:00:00Z" } }, /nombre de librería/);
  invalid({ ...doc, library: { id: LIB, name: "x".repeat(121), publishedAt: "2026-01-01T00:00:00Z" } }, /nombre de librería/);
  invalid({ ...doc, library: { id: LIB, name: "A", publishedAt: "ayer" } }, /fecha/);
  invalid({ ...doc, library: { id: LIB, name: "A", publishedAt: "2026-01-01T00:00:00Z", extra: 1 } }, /library/);
  invalid({ ...doc, libraries: [link(), link({ prefix: "lzzzz_", page: "p2" })] }, /repetido/);
  invalid({ ...doc, libraries: [link(), link({ id: "lib-zzzzzzzzzz", page: "p2" })] }, /"labcd_" está repetido/);
  invalid({ ...doc, libraries: [link(), link({ id: "lib-zzzzzzzzzz", prefix: "lzzzz_" })] }, /"libpage" está repetido/);
  const eleven = Array.from({ length: 11 }, (_, i) => link({ id: `lib-${String(i).padStart(10, "0")}`, prefix: `l${String(i).padStart(4, "0")}_`, page: `pg${i}` }));
  invalid({ ...doc, libraries: eleven }, /máximo 10 librerías/);
  invalid({ ...doc, libraries: [link({ docId: "../secreto" })] }, /docId/);
  invalid({ ...doc, libraries: [link({ docId: "/etc/passwd" })] }, /docId/);
  invalid({ ...doc, libraries: [link({ variables: "merge" as LibraryLink["variables"] })] }, /keep, replace o rename/);
  invalid({ ...doc, libraries: [{ ...link(), renamed: JSON.parse('{"__proto__": "x"}') }] }, /clave reservada/);
  invalid({ ...doc, libraries: [{ ...link(), renamed: { "a b": "c" } }] }, /variable/);
  invalid({ ...doc, libraries: [{ ...link(), owned: ["constructor"] }] }, /reservado/);
  invalid({ ...doc, libraries: [{ ...link(), owned: Array.from({ length: 501 }, (_, i) => `v${i}`) }] }, /máximo 500/);
  invalid({ ...doc, libraries: [{ ...link(), url: "https://x" }] }, /libraries/);
  const badPage = withLibrary();
  badPage.pages[1].library = "kit";
  invalid(badPage, /pages\[1\]\.library: id de librería inválido/);
  const badRef = withLibrary();
  badRef.pages[1].children[0].libraryRef = { lib: LIB, id: "btn", hash: "XYZ" };
  invalid(badRef, /libraryRef\.hash/);
});

test("libraryRef: válido en nodos, nunca en overrides", () => {
  assert.doesNotThrow(() => parseNodeInput({ type: "frame", libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" } }));
  assert.throws(() => parseNodeInput({ type: "frame", libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef", x: 1 } }));
  assert.throws(() => parseNodeInput({ type: "instance", ref: "c", overrides: { a: { libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" } } } }));
  assert.throws(() => parseUpdateProps({ overrides: { a: { libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" } } } }));
});

test("repairDocument: quita lo de librería inválido tras el modelo de componentes", () => {
  const doc = withLibrary() as JavDocument & Record<string, unknown>;
  doc.library = { id: "nope" } as unknown as JavDocument["library"];
  doc.pages[0].children[0].libraryRef = { lib: LIB, id: "x", hash: "0123456789abcdef" };
  const dropped = repairDocument(doc);
  assert.ok(dropped.includes("library"));
  assert.ok(dropped.includes(`${doc.pages[0].children[0].id}.libraryRef`));
  assert.equal(doc.library, undefined);
  assert.doesNotThrow(() => validateDocument(doc));
});

test("documento inicial y documentos de documents/: validan y reparan sin cambios", () => {
  const starter = starterDocument();
  const before = JSON.stringify(starter);
  assert.deepEqual(repairDocument(starter), []);
  assert.equal(JSON.stringify(starter), before);
  assert.doesNotThrow(() => validateDocument(starter));
  const dir = join(import.meta.dirname, "../../../documents");
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".jav"));
  } catch {
    return;
  }
  for (const file of files) {
    const raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
    const copy = structuredClone(raw);
    const libraryDropped = repairDocument(copy).filter((d) => /librar/i.test(d));
    assert.deepEqual(libraryDropped, [], file);
    assert.doesNotThrow(() => validateDocument(structuredClone(raw)), file);
  }
});
