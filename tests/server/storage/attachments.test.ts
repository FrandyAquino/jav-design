import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MAX_ATTACHMENT_BYTES } from "../../../src/core/agents/chat.ts";
import {
  ATTACHMENT_ERRORS,
  AttachmentError,
  AttachmentStore,
  resolveAttachmentSources,
  type AttachmentSource,
  type StoredAttachment,
} from "../../../src/server/storage/attachments.ts";

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** PNG mínimo (firma + IHDR + IEND) con `pad` bytes extra para fijar el tamaño. `seed` cambia el contenido. */
function png(w: number, h: number, pad = 0, seed = 0): Buffer {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii("IHDR"), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0];
  const tail = [...be32(0), ...ascii("IEND"), 0xae, 0x42, 0x60, 0x82];
  const body = Buffer.alloc(pad, seed & 0xff);
  return Buffer.concat([Buffer.from(head), Buffer.from(tail), body]);
}

/** Lee una ruta dentro de un valor JSON sin `any`. */
const at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((acc, k) => (acc as Record<string | number, unknown>)[k], v);
const sha32 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 32);
const tempDocs = () => mkdtempSync(join(tmpdir(), "jav-attachments-"));
const MB = 1024 * 1024;

test("guardar un PNG válido: carpeta 0700, archivo 0600, id = 32 hex del sha256, deduplica", async () => {
  const docs = tempDocs();
  const store = new AttachmentStore(docs);
  await store.init();
  assert.equal(statSync(store.dir).mode & 0o777, 0o700);

  const bytes = png(1280, 720, 100);
  const a = await store.save(bytes);
  assert.equal(a.id, sha32(bytes));
  assert.match(a.id, /^[a-f0-9]{32}$/);
  assert.deepEqual({ type: a.type, width: a.width, height: a.height, bytes: a.bytes }, { type: "png", width: 1280, height: 720, bytes: bytes.length });
  assert.equal(a.path, join(docs, ".attachments", `${a.id}.png`));
  assert.equal(statSync(a.path).mode & 0o777, 0o600);

  const b = await store.save(new Uint8Array(bytes));
  assert.deepEqual(b, a);
  assert.deepEqual(readdirSync(store.dir), [`${a.id}.png`]); // sin duplicados ni temporales

  assert.deepEqual(await store.info(a.id), a);
  assert.deepEqual(await store.read(a.id), bytes);
});

test("rechaza SVG y HTML renombrados, 5 MB + 1 y 8001 px", async () => {
  const store = new AttachmentStore(tempDocs());
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
  const html = Buffer.from("<!doctype html><script>alert(1)</script>");
  await assert.rejects(store.save(svg), { name: "AttachmentError", message: ATTACHMENT_ERRORS.type });
  await assert.rejects(store.save(html), { message: ATTACHMENT_ERRORS.type });

  const big = png(10, 10, MAX_ATTACHMENT_BYTES + 1 - png(10, 10).length);
  assert.equal(big.length, MAX_ATTACHMENT_BYTES + 1);
  await assert.rejects(store.save(big), { message: "la imagen pesa más de 5 MB" });
  // Justo 5 MB sí cabe.
  await store.save(png(10, 10, MAX_ATTACHMENT_BYTES - png(10, 10).length));

  await assert.rejects(store.save(png(8001, 10)), { message: "la imagen mide más de 8000 px de lado" });
  await assert.rejects(store.save(png(10, 8001)), { message: "la imagen mide más de 8000 px de lado" });
  await store.save(png(8000, 8000));

  // Ninguna escritura de lo rechazado (solo los 2 válidos).
  assert.equal(readdirSync(store.dir).length, 2);
});

test("la cuota llena da el error exacto; un duplicado sigue funcionando", async () => {
  const store = new AttachmentStore(tempDocs(), { quotaBytes: 1000 });
  const first = png(4, 4, 600, 1);
  await store.save(first);
  await assert.rejects(store.save(png(4, 4, 600, 2)), {
    message: "se llenó el espacio de adjuntos (500 MB); borra conversaciones antiguas",
  });
  // Un contenido que ya existe no ocupa más: se devuelve el existente.
  assert.equal((await store.save(first)).id, sha32(first));
});

