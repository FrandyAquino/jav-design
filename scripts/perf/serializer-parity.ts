/**
 * Paridad del guardado: el camino del hilo (con cadenas grandes aparte) frente al canónico del hilo principal
 * (`serializeDocumentSync` + `compactSnapshotText`). Solo herramienta de desarrollo; nunca lee `documents/`.
 *
 *   node --import tsx scripts/perf/serializer-parity.ts [--photos-docs 200]
 *
 * Documentos: todos los kits, las tarjetas de 1.000 y 10.000 nodos y documentos con fotos de bytes deterministas
 * (1–4 fotos, 8 KiB–6 MiB, en `src` de imagen, en capas de relleno y en `meta`). Compara bytes del `.jav`, huella e
 * instantánea gzip. Después, cinco ediciones seguidas con `applyOps` (mover, insertar y cambiar una foto, borrar) sobre
 * el mismo serializador. Sale con 1 al primer desajuste.
 */
import { gzipSync } from "node:zlib";
import { KIT_IDS, kitDocument } from "../../src/core/library/kits.ts";
import { applyOps, type Op } from "../../src/core/operations/ops.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { compactSnapshotText, DocumentSerializer, serializeDocumentSync } from "../../src/server/storage/docSerializer.ts";
import { sizedDoc } from "./fixtures.ts";

const argv = process.argv.slice(2);
const at = argv.indexOf("--photos-docs");
const PHOTO_DOCS = at < 0 ? 200 : Number(argv[at + 1]);

function bytesOf(seed: number, length: number): Buffer {
  const out = Buffer.alloc(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

function photoDoc(seed: number): JavDocument {
  const base = seed % 3 === 0 ? sizedDoc(1000).doc : kitDocument(KIT_IDS[seed % KIT_IDS.length]!, `Fotos ${seed} ñ 🎨`);
  const page = base.pages[0]!;
  const count = 1 + (seed % 4);
  for (let i = 0; i < count; i++) {
    // Tamaños repartidos de 8 KiB a 6 MiB (escala logarítmica).
    const size = Math.round(8 * 1024 * Math.pow(768, ((seed * 7 + i * 13) % 100) / 99));
    const src = `data:image/jpeg;base64,${bytesOf(seed * 31 + i, size).toString("base64")}`;
    if (i % 3 === 1) page.children.push({ id: `rel-${seed}-${i}`, type: "frame", x: i, y: 0, width: 10, height: 10, fill: [{ type: "image", src }] } as unknown as JavNode);
    else page.children.push({ id: `foto-${seed}-${i}`, type: "image", x: i, y: 0, width: 10, height: 10, src } as JavNode);
  }
  if (seed % 5 === 0) (base as unknown as { meta: Record<string, unknown> }).meta = { ...(base.meta ?? {}), notas: ["€".repeat(40_000), [bytesOf(seed, 30_000).toString("latin1")]] };
  return base;
}

async function main() {
  const serializer = new DocumentSerializer({ workerFrom: 0 });
  let checked = 0;
  let viaWorker = 0;
  const check = async (label: string, doc: JavDocument) => {
    const fresh = await serializer.serialize(doc);
    const main = serializeDocumentSync(doc);
    if (!Buffer.from(fresh.bytes).equals(Buffer.from(main.bytes)) || fresh.hash !== main.hash) throw new Error(`desajuste en ${label}: .jav o huella`);
    if (fresh.snapshot) {
      viaWorker++;
      if (!Buffer.from(fresh.snapshot).equals(gzipSync(compactSnapshotText(doc), { level: 6 }))) throw new Error(`desajuste en ${label}: instantánea`);
    }
    checked++;
  };
  try {
    for (const id of KIT_IDS) await check(`kit ${id}`, kitDocument(id, `Kit ${id}`));
    for (const n of [1000, 10_000]) await check(`tarjetas ${n}`, sizedDoc(n).doc);
    for (let seed = 1; seed <= PHOTO_DOCS; seed++) await check(`fotos ${seed}`, photoDoc(seed));
    // Ediciones seguidas con `applyOps` (copia en escritura) sobre el mismo serializador: las listas ya vistas se
    // saltan, y una foto nueva o un `src` nuevo en un nodo existente tienen que aparecer igual.
    for (let seed = 1; seed <= Math.min(40, PHOTO_DOCS); seed++) {
      let doc = photoDoc(seed);
      const first = doc.pages[0]!.children[0]!.id;
      const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), bytesOf(seed * 97 + n, 40_000 + n * 9000)]).toString("base64")}`;
      const steps: Op[][] = [
        [{ op: "move", id: first, x: 5, y: 9 } as Op],
        [{ op: "insert", node: { id: `nueva-${seed}`, type: "image", width: 10, height: 10, src: jpeg(1) } } as Op],
        [{ op: "update", id: `nueva-${seed}`, props: { src: jpeg(2) } } as Op],
        [{ op: "move", id: first, x: 6, y: 9 } as Op],
        [{ op: "delete", id: `nueva-${seed}` } as Op],
      ];
      for (const [i, ops] of steps.entries()) {
        doc = applyOps(doc, ops).doc;
        await check(`fotos ${seed} paso ${i}`, doc);
      }
    }
  } finally {
    await serializer.close();
  }
  console.log(JSON.stringify({ node: process.version, checked, viaWorker, identical: true }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
