import assert from "node:assert/strict";
import { test } from "node:test";
import { ARRAY_WEIGHT, decodeKiwiMessage, decodeKiwiSchema, decodeUtf8, KIWI_LIMITS, KiwiError, OBJECT_WEIGHT, type KiwiDefinition } from "../../../src/core/figma/kiwi.ts";
import { def, encodeFigMessage, encodeKiwiMessage, encodeKiwiSchema, enumDef, FIG_SCHEMA, KiwiWriter, sampleMessage } from "../../helpers/figFixtures.ts";

const ALL: KiwiDefinition[] = [
  enumDef("Kind", ["A", "B", "C"]),
  def("Pair", "STRUCT", ["a:int", "b:string"]),
  def("Inner", "MESSAGE", ["n:uint", "inner:Inner"]),
  def("T", "MESSAGE", [
    "flag:bool", "small:byte", "i:int", "u:uint", "f:float", "s:string", "i64:int64", "u64:uint64",
    "raw:byte[]", "list:uint[]", "pairs:Pair[]", "pair:Pair", "kind:Kind", "kinds:Kind[]", "inner:Inner", "strings:string[]",
  ]),
];

function roundTrip(value: Record<string, unknown>, defs: KiwiDefinition[] = ALL, root = "T") {
  return decodeKiwiMessage(decodeKiwiSchema(encodeKiwiSchema(defs)), root, encodeKiwiMessage(defs, root, value)) as Record<string, unknown>;
}

const one = (v: Record<string, unknown>) => roundTrip(v);

test("el esquema codificado se decodifica igual (también el sintético de Figma)", () => {
  assert.deepEqual(decodeKiwiSchema(encodeKiwiSchema(ALL)).definitions, ALL);
  assert.deepEqual(decodeKiwiSchema(encodeKiwiSchema(FIG_SCHEMA)).definitions, FIG_SCHEMA);
});

test("varuint de 1 a 5 bytes", () => {
  const cases: [number, number][] = [[0, 1], [127, 1], [128, 2], [16383, 2], [16384, 3], [2 ** 21 - 1, 3], [2 ** 21, 4], [2 ** 28 - 1, 4], [2 ** 28, 5], [2 ** 32 - 1, 5]];
  for (const [u, len] of cases) {
    assert.equal(new KiwiWriter().uint(u).length, len, `${u} ocupa ${len}`);
    assert.equal(one({ u }).u, u);
  }
});

test("varuint de 6 bytes (o con bits por encima de 32) → error", () => {
  const schema = decodeKiwiSchema(encodeKiwiSchema(ALL));
  // id 4 = u; 0x80×5 + 0x01 = seis bytes.
  assert.throws(() => decodeKiwiMessage(schema, "T", Uint8Array.of(4, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01, 0)), KiwiError);
  assert.throws(() => decodeKiwiMessage(schema, "T", Uint8Array.of(4, 0xff, 0xff, 0xff, 0xff, 0x1f, 0)), KiwiError);
});

test("int con zigzag (negativos y extremos de 32 bits)", () => {
  for (const i of [0, 1, -1, 2, -2, 63, -64, 1_000_000, -1_000_000, 2 ** 31 - 1, -(2 ** 31)]) assert.equal(one({ i }).i, i);
});

test("float: 0, denormal (→ 0, como Kiwi), negativo, NaN e infinito tal cual", () => {
  assert.equal(new KiwiWriter().float(0).length, 1);
  assert.equal(one({ f: 0 }).f, 0);
  assert.equal(one({ f: 1e-40 }).f, 0);
  assert.equal(one({ f: -2.5 }).f, -2.5);
  assert.equal(one({ f: 0.1 }).f, Math.fround(0.1));
  assert.equal(one({ f: 3.4e38 }).f, Math.fround(3.4e38));
  assert.ok(Number.isNaN(one({ f: NaN }).f));
  assert.equal(one({ f: -Infinity }).f, -Infinity);
});

