/**
 * Decodificador Kiwi genérico guiado por el esquema que trae el propio archivo (spec 026 · D4).
 *
 * Escrito desde la descripción pública del formato (evanw/kiwi, MIT; no se copia su código). El archivo es
 * dato hostil: cada lectura se comprueba contra el buffer, los varuint tienen un número máximo de bytes, la
 * recursión y el trabajo total están acotados (`KIWI_LIMITS`) y los objetos se crean sin prototipo. Nada de
 * `eval` ni `new Function`: el esquema se compila a tablas y se interpreta.
 *
 * - `decodeKiwiSchema(bytes)`: esquema binario → `KiwiSchema` (lista blanca de nombres, sin `__proto__`,
 *   `constructor` ni `prototype`; tipos de campo dentro de rango; ids de campo únicos; structs no vacíos).
 * - `decodeKiwiMessage(schema, "Message", bytes)`: mensaje → `KiwiValue`. Enums → nombre del valor (o el
 *   número si el esquema no lo conoce); `byte[]` → vista `Uint8Array` sobre `bytes` (sin copia).
 * - `decodeUtf8`: UTF-8 a mano (secuencias inválidas → U+FFFD); lo reutiliza el lector ZIP.
 */
import type { KiwiRecord, KiwiValue } from "./figTypes.ts";

export const KIWI_LIMITS = {
  maxDefinitions: 2000,
  maxFields: 1000,
  maxDepth: 64,
  maxStringBytes: 1_048_576,
  maxArray: 10_000_000,
  /**
   * Presupuesto de trabajo en «valores» con peso: primitivo 1, objeto `OBJECT_WEIGHT`, lista `ARRAY_WEIGHT` +
   * sus elementos. Medido con .fig reales de UI kits (spec 026, prueba manual): de 6 M a 17 M valores con peso
   * (0,4 por byte del mensaje); 24 M deja margen.
   */
  maxValues: 24_000_000,
  /**
   * Lo que pesa en el heap son los objetos (~200 B cada uno en V8): un mensaje hostil de objetos vacíos (1 byte
   * cada uno) pedía 5,7 GB. Los .fig reales medidos traen hasta 2,3 M objetos; 3 M acota el peor caso.
   */
  maxObjects: 3_000_000,
} as const;

/** Peso de un objeto (message o struct) en `maxValues`, contando ya el valor que lo contiene. */
export const OBJECT_WEIGHT = 4;
/** Peso de una lista (sin sus elementos) en `maxValues`. */
export const ARRAY_WEIGHT = 2;

export type KiwiLimits = { readonly [K in keyof typeof KIWI_LIMITS]: number };

/** Error de Kiwi. El mensaje es técnico (va a `cause`/depuración); `figArchive` da el motivo de cara a la persona. */
export class KiwiError extends Error {
  readonly offset: number | undefined;
  constructor(message: string, offset?: number) {
    super(offset === undefined ? message : `${message} (byte ${offset})`);
    this.name = "KiwiError";
    this.offset = offset;
  }
}

export type KiwiKind = "ENUM" | "STRUCT" | "MESSAGE";
export const KIWI_PRIMITIVES = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"] as const;
export type KiwiPrimitive = (typeof KIWI_PRIMITIVES)[number];

/** Campo tal cual lo describe el esquema. `type` = primitivo o nombre de definición; `null` en los enums. */
export interface KiwiFieldDef {
  name: string;
  type: string | null;
  isArray: boolean;
  /** Id del campo (message), posición declarada (struct) o valor (enum). */
  value: number;
}
export interface KiwiDefinition {
  name: string;
  kind: KiwiKind;
  fields: KiwiFieldDef[];
}
/** Esquema decodificado. `definitions` es solo para leer; la tabla compilada es interna. */
export interface KiwiSchema {
  readonly definitions: readonly KiwiDefinition[];
}

// ---------------------------------------------------------------------------
// Tablas compiladas (internas)

const KINDS: readonly KiwiKind[] = ["ENUM", "STRUCT", "MESSAGE"];
const ENUM = 0, STRUCT = 1, MESSAGE = 2;
// Tipos primitivos en el binario: negativos, `~tipo` indexa KIWI_PRIMITIVES.
const BOOL = -1, BYTE = -2, INT = -3, UINT = -4, FLOAT = -5, STRING = -6, INT64 = -7, UINT64 = -8;