test("info es estricto: ../, mayúsculas, longitud incorrecta, no-string y enlaces → null", async () => {
  const docs = tempDocs();
  const store = new AttachmentStore(docs);
  const a = await store.save(png(2, 2));
  for (const bad of ["../x", "../../etc/passwd", a.id.toUpperCase(), a.id.slice(0, 31), a.id + "0", `${a.id}.png`, "", `${a.id}\n`]) {
    assert.equal(await store.info(bad), null, bad);
    assert.equal(await store.read(bad), null, bad);
  }
  assert.equal(await store.info(undefined as unknown as string), null);

  // Un enlace simbólico con nombre válido no se sigue.
  const outside = join(docs, "secreto.png");
  const other = png(3, 3);
  writeFileSync(outside, other);
  const linkId = sha32(other);
  symlinkSync(outside, join(store.dir, `${linkId}.png`));
  assert.equal(await store.info(linkId), null);

  // Extensión que no coincide con el contenido → null.
  const gifLike = png(5, 5);
  writeFileSync(join(store.dir, `${sha32(gifLike)}.gif`), gifLike);
  assert.equal(await store.info(sha32(gifLike)), null);

  // Un archivo con otra extensión (svg) nunca se mira.
  writeFileSync(join(store.dir, `${"a".repeat(32)}.svg`), "<svg/>");
  assert.equal(await store.info("a".repeat(32)), null);
});

test("gc borra solo lo no referenciado y antiguo", async () => {
  const store = new AttachmentStore(tempDocs());
  const oldRef = await store.save(png(1, 1, 0, 1));
  const oldFree = await store.save(png(1, 1, 1, 2));
  const newFree = await store.save(png(1, 1, 2, 3));
  const past = new Date(Date.now() - 48 * 60 * 60 * 1000);
  utimesSync(oldRef.path, past, past);
  utimesSync(oldFree.path, past, past);
  // Archivo ajeno en la carpeta: no se toca.
  writeFileSync(join(store.dir, "notas.txt"), "x");
  utimesSync(join(store.dir, "notas.txt"), past, past);

  const removed = await store.gc([oldRef.id]);
  assert.deepEqual(removed, [oldFree.id]);
  assert.ok(await store.info(oldRef.id));
  assert.equal(await store.info(oldFree.id), null);
  assert.ok(await store.info(newFree.id));
  assert.ok(readdirSync(store.dir).includes("notas.txt"));

  // Con umbral 0 cae también el reciente no referenciado.
  assert.deepEqual(await store.gc(new Set([oldRef.id]), -1), [newFree.id]);
});

test("dataUri: data:image/png;base64 y error si pasa de 3 MB", async () => {
  const store = new AttachmentStore(tempDocs());
  const small = png(2, 2);
  const a = await store.save(small);
  assert.equal(await store.dataUri(a.id), `data:image/png;base64,${small.toString("base64")}`);
  await assert.rejects(store.dataUri("f".repeat(32)), { message: `el adjunto "${"f".repeat(32)}" no existe (¿se borró la conversación?)` });
});

const ID = (n: number) => n.toString(16).padStart(32, "0");

test("resolveAttachmentSources sustituye en node.children[*].src, props.src y items[].overrides.*.src", async () => {
  const store = new AttachmentStore(tempDocs());
  const img = png(640, 360, 10);
  const a = await store.save(img);
  const uri = `data:image/png;base64,${img.toString("base64")}`;
  const ref = `attachment:${a.id}`;
  const ops = [
    { op: "insert", parent: "@hero", node: { type: "frame", children: [{ type: "text", content: "src" }, { type: "frame", children: [{ type: "image", src: ref }] }] } },
    { op: "update", id: "img-1", props: { src: ref, name: "attachment:no-es-src" } },
    { op: "repeat", id: "card", items: [{ overrides: { "card-img": { src: ref }, "card-title": { content: "x" } } }] },
    { op: "insert", node: { type: "image", src: "https://example.com/a.png" } },
  ];
  const frozen = JSON.stringify(ops);
  const out = await resolveAttachmentSources(ops, store);
  assert.equal(JSON.stringify(ops), frozen, "no muta la entrada");
  assert.equal(at(out, 0, "node", "children", 1, "children", 0, "src"), uri);
  assert.equal(at(out, 1, "props", "src"), uri);
  assert.equal(at(out, 1, "props", "name"), "attachment:no-es-src", "solo se toca la propiedad src");
  assert.equal(at(out, 2, "items", 0, "overrides", "card-img", "src"), uri);
  assert.equal(at(out, 3, "node", "src"), "https://example.com/a.png");

  // Sin adjuntos devuelve la misma referencia.
  const plain = [{ op: "delete", id: "x" }];
  assert.equal(await resolveAttachmentSources(plain, store), plain);
});