test("string UTF-8 (también de 4 bytes) y U+FFFD en secuencias inválidas", () => {
  assert.equal(one({ s: "Hola · señal 😀 漢字" }).s, "Hola · señal 😀 漢字");
  assert.equal(one({ s: "" }).s, "");
  assert.equal(decodeUtf8(Uint8Array.of(0x61, 0xff, 0x62)), "a�b");
  assert.equal(decodeUtf8(Uint8Array.of(0xc0, 0xaf)), "��"); // sobrelarga
  assert.equal(decodeUtf8(Uint8Array.of(0xed, 0xa0, 0x80)), "���"); // sustituto
  assert.equal(decodeUtf8(Uint8Array.of(0xf0, 0x9f, 0x98)), "�"); // cortada
  assert.equal(decodeUtf8(Uint8Array.of(0xe2, 0x82, 0xac)), "€");
});

test("byte[] como vista sin copia, arrays, struct, enum y message anidado", () => {
  const raw = Uint8Array.of(1, 2, 3, 250);
  const out = one({ raw, list: [1, 300, 70000], pairs: [{ a: -1, b: "x" }, { a: 5, b: "" }], pair: { a: 9, b: "y" }, kind: "C", kinds: ["A", "B"], inner: { n: 1, inner: { n: 2 } }, strings: ["a", "ñ"] });
  assert.ok(out.raw instanceof Uint8Array);
  assert.deepEqual([...(out.raw as Uint8Array)], [...raw]);
  assert.deepEqual(out.list, [1, 300, 70000]);
  assert.deepEqual(JSON.parse(JSON.stringify(out.pairs)), [{ a: -1, b: "x" }, { a: 5, b: "" }]);
  assert.equal((out.pair as Record<string, unknown>).b, "y");
  assert.equal(out.kind, "C");
  assert.deepEqual(out.kinds, ["A", "B"]);
  assert.equal(((out.inner as Record<string, unknown>).inner as Record<string, unknown>).n, 2);
  assert.deepEqual(out.strings, ["a", "ñ"]);

  // La vista apunta al buffer del mensaje.
  const schema = decodeKiwiSchema(encodeKiwiSchema(ALL));
  const bytes = encodeKiwiMessage(ALL, "T", { raw });
  const v = decodeKiwiMessage(schema, "T", bytes) as Record<string, Uint8Array>;
  assert.equal(v.raw!.buffer, bytes.buffer);
});

test("message con campos ausentes: solo los presentes; objetos sin prototipo", () => {
  const out = one({ u: 7 });
  assert.deepEqual(Object.keys(out), ["u"]);
  assert.equal(Object.getPrototypeOf(out), null);
  assert.equal(Object.getPrototypeOf(one({ pair: { a: 1, b: "" } }).pair), null);
});

test("enum con un valor que el esquema no conoce → el número", () => {
  assert.equal(one({ kind: 42 }).kind, 42);
});

test("int64/uint64 seguros como número; fuera de MAX_SAFE_INTEGER → texto decimal exacto (los .fig reales los traen)", () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const i64 of [0, -1, 1, 2 ** 40, -(2 ** 40), max, -max]) assert.equal(one({ i64 }).i64, i64);
  for (const u64 of [0, 127, 2 ** 35, max]) assert.equal(one({ u64 }).u64, u64);
  assert.equal(one({ u64: BigInt(max) + 1n }).u64, String(BigInt(max) + 1n));
  assert.equal(one({ u64: 2n ** 64n - 1n }).u64, String(2n ** 64n - 1n));
  assert.equal(one({ i64: BigInt(max) + 1n }).i64, String(BigInt(max) + 1n));
  assert.equal(one({ i64: -BigInt(max) - 2n }).i64, String(-BigInt(max) - 2n));
  assert.equal(new KiwiWriter().uint64(2n ** 64n - 1n).length, 9);
});

test("id de campo desconocido en un message → error (no se puede saltar)", () => {
  const schema = decodeKiwiSchema(encodeKiwiSchema(ALL));
  assert.throws(() => decodeKiwiMessage(schema, "T", Uint8Array.of(99, 1, 0)), /id de campo desconocido 99/);
});

test("string sin terminar, datos truncados y raíz que no existe → error", () => {
  const schema = decodeKiwiSchema(encodeKiwiSchema(ALL));
  assert.throws(() => decodeKiwiMessage(schema, "T", Uint8Array.of(6, 0x61, 0x62)), /string sin terminar/);
  assert.throws(() => decodeKiwiMessage(schema, "T", Uint8Array.of(5, 0x10, 0x20)), /truncados/);
  assert.throws(() => decodeKiwiMessage(schema, "T", Uint8Array.of(4)), /truncados/);
  assert.throws(() => decodeKiwiMessage(schema, "Nada", Uint8Array.of(0)), /no tiene el mensaje/);
  assert.throws(() => decodeKiwiMessage(schema, "Kind", Uint8Array.of(0)), /no tiene el mensaje/);
});