interface CField {
  name: string;
  /** < 0 primitivo; ≥ 0 índice de definición. */
  type: number;
  isArray: boolean;
}
interface CDef {
  name: string;
  kind: number;
  /** Struct: en orden. */
  fields: CField[];
  /** Message: id → campo. */
  byId: Map<number, CField>;
  /** Enum: valor → nombre. */
  values: Map<number, string>;
}
interface Compiled {
  defs: CDef[];
  byName: Map<string, number>;
}
const COMPILED = new WeakMap<KiwiSchema, Compiled>();

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const isSafeName = (s: string) => NAME_RE.test(s) && !RESERVED.has(s);

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const TWO_28 = 2 ** 28;
const TRUNCATED = "datos truncados";

// ---------------------------------------------------------------------------
// UTF-8

/** UTF-8 (WHATWG: sin sobrelargas ni sustitutos; cada secuencia mal formada → un U+FFFD). */
export function decodeUtf8(b: Uint8Array, start = 0, end = b.length): string {
  let out = "";
  const units: number[] = [];
  let i = start;
  while (i < end) {
    const c = b[i]!;
    if (c < 0x80) {
      units.push(c);
      i++;
    } else {
      let need = 0, cp = 0, lo = 0x80, hi = 0xbf;
      if (c >= 0xc2 && c <= 0xdf) (need = 1), (cp = c & 0x1f);
      else if (c >= 0xe0 && c <= 0xef) {
        need = 2;
        cp = c & 0x0f;
        if (c === 0xe0) lo = 0xa0;
        if (c === 0xed) hi = 0x9f;
      } else if (c >= 0xf0 && c <= 0xf4) {
        need = 3;
        cp = c & 0x07;
        if (c === 0xf0) lo = 0x90;
        if (c === 0xf4) hi = 0x8f;
      }
      i++;
      let ok = need > 0;
      for (let k = 0; ok && k < need; k++) {
        const x = i < end ? b[i]! : -1;
        if (x < lo || x > hi) ok = false;
        else {
          cp = (cp << 6) | (x & 0x3f);
          i++;
          lo = 0x80;
          hi = 0xbf;
        }
      }
      if (!ok) units.push(0xfffd);
      else if (cp > 0xffff) {
        cp -= 0x10000;
        units.push(0xd800 | (cp >> 10), 0xdc00 | (cp & 0x3ff));
      } else units.push(cp);
    }
    if (units.length >= 8192) {
      out += String.fromCharCode(...units);
      units.length = 0;
    }
  }
  return units.length ? out + String.fromCharCode(...units) : out;
}

// ---------------------------------------------------------------------------
// Lector de bajo nivel

const F32 = new DataView(new ArrayBuffer(4));

class Reader {
  pos: number;
  constructor(
    readonly data: Uint8Array,
    readonly limits: KiwiLimits,
    pos = 0,
  ) {
    this.pos = pos;
  }

  get remaining(): number {
    return this.data.length - this.pos;
  }

  fail(message: string, at = this.pos): never {
    throw new KiwiError(message, at);
  }

  byte(): number {
    if (this.pos >= this.data.length) this.fail(TRUNCATED);
    return this.data[this.pos++]!;
  }