test("resolveAttachmentSources: los 4 errores de B5", async () => {
  const store = new AttachmentStore(tempDocs());
  const insert = (src: string) => [{ op: "insert", node: { type: "image", src } }];

  for (const bad of ["../../etc/passwd", "ABC", ID(1).slice(1), ID(1).toUpperCase().replace(/0/g, "A")]) {
    await assert.rejects(resolveAttachmentSources(insert(`attachment:${bad}`), store), {
      name: "AttachmentError",
      message: `src "attachment:${bad}" inválido: usa attachment:<id> de un adjunto del chat`,
    });
  }

  const missing = ID(7);
  await assert.rejects(resolveAttachmentSources(insert(`attachment:${missing}`), store), {
    message: `el adjunto "${missing}" no existe (¿se borró la conversación?)`,
  });

  const heavy = await store.save(png(100, 100, Math.round(3.4 * MB)));
  await assert.rejects(resolveAttachmentSources(insert(`attachment:${heavy.id}`), store), {
    message: `el adjunto "${heavy.id}" pesa 3,4 MB; solo se pueden colocar en el canvas imágenes de hasta 3 MB`,
  });

  // 5 adjuntos de 2,5 MB (o el mismo 5 veces) pasan de 12 MB.
  const mid = await store.save(png(100, 100, Math.round(2.5 * MB)));
  const five = Array.from({ length: 5 }, () => ({ op: "insert", node: { type: "image", src: `attachment:${mid.id}` } }));
  await assert.rejects(resolveAttachmentSources(five, store), { message: "el lote coloca más de 12 MB de adjuntos; divídelo en varios" });
  // 4 sí caben.
  const out = await resolveAttachmentSources(five.slice(0, 4), store);
  assert.ok(out.every((o) => (o.node.src as string).startsWith("data:image/png;base64,")));
});

test("resolveAttachmentSources valida antes de leer y acepta un doble estructural", async () => {
  const calls: string[] = [];
  const fake: AttachmentSource = {
    async info(id: string): Promise<StoredAttachment | null> {
      calls.push(`info:${id}`);
      return { id, type: "gif", width: 1, height: 1, bytes: 10, path: "/x" };
    },
    async dataUri(id: string): Promise<string> {
      calls.push(`data:${id}`);
      return "data:image/gif;base64,R0lG";
    },
  };
  // Un id inválido en el segundo op aborta sin consultar el store.
  await assert.rejects(
    resolveAttachmentSources([{ src: `attachment:${ID(1)}` }, { src: "attachment:x" }], fake),
    AttachmentError,
  );
  assert.deepEqual(calls, []);
  // Mismo id repetido: una lectura.
  const out = await resolveAttachmentSources([{ src: `attachment:${ID(1)}` }, { node: { src: `attachment:${ID(1)}` } }], fake);
  assert.deepEqual(out, [{ src: "data:image/gif;base64,R0lG" }, { node: { src: "data:image/gif;base64,R0lG" } }]);
  assert.deepEqual(calls, [`info:${ID(1)}`, `data:${ID(1)}`]);
});

test("resolveAttachmentSources: __proto__ no contamina y la profundidad está acotada", async () => {
  const store = new AttachmentStore(tempDocs());
  const a = await store.save(png(1, 1));
  const evil: unknown = JSON.parse(`[{"op":"update","id":"x","props":{"__proto__":{"polluted":1},"src":"attachment:${a.id}"}}]`);
  const out = await resolveAttachmentSources(evil, store);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.getPrototypeOf(at(out, 0, "props")), Object.prototype);
  assert.ok(String(at(out, 0, "props", "src")).startsWith("data:image/png"));

  // 200 niveles de anidación no revientan la pila; lo que queda más hondo no se resuelve (isSafeSrc lo rechazará).
  let deep: Record<string, unknown> = { src: `attachment:${a.id}` };
  for (let i = 0; i < 200; i++) deep = { children: [deep] };
  const res = (await resolveAttachmentSources([deep], store)) as unknown[];
  assert.ok(JSON.stringify(res).includes(`attachment:${a.id}`));
});

test("resolveAttachmentSources: src dentro de capas de relleno (fill[n].src y overrides.x.fill.src); los topes cuentan cada aparición", async () => {
  const store = new AttachmentStore(tempDocs());
  const img = png(8, 8, 10);
  const a = await store.save(img);
  const uri = `data:image/png;base64,${img.toString("base64")}`;
  const ref = `attachment:${a.id}`;
  const ops = [
    { op: "insert", node: { type: "rect", fill: ["#000", { type: "image", src: ref, fit: "stretch" }] } },
    { op: "update", id: "inst", props: { overrides: { foto: { fill: { type: "image", src: ref } } } } },
  ];
  const out = await resolveAttachmentSources(ops, store);
  assert.equal(at(out, 0, "node", "fill", 1, "src"), uri);
  assert.equal(at(out, 0, "node", "fill", 0), "#000");
  assert.equal(at(out, 1, "props", "overrides", "foto", "fill", "src"), uri);

  // Cinco capas de 2,5 MB en un mismo relleno pasan de 12 MB igual que cinco nodos.
  const mid = await store.save(png(100, 100, Math.round(2.5 * MB)));
  const layers = Array.from({ length: 5 }, () => ({ type: "image", src: `attachment:${mid.id}` }));
  await assert.rejects(resolveAttachmentSources([{ op: "insert", node: { type: "rect", fill: layers } }], store), {
    message: "el lote coloca más de 12 MB de adjuntos; divídelo en varios",
  });
});