test("array enorme declarado con pocos bytes → error antes de reservar", () => {
  const schema = decodeKiwiSchema(encodeKiwiSchema(ALL));
  const bytes = new KiwiWriter().uint(10).uint(1_000_000_000).byte(1).finish(); // list:uint[] con 1e9
  assert.throws(() => decodeKiwiMessage(schema, "T", bytes), /bytes restantes|elementos/);
  const raw = new KiwiWriter().uint(9).uint(500).bytes([1, 2, 3]).finish(); // raw:byte[] de 500 con 3 bytes
  assert.throws(() => decodeKiwiMessage(schema, "T", raw), /bytes restantes/);
});

// ---------------------------------------------------------------------------
// Esquema hostil

function schemaBytes(defs: { name: string; kind: number; fields: { name: string; type: number; isArray?: boolean; value: number }[] }[]): Uint8Array {
  const w = new KiwiWriter().uint(defs.length);
  for (const d of defs) {
    w.string(d.name).byte(d.kind).uint(d.fields.length);
    for (const f of d.fields) w.string(f.name).int(f.type).byte(f.isArray ? 1 : 0).uint(f.value);
  }
  return w.finish();
}
const msg = (name: string, fields: { name: string; type: number; value: number }[]) => ({ name, kind: 2, fields });

test("decodeKiwiSchema: nombres fuera de la lista blanca o reservados → error", () => {
  for (const bad of ["__proto__", "constructor", "prototype", "1abc", "a-b", "", "a".repeat(129), "ñ"]) {
    assert.throws(() => decodeKiwiSchema(schemaBytes([msg(bad, [])])), KiwiError, `definición ${JSON.stringify(bad)}`);
    assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", [{ name: bad, type: -4, value: 1 }])])), KiwiError, `campo ${JSON.stringify(bad)}`);
  }
  assert.doesNotThrow(() => decodeKiwiSchema(schemaBytes([msg("_A" + "a".repeat(126), [{ name: "proto", type: -4, value: 1 }])])));
});

test("decodeKiwiSchema: tipo de definición, tipo de campo, ids y vacíos no válidos → error", () => {
  assert.throws(() => decodeKiwiSchema(schemaBytes([{ name: "X", kind: 3, fields: [] }])), /tipo de definición/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", [{ name: "a", type: 1, value: 1 }])])), /fuera de rango/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", [{ name: "a", type: -9, value: 1 }])])), /fuera de rango/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", [{ name: "a", type: -4, value: 1 }, { name: "b", type: -4, value: 1 }])])), /repetido/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", [{ name: "a", type: -4, value: 0 }])])), /id de campo/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", [{ name: "a", type: -4, value: 1 }, { name: "a", type: -4, value: 2 }])])), /campo repetido/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", []), msg("M", [])])), /definición repetida/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([{ name: "S", kind: 1, fields: [] }])), /struct vacío/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([{ name: "E", kind: 0, fields: [{ name: "A", type: 0, value: 1 }, { name: "B", type: 0, value: 1 }] }])), /enum repetido/);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", [{ name: "a", type: -4, value: 1 }])]).subarray(0, 6)), /truncados|sin terminar/);
  assert.throws(() => decodeKiwiSchema(Uint8Array.of()), /truncados/);
});

test("KIWI_LIMITS.maxDefinitions: 2000 pasa, 2001 falla", () => {
  const defs = (n: number) => Array.from({ length: n }, (_, i) => msg(`D${i}`, []));
  assert.equal(decodeKiwiSchema(schemaBytes(defs(KIWI_LIMITS.maxDefinitions))).definitions.length, 2000);
  assert.throws(() => decodeKiwiSchema(schemaBytes(defs(KIWI_LIMITS.maxDefinitions + 1))), /definiciones/);
});

test("KIWI_LIMITS.maxFields: 1000 pasa, 1001 falla", () => {
  const fields = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `f${i}`, type: -4, value: i + 1 }));
  assert.equal(decodeKiwiSchema(schemaBytes([msg("M", fields(KIWI_LIMITS.maxFields))])).definitions[0]!.fields.length, 1000);
  assert.throws(() => decodeKiwiSchema(schemaBytes([msg("M", fields(KIWI_LIMITS.maxFields + 1))])), /campos/);
});