  /** LEB128 de 32 bits, máx. 5 bytes (el quinto solo aporta 4 bits). */
  uint(): number {
    const at = this.pos;
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.byte();
      v |= (b & 127) << (7 * i);
      if (!(b & 128)) return v >>> 0;
    }
    const b = this.byte();
    if (b > 0x0f) this.fail("varuint de más de 5 bytes o fuera de 32 bits", at);
    return (v >>> 0) + b * TWO_28;
  }

  /** Zigzag: `x & 1 ? ~(x >>> 1) : x >>> 1`. */
  int(): number {
    const u = this.uint();
    return u % 2 === 1 ? -((u - 1) / 2) - 1 : u / 2;
  }

  /** Un byte 0 vale 0; si no, 4 bytes LE con el exponente en el byte bajo (rotación de 23 bits). */
  float(): number {
    if (this.pos >= this.data.length) this.fail(TRUNCATED);
    const d = this.data, p = this.pos;
    if (d[p] === 0) {
      this.pos++;
      return 0;
    }
    if (p + 4 > d.length) this.fail(TRUNCATED);
    let bits = d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24);
    bits = (bits << 23) | (bits >>> 9);
    this.pos += 4;
    F32.setInt32(0, bits, true);
    return F32.getFloat32(0, true);
  }

  /** Hasta 9 bytes (8 de 7 bits + uno de 8): 36 bits altos y 28 bajos, para no perder precisión. */
  private wide(): { hi: number; lo: number } {
    let lo = 0, hi = 0;
    for (let i = 0; i < 9; i++) {
      const b = this.byte();
      if (i === 8) {
        hi += b * TWO_28;
        break;
      }
      const part = b & 127;
      if (i < 4) lo += part * 2 ** (7 * i);
      else hi += part * 2 ** (7 * (i - 4));
      if (!(b & 128)) break;
    }
    return { hi, lo };
  }

  // Los .fig reales traen enteros de 64 bits fuera de MAX_SAFE_INTEGER (ids internos que la conversión no usa):
  // en vez de fallar se devuelven exactos como texto decimal.
  uint64(): number | string {
    const { hi, lo } = this.wide();
    if (hi > Math.floor((MAX_SAFE - lo) / TWO_28)) return (BigInt(hi) * BigInt(TWO_28) + BigInt(lo)).toString();
    return hi * TWO_28 + lo;
  }

  int64(): number | string {
    const { hi, lo } = this.wide();
    const mag = hi * 2 ** 27 + Math.floor(lo / 2);
    const odd = lo % 2 === 1;
    if (hi > 2 ** 26 || mag > (odd ? MAX_SAFE - 1 : MAX_SAFE)) {
      const n = BigInt(hi) * BigInt(TWO_28) + BigInt(lo);
      return ((n >> 1n) ^ -(n & 1n)).toString();
    }
    return odd ? -mag - 1 : mag;
  }

  /** UTF-8 terminado en 0, como mucho `maxStringBytes` bytes (sin contar el 0). */
  string(): string {
    const d = this.data, start = this.pos;
    const stop = Math.min(d.length, start + this.limits.maxStringBytes + 1);
    let end = start;
    while (end < stop && d[end] !== 0) end++;
    if (end >= stop) this.fail(stop === d.length ? "string sin terminar" : "string demasiado larga", start);
    this.pos = end + 1;
    return decodeUtf8(d, start, end);
  }

  /** Cuenta de un array: ≤ `maxArray` y ≤ bytes que quedan (cada elemento ocupa al menos un byte). */
  count(): number {
    const at = this.pos;
    const n = this.uint();
    if (n > this.limits.maxArray) this.fail(`array de ${n} elementos (máx. ${this.limits.maxArray})`, at);
    if (n > this.remaining) this.fail(`array de ${n} elementos con ${this.remaining} bytes restantes`, at);
    return n;
  }
}

// ---------------------------------------------------------------------------
// Esquema

/** Esquema binario de Kiwi → `KiwiSchema`. Lanza `KiwiError`. */
export function decodeKiwiSchema(bytes: Uint8Array, limits: KiwiLimits = KIWI_LIMITS): KiwiSchema {
  const r = new Reader(bytes, limits);
  const nDefs = r.uint();
  if (nDefs > limits.maxDefinitions) r.fail(`${nDefs} definiciones (máx. ${limits.maxDefinitions})`, 0);
  if (nDefs > r.remaining) r.fail(TRUNCATED);

  interface RawField { name: string; type: number; isArray: boolean; value: number }
  const raw: { name: string; kind: number; fields: RawField[] }[] = [];
  for (let d = 0; d < nDefs; d++) {
    const at = r.pos;
    const name = r.string();
    if (!isSafeName(name)) r.fail("nombre de definición no válido", at);
    const kind = r.byte();
    if (kind > MESSAGE) r.fail("tipo de definición no válido", r.pos - 1);
    const nFields = r.uint();
    if (nFields > limits.maxFields) r.fail(`${nFields} campos (máx. ${limits.maxFields})`, at);
    if (nFields > r.remaining) r.fail(TRUNCATED);
    const fields: RawField[] = [];
    for (let f = 0; f < nFields; f++) {
      const fat = r.pos;
      const fname = r.string();
      if (!isSafeName(fname)) r.fail("nombre de campo no válido", fat);
      const type = r.int();
      const isArray = (r.byte() & 1) === 1;
      const value = r.uint();
      fields.push({ name: fname, type, isArray, value });
    }
    raw.push({ name, kind, fields });
  }

  const byName = new Map<string, number>();
  raw.forEach((d, i) => {
    if (byName.has(d.name)) throw new KiwiError(`definición repetida: ${d.name}`);
    byName.set(d.name, i);
  });

  const defs: CDef[] = [];
  const definitions: KiwiDefinition[] = [];
  for (const d of raw) {
    const names = new Set<string>();
    const ids = new Set<number>();
    const cdef: CDef = { name: d.name, kind: d.kind, fields: [], byId: new Map(), values: new Map() };
    const pub: KiwiDefinition = { name: d.name, kind: KINDS[d.kind]!, fields: [] };
    if (d.kind === STRUCT && d.fields.length === 0) throw new KiwiError(`struct vacío: ${d.name}`);
    for (const f of d.fields) {
      if (names.has(f.name)) throw new KiwiError(`campo repetido: ${d.name}.${f.name}`);
      names.add(f.name);
      if (d.kind === ENUM) {
        if (ids.has(f.value)) throw new KiwiError(`valor de enum repetido: ${d.name}.${f.name}`);
        ids.add(f.value);
        cdef.values.set(f.value, f.name);
        pub.fields.push({ name: f.name, type: null, isArray: false, value: f.value });
        continue;
      }
      if (f.type < UINT64 || f.type >= raw.length) throw new KiwiError(`tipo de campo fuera de rango: ${d.name}.${f.name}`);
      if (d.kind === MESSAGE) {
        if (f.value === 0 || ids.has(f.value)) throw new KiwiError(`id de campo no válido o repetido: ${d.name}.${f.name}`);
        ids.add(f.value);
      }
      const cf: CField = { name: f.name, type: f.type, isArray: f.isArray };
      cdef.fields.push(cf);
      if (d.kind === MESSAGE) cdef.byId.set(f.value, cf);
      const typeName = f.type < 0 ? KIWI_PRIMITIVES[~f.type]! : raw[f.type]!.name;
      pub.fields.push({ name: f.name, type: typeName, isArray: f.isArray, value: f.value });
    }
    defs.push(cdef);
    definitions.push(pub);
  }

  const schema: KiwiSchema = Object.freeze({ definitions: Object.freeze(definitions) });
  COMPILED.set(schema, { defs, byName });
  return schema;
}

// ---------------------------------------------------------------------------
// Mensajes

class MessageDecoder {
  values = 0;
  objects = 0;
  constructor(
    readonly r: Reader,
    readonly defs: CDef[],
  ) {}

  tick(weight = 1): void {
    this.values += weight;
    if (this.values > this.r.limits.maxValues) this.r.fail(`más de ${this.r.limits.maxValues} valores`);
  }

  field(f: CField, depth: number): KiwiValue {
    if (!f.isArray) return this.single(f.type, depth);
    const n = this.r.count();
    if (f.type === BYTE) {
      this.tick();
      const view = this.r.data.subarray(this.r.pos, this.r.pos + n);
      this.r.pos += n;
      return view;
    }
    this.tick(ARRAY_WEIGHT);
    const out: KiwiValue[] = [];
    for (let i = 0; i < n; i++) out.push(this.single(f.type, depth));
    return out;
  }

  single(type: number, depth: number): KiwiValue {
    this.tick();
    const r = this.r;
    switch (type) {
      case BOOL: return r.byte() !== 0;
      case BYTE: return r.byte();
      case INT: return r.int();
      case UINT: return r.uint();
      case FLOAT: return r.float();
      case STRING: return r.string();
      case INT64: return r.int64();
      case UINT64: return r.uint64();
    }
    const def = this.defs[type]!;
    if (def.kind === ENUM) {
      const v = r.uint();
      return def.values.get(v) ?? v;
    }
    return this.object(def, depth + 1);
  }

  object(def: CDef, depth: number): KiwiRecord {
    if (depth > this.r.limits.maxDepth) this.r.fail(`profundidad mayor que ${this.r.limits.maxDepth}`);
    // `single` ya contó 1 por el valor; el objeto pesa OBJECT_WEIGHT en total.
    this.tick(OBJECT_WEIGHT - 1);
    if (++this.objects > this.r.limits.maxObjects) this.r.fail(`más de ${this.r.limits.maxObjects} objetos`);
    const out = Object.create(null) as KiwiRecord;
    if (def.kind === STRUCT) {
      for (const f of def.fields) out[f.name] = this.field(f, depth);
      return out;
    }
    for (;;) {
      const at = this.r.pos;
      const id = this.r.uint();
      if (id === 0) return out;
      const f = def.byId.get(id);
      if (!f) this.r.fail(`id de campo desconocido ${id} en ${def.name}`, at);
      out[f.name] = this.field(f, depth);
    }
  }
}

/** Mensaje (o struct) `root` del esquema → `KiwiValue`. Lanza `KiwiError`. */
export function decodeKiwiMessage(schema: KiwiSchema, root: string, bytes: Uint8Array, limits: KiwiLimits = KIWI_LIMITS): KiwiValue {
  const c = COMPILED.get(schema);
  if (!c) throw new KiwiError("esquema no compilado");
  const index = c.byName.get(root);
  const def = index === undefined ? undefined : c.defs[index];
  if (!def || def.kind === ENUM) throw new KiwiError(`el esquema no tiene el mensaje ${root}`);
  const decoder = new MessageDecoder(new Reader(bytes, limits), c.defs);
  decoder.tick();
  return decoder.object(def, 1);
}