test("KIWI_LIMITS.maxDepth: 64 niveles pasan, 65 fallan (recursión)", () => {
  const defs = [def("Inner", "MESSAGE", ["n:uint", "inner:Inner"])];
  const nest = (levels: number) => {
    let v: Record<string, unknown> = { n: levels };
    for (let i = levels - 1; i >= 1; i--) v = { n: i, inner: v };
    return v;
  };
  assert.doesNotThrow(() => roundTrip(nest(KIWI_LIMITS.maxDepth), defs, "Inner"));
  assert.throws(() => roundTrip(nest(KIWI_LIMITS.maxDepth + 1), defs, "Inner"), /profundidad/);
});

test("KIWI_LIMITS.maxStringBytes: 1 MB pasa, 1 MB + 1 falla", () => {
  assert.equal((one({ s: "a".repeat(KIWI_LIMITS.maxStringBytes) }).s as string).length, KIWI_LIMITS.maxStringBytes);
  assert.throws(() => one({ s: "a".repeat(KIWI_LIMITS.maxStringBytes + 1) }), /string demasiado larga/);
});

test("KIWI_LIMITS.maxArray: 10 M pasa, 10 M + 1 falla", () => {
  assert.equal((one({ raw: new Uint8Array(KIWI_LIMITS.maxArray) }).raw as Uint8Array).length, KIWI_LIMITS.maxArray);
  assert.throws(() => one({ raw: new Uint8Array(KIWI_LIMITS.maxArray + 1) }), /máx\. 10000000/);
});

test("KIWI_LIMITS.maxValues (presupuesto de trabajo con peso): el límite pasa, uno más falla", () => {
  assert.equal(KIWI_LIMITS.maxValues, 24_000_000);
  assert.equal(KIWI_LIMITS.maxObjects, 3_000_000);
  const schema = decodeKiwiSchema(encodeKiwiSchema(ALL));
  // Raíz (objeto, OBJECT_WEIGHT) + lista (ARRAY_WEIGHT) + 9 elementos.
  const bytes = encodeKiwiMessage(ALL, "T", { list: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
  const cost = OBJECT_WEIGHT + ARRAY_WEIGHT + 9;
  assert.doesNotThrow(() => decodeKiwiMessage(schema, "T", bytes, { ...KIWI_LIMITS, maxValues: cost }));
  assert.throws(() => decodeKiwiMessage(schema, "T", bytes, { ...KIWI_LIMITS, maxValues: cost - 1 }), /valores/);
});

test("KIWI_LIMITS.maxObjects: millones de objetos vacíos se cortan pronto (memoria acotada)", () => {
  const schema = decodeKiwiSchema(encodeKiwiSchema([def("M", "MESSAGE", ["a:E[]"]), def("E", "MESSAGE", ["name:string"])]));
  // 3,5 M de mensajes vacíos (1 byte cada uno): pasan del tope de 3 M objetos.
  const n = 3_500_000;
  const head = [1];
  for (let v = n; ; v >>>= 7) {
    if (v < 128) {
      head.push(v);
      break;
    }
    head.push((v & 127) | 128);
  }
  const bytes = new Uint8Array(head.length + n + 1);
  bytes.set(head);
  assert.throws(() => decodeKiwiMessage(schema, "M", bytes), /más de 3000000 objetos/);
});

test("mensaje sintético de Figma: ida y vuelta con nombres de «Hechos»", () => {
  const schema = decodeKiwiSchema(encodeKiwiSchema(FIG_SCHEMA));
  const value = decodeKiwiMessage(schema, "Message", encodeFigMessage(sampleMessage())) as Record<string, unknown>;
  const nodes = value.nodeChanges as Record<string, unknown>[];
  assert.equal(nodes[0]!.type, "DOCUMENT");
  assert.equal(nodes[1]!.type, "CANVAS");
  assert.deepEqual({ ...(nodes[2]!.guid as object) }, { sessionID: 0, localID: 2 });
  assert.equal((nodes[3]!.textData as Record<string, unknown>).characters, "Hola Figma");
  assert.equal(((value.blobs as Record<string, unknown>[])[0]!.bytes as Uint8Array)[0], 1);
});
