/**
 * Fixtures sintéticos de Figma para las pruebas y `ui-shots` (spec 026 · D13). Ningún `.fig` real.
 *
 * Capas, de abajo arriba (cada una se puede usar suelta, también para construir archivos hostiles):
 *
 * 1. **Kiwi**: `KiwiWriter` (primitivas), `encodeKiwiSchema(def)` y `encodeKiwiMessage(def, root, value)`.
 *    `def` usa la misma forma que devuelve `decodeKiwiSchema(...).definitions` (`KiwiDefinition[]`), así que
 *    `decodeKiwiSchema(encodeKiwiSchema(def)).definitions` ≡ `def`. En `value`, los campos `undefined` de un
 *    message no se escriben; un struct necesita todos; enums por nombre (o número); `byte[]` = `Uint8Array`;
 *    `int64`/`uint64` = `number` o `bigint`.
 * 2. **Esquema sintético** `FIG_SCHEMA`: definiciones con los nombres de «Hechos» de la spec (`Message`,
 *    `NodeChange`, `GUID`, `Paint`, …). No es el esquema de Figma: solo sus nombres públicos.
 * 3. **Mensajes**: `FigBuilder` (documento, páginas, capas con `parentIndex` ordenado, blobs y geometrías),
 *    `guid`, `solid`, `imagePaint`, `linear`, `dropShadow`, `commandsBlob`, `hashBytes`, `sampleMessage()`.
 * 4. **Contenedores**: `figCanvas(message, opts)` (`canvas.fig` / `fig-kiwi` en bruto; esquema y mensaje en
 *    deflate, zlib, zstd o sin comprimir), `canvasFromChunks` (bajo nivel), `zipFile(entries)` (stored o
 *    deflate, con campos falsificables para pruebas hostiles), `figFile(message, opts)` (ZIP completo de
 *    «Guardar copia local»: `canvas.fig`, `meta.json`, `thumbnail.png`, `images/<sha1>`).
 * 5. **Portapapeles**: `clipboardHtml(buffer, opts)` (el `text/html` que pone Figma) y `pasteHtml(message)`.
 * 6. **Imágenes**: `pngBytes(w, h, rgba)` (PNG válido) y `sha1Hex(bytes)`.
 *
 * Ejemplo (archivo con una imagen):
 * ```ts
 * const b = new FigBuilder();
 * const page = b.page("Portada");
 * const png = pngBytes(4, 4, [255, 0, 0, 255]);
 * b.add(page, "RECTANGLE", { name: "Foto", size: { x: 100, y: 80 }, fillPaints: [imagePaint(sha1Hex(png))] });
 * const bytes = figFile(b.message(), { images: [png], fileName: "Diseño" }); // Uint8Array del .fig
 * const html = pasteHtml(b.message());                                        // text/html para pegar
 * ```
 *
 * Solo en `tests/`: usa `node:zlib` y `node:crypto` (el núcleo no puede).
 */
import { createHash } from "node:crypto";
import { crc32 as zlibCrc32, deflateRawSync, deflateSync, zstdCompressSync } from "node:zlib";
import type { KiwiDefinition, KiwiFieldDef, KiwiKind } from "../../src/core/figma/kiwi.ts";

// ---------------------------------------------------------------------------
// 1 · Kiwi

const PRIMITIVES = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"];
const F32 = new DataView(new ArrayBuffer(4));

/** Escritor de primitivas Kiwi (la otra mitad del lector de `kiwi.ts`, escrita desde la descripción del formato). */
export class KiwiWriter {
  private buf = new Uint8Array(256);
  length = 0;

  private grow(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }

  byte(v: number): this {
    this.grow(1);
    this.buf[this.length++] = v & 255;
    return this;
  }

  bytes(b: Uint8Array | readonly number[]): this {
    this.grow(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
    return this;
  }

  bool(v: boolean): this {
    return this.byte(v ? 1 : 0);
  }

  uint(v: number): this {
    let x = v >>> 0;
    do {
      const b = x & 127;
      x >>>= 7;
      this.byte(x ? b | 128 : b);
    } while (x);
    return this;
  }

  int(v: number): this {
    return this.uint(((v << 1) ^ (v >> 31)) >>> 0);
  }

  float(v: number): this {
    F32.setFloat32(0, v, true);
    let bits = F32.getInt32(0, true);
    bits = (bits >>> 23) | (bits << 9);
    // Exponente 0 (cero o denormal) → un solo byte 0, como el codificador de Kiwi.
    if ((bits & 255) === 0) return this.byte(0);
    return this.byte(bits).byte(bits >>> 8).byte(bits >>> 16).byte(bits >>> 24);
  }

  string(s: string): this {
    return this.bytes(new TextEncoder().encode(s)).byte(0);
  }

  uint64(v: number | bigint): this {
    let x = BigInt(v);
    for (let i = 0; x > 127n && i < 8; i++) {
      this.byte(Number(x & 127n) | 128);
      x >>= 7n;
    }
    return this.byte(Number(x));
  }

  int64(v: number | bigint): this {
    const x = BigInt(v);
    return this.uint64(BigInt.asUintN(64, (x << 1n) ^ (x >> 63n)));
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/** Definición de esquema para el codificador (la misma forma que `KiwiSchema.definitions`). */
export type SchemaDef = readonly KiwiDefinition[];

/** Esquema → binario Kiwi. */
export function encodeKiwiSchema(defs: SchemaDef): Uint8Array {
  const index = new Map(defs.map((d, i) => [d.name, i]));
  const w = new KiwiWriter().uint(defs.length);
  for (const d of defs) {
    w.string(d.name).byte(["ENUM", "STRUCT", "MESSAGE"].indexOf(d.kind)).uint(d.fields.length);
    for (const f of d.fields) {
      let type = 0;
      if (d.kind !== "ENUM") {
        const p = PRIMITIVES.indexOf(f.type ?? "");
        if (p >= 0) type = ~p;
        else if (index.has(f.type ?? "")) type = index.get(f.type!)!;
        else throw new Error(`tipo desconocido ${f.type} en ${d.name}.${f.name}`);
      }
      w.string(f.name).int(type).byte(f.isArray ? 1 : 0).uint(f.value);
    }
  }
  return w.finish();
}

type Plain = Record<string, unknown>;

function writeSingle(w: KiwiWriter, defs: SchemaDef, type: string, v: unknown, where: string): void {
  switch (type) {
    case "bool": w.bool(Boolean(v)); return;
    case "byte": w.byte(Number(v)); return;
    case "int": w.int(Number(v)); return;
    case "uint": w.uint(Number(v)); return;
    case "float": w.float(Number(v)); return;
    case "string": w.string(String(v)); return;
    case "int64": w.int64(v as number | bigint); return;
    case "uint64": w.uint64(v as number | bigint); return;
  }
  const def = defs.find((d) => d.name === type);
  if (!def) throw new Error(`tipo desconocido ${type} (${where})`);
  if (def.kind === "ENUM") {
    if (typeof v === "number") w.uint(v);
    else {
      const f = def.fields.find((x) => x.name === v);
      if (!f) throw new Error(`valor ${String(v)} no está en el enum ${type} (${where})`);
      w.uint(f.value);
    }
    return;
  }
  writeObject(w, defs, def, v as Plain, where);
}

function writeField(w: KiwiWriter, defs: SchemaDef, f: KiwiFieldDef, v: unknown, where: string): void {
  const at = `${where}.${f.name}`;
  if (!f.isArray) return writeSingle(w, defs, f.type!, v, at);
  if (f.type === "byte" && v instanceof Uint8Array) {
    w.uint(v.length).bytes(v);
    return;
  }
  const list = Array.from(v as Iterable<unknown>);
  w.uint(list.length);
  list.forEach((x, i) => writeSingle(w, defs, f.type!, x, `${at}[${i}]`));
}

function writeObject(w: KiwiWriter, defs: SchemaDef, def: KiwiDefinition, v: Plain, where: string): void {
  if (def.kind === "STRUCT") {
    for (const f of def.fields) {
      if (v[f.name] === undefined) throw new Error(`falta ${where}.${f.name} (struct ${def.name})`);
      writeField(w, defs, f, v[f.name], where);
    }
    return;
  }
  const known = new Set(def.fields.map((f) => f.name));
  for (const k of Object.keys(v)) if (v[k] !== undefined && !known.has(k)) throw new Error(`${def.name} no tiene el campo ${k} (${where})`);
  for (const f of def.fields) {
    if (v[f.name] === undefined) continue;
    w.uint(f.value);
    writeField(w, defs, f, v[f.name], where);
  }
  w.uint(0);
}

/** Valor JS → mensaje Kiwi de la definición `root`. Lanza si el valor no encaja con el esquema. */
export function encodeKiwiMessage(defs: SchemaDef, root: string, value: Plain): Uint8Array {
  const def = defs.find((d) => d.name === root);
  if (!def) throw new Error(`el esquema no tiene ${root}`);
  const w = new KiwiWriter();
  writeObject(w, defs, def, value, root);
  return w.finish();
}

// Ayudantes para escribir esquemas a mano.
const enumDef = (name: string, values: readonly string[]): KiwiDefinition => ({
  name,
  kind: "ENUM",
  fields: values.map((v, i) => ({ name: v, type: null, isArray: false, value: i })),
});
/** Campos `"nombre:tipo"` o `"nombre:tipo[]"`; ids/posiciones 1, 2, 3… en orden. */
export function def(name: string, kind: Exclude<KiwiKind, "ENUM">, fields: readonly string[]): KiwiDefinition {
  return {
    name,
    kind,
    fields: fields.map((spec, i) => {
      const [fname, rawType] = spec.split(":") as [string, string];
      const isArray = rawType.endsWith("[]");
      return { name: fname, type: isArray ? rawType.slice(0, -2) : rawType, isArray, value: i + 1 };
    }),
  };
}
export { enumDef };

// ---------------------------------------------------------------------------
// 2 · Esquema sintético con los nombres de «Hechos»

export const NODE_TYPES = [
  "NONE", "DOCUMENT", "CANVAS", "GROUP", "FRAME", "BOOLEAN_OPERATION", "VECTOR", "STAR", "LINE", "ELLIPSE",
  "RECTANGLE", "REGULAR_POLYGON", "ROUNDED_RECTANGLE", "TEXT", "SLICE", "SYMBOL", "INSTANCE", "STICKY",
  "SHAPE_WITH_TEXT", "CONNECTOR", "CODE_BLOCK", "WIDGET", "STAMP", "MEDIA", "HIGHLIGHT", "SECTION",
  "SECTION_OVERLAY", "WASHI_TAPE", "VARIABLE", "TABLE", "COMPONENT_SET",
] as const;

const BLEND_MODES = [
  "PASS_THROUGH", "NORMAL", "DARKEN", "MULTIPLY", "LINEAR_BURN", "COLOR_BURN", "LIGHTEN", "SCREEN",
  "LINEAR_DODGE", "COLOR_DODGE", "OVERLAY", "SOFT_LIGHT", "HARD_LIGHT", "DIFFERENCE", "EXCLUSION", "HUE",
  "SATURATION", "COLOR", "LUMINOSITY",
];

export const FIG_SCHEMA: SchemaDef = [
  enumDef("MessageType", ["JOIN_START", "NODE_CHANGES", "USER_CHANGES", "JOIN_END"]),
  enumDef("NodePhase", ["CREATED", "REMOVED"]),
  enumDef("NodeType", NODE_TYPES),
  enumDef("BlendMode", BLEND_MODES),
  enumDef("PaintType", ["SOLID", "GRADIENT_LINEAR", "GRADIENT_RADIAL", "GRADIENT_ANGULAR", "GRADIENT_DIAMOND", "IMAGE", "EMOJI", "VIDEO", "NOISE", "TEXTURE", "PATTERN"]),
  enumDef("ImageScaleMode", ["STRETCH", "FIT", "FILL", "TILE"]),
  enumDef("EffectType", ["INNER_SHADOW", "DROP_SHADOW", "FOREGROUND_BLUR", "BACKGROUND_BLUR"]),
  enumDef("WindingRule", ["NONZERO", "ODD"]),
  enumDef("NumberUnits", ["RAW", "PIXELS", "PERCENT"]),
  enumDef("StrokeAlign", ["CENTER", "INSIDE", "OUTSIDE"]),
  enumDef("StrokeCap", ["NONE", "ROUND", "SQUARE", "ARROW_LINES", "ARROW_EQUILATERAL", "TRIANGLE_FILLED", "CIRCLE_FILLED", "DIAMOND_FILLED"]),
  enumDef("StrokeJoin", ["MITER", "BEVEL", "ROUND"]),
  enumDef("MaskType", ["ALPHA", "OUTLINE", "LUMINANCE"]),
  enumDef("TextAlignHorizontal", ["LEFT", "CENTER", "RIGHT", "JUSTIFIED"]),
  enumDef("TextAlignVertical", ["TOP", "CENTER", "BOTTOM"]),
  enumDef("TextAutoResize", ["NONE", "WIDTH_AND_HEIGHT", "HEIGHT", "TRUNCATE"]),
  enumDef("TextCase", ["ORIGINAL", "UPPER", "LOWER", "TITLE", "SMALL_CAPS", "SMALL_CAPS_FORCED"]),
  enumDef("TextDecoration", ["NONE", "UNDERLINE", "STRIKETHROUGH"]),
  enumDef("StackMode", ["NONE", "HORIZONTAL", "VERTICAL", "GRID"]),
  enumDef("StackAlign", ["MIN", "CENTER", "MAX", "SPACE_BETWEEN", "SPACE_EVENLY", "BASELINE", "STRETCH", "AUTO"]),
  enumDef("StackSize", ["FIXED", "RESIZE_TO_FIT", "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE"]),
  enumDef("StackWrap", ["NO_WRAP", "WRAP"]),
  enumDef("StackPositioning", ["AUTO", "ABSOLUTE"]),
  enumDef("ConstraintType", ["MIN", "CENTER", "MAX", "STRETCH", "SCALE"]),
  def("GUID", "STRUCT", ["sessionID:uint", "localID:uint"]),
  def("Color", "STRUCT", ["r:float", "g:float", "b:float", "a:float"]),
  def("Vector", "STRUCT", ["x:float", "y:float"]),
  def("Matrix", "STRUCT", ["m00:float", "m01:float", "m02:float", "m10:float", "m11:float", "m12:float"]),
  def("ParentIndex", "MESSAGE", ["guid:GUID", "position:string"]),
  def("ColorStop", "MESSAGE", ["color:Color", "position:float"]),
  def("Image", "MESSAGE", ["hash:byte[]", "name:string"]),
  def("Paint", "MESSAGE", ["type:PaintType", "color:Color", "opacity:float", "visible:bool", "blendMode:BlendMode", "stops:ColorStop[]", "transform:Matrix", "image:Image", "imageScaleMode:ImageScaleMode"]),
  def("Effect", "MESSAGE", ["type:EffectType", "color:Color", "offset:Vector", "radius:float", "spread:float", "visible:bool", "blendMode:BlendMode"]),
  def("Path", "MESSAGE", ["windingRule:WindingRule", "commandsBlob:uint"]),
  def("FontName", "MESSAGE", ["family:string", "style:string", "postscript:string"]),
  def("Number", "MESSAGE", ["value:float", "units:NumberUnits"]),
  def("GUIDPath", "MESSAGE", ["guids:GUID[]"]),
  def("TextData", "MESSAGE", ["characters:string", "characterStyleIDs:uint[]", "styleOverrideTable:NodeChange[]"]),
  def("SymbolData", "MESSAGE", ["symbolID:GUID", "symbolOverrides:NodeChange[]"]),
  def("ArcData", "MESSAGE", ["startingAngle:float", "endingAngle:float", "innerRadius:float"]),
  def("VectorData", "MESSAGE", ["vectorNetworkBlob:uint", "normalizedSize:Vector"]),
  def("NodeChange", "MESSAGE", [
    "guid:GUID", "phase:NodePhase", "parentIndex:ParentIndex", "type:NodeType", "name:string", "visible:bool",
    "locked:bool", "opacity:float", "blendMode:BlendMode", "size:Vector", "transform:Matrix", "fillPaints:Paint[]",
    "strokePaints:Paint[]", "strokeWeight:float", "strokeAlign:StrokeAlign", "strokeCap:StrokeCap",
    "strokeJoin:StrokeJoin", "dashPattern:float[]", "effects:Effect[]", "cornerRadius:float",
    "rectangleCornerRadiiIndependent:bool", "rectangleTopLeftCornerRadius:float",
    "rectangleTopRightCornerRadius:float", "rectangleBottomRightCornerRadius:float",
    "rectangleBottomLeftCornerRadius:float", "borderStrokeWeightsIndependent:bool", "borderTopWeight:float",
    "borderRightWeight:float", "borderBottomWeight:float", "borderLeftWeight:float", "frameMaskDisabled:bool",
    "mask:bool", "maskType:MaskType", "stackMode:StackMode", "stackSpacing:float", "stackPadding:float",
    "stackHorizontalPadding:float", "stackVerticalPadding:float", "stackPaddingRight:float",
    "stackPaddingBottom:float", "stackPrimaryAlignItems:StackAlign", "stackCounterAlignItems:StackAlign",
    "stackPrimarySizing:StackSize", "stackCounterSizing:StackSize", "stackWrap:StackWrap",
    "stackCounterSpacing:float", "stackChildPrimaryGrow:float", "stackChildAlignSelf:StackAlign",
    "stackPositioning:StackPositioning", "horizontalConstraint:ConstraintType",
    "verticalConstraint:ConstraintType", "minWidth:float", "maxWidth:float", "minHeight:float", "maxHeight:float",
    "fillGeometry:Path[]", "strokeGeometry:Path[]", "vectorData:VectorData", "textData:TextData",
    "fontName:FontName", "fontSize:float", "lineHeight:Number", "letterSpacing:Number",
    "textAlignHorizontal:TextAlignHorizontal", "textAlignVertical:TextAlignVertical",
    "textAutoResize:TextAutoResize", "textCase:TextCase", "textDecoration:TextDecoration", "maxLines:uint",
    "count:uint", "starInnerScale:float", "arcData:ArcData", "symbolData:SymbolData",
    "derivedSymbolData:NodeChange[]", "overriddenSymbolID:GUID", "internalOnly:bool", "backgroundColor:Color",
    "guidPath:GUIDPath", "styleID:uint",
  ]),
  def("Blob", "MESSAGE", ["bytes:byte[]"]),
  def("Message", "MESSAGE", ["type:MessageType", "sessionID:uint", "ackID:uint", "nodeChanges:NodeChange[]", "blobs:Blob[]"]),
];

// ---------------------------------------------------------------------------
// 3 · Mensajes

export interface Guid {
  sessionID: number;
  localID: number;
}
/** `NodeChange` en forma JS (nombres del esquema sintético). Campos libres para poder poner cualquier cosa. */
export type FixtureNode = Plain & { guid: Guid; type: string };
export interface FixtureMessage {
  type?: string;
  nodeChanges: FixtureNode[];
  blobs: { bytes: Uint8Array }[];
}

export const guid = (localID: number, sessionID = 0): Guid => ({ sessionID, localID });
export const IDENTITY = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
/** Matriz de traslación (y giro en grados, horario en pantalla como Figma/CSS). */
export function matrix(x: number, y: number, rotationDeg = 0) {
  const r = (rotationDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { m00: c, m01: -s, m02: x, m10: s, m11: c, m12: y };
}
export const color = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });
export const solid = (r: number, g: number, b: number, a = 1, extra: Plain = {}) => ({ type: "SOLID", color: color(r, g, b, a), opacity: 1, visible: true, ...extra });
/** Degradado lineal de izquierda a derecha (`transform` identidad en el espacio de la caja). */
export function linear(stops: [number, ReturnType<typeof color>][], transform = IDENTITY) {
  return { type: "GRADIENT_LINEAR", opacity: 1, visible: true, transform, stops: stops.map(([position, c]) => ({ position, color: c })) };
}
/** 40 hex → 20 bytes. */
export function hashBytes(hex: string): Uint8Array {
  if (!/^[0-9a-fA-F]{40}$/.test(hex)) throw new Error("hash de 40 hex");
  return Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));
}
export const imagePaint = (hashHex: string, imageScaleMode = "FILL") => ({ type: "IMAGE", opacity: 1, visible: true, image: { hash: hashBytes(hashHex) }, imageScaleMode });
export const dropShadow = (x: number, y: number, radius: number, c = color(0, 0, 0, 0.25)) => ({ type: "DROP_SHADOW", offset: { x, y }, radius, spread: 0, color: c, visible: true, blendMode: "NORMAL" });

export type PathCommand = ["Z"] | ["M", number, number] | ["L", number, number] | ["Q", number, number, number, number] | ["C", number, number, number, number, number, number];
/** `commandsBlob`: un byte de orden (0 Z, 1 M, 2 L, 3 Q, 4 C) + float32 LE. */
export function commandsBlob(cmds: readonly PathCommand[]): Uint8Array {
  const codes: Record<string, number> = { Z: 0, M: 1, L: 2, Q: 3, C: 4 };
  const nums = cmds.reduce((n, c) => n + c.length - 1, 0);
  const out = new Uint8Array(cmds.length + nums * 4);
  const view = new DataView(out.buffer);
  let p = 0;
  for (const [op, ...args] of cmds) {
    out[p++] = codes[op]!;
    for (const a of args as number[]) {
      view.setFloat32(p, a, true);
      p += 4;
    }
  }
  return out;
}

/** Posiciones ordenables por código de carácter (como las de Figma): "!", "\"", "#"… */
const position = (i: number) => String.fromCharCode(0x21 + (i % 90)).repeat(Math.floor(i / 90) + 1);

/**
 * Constructor de mensajes. `document()` se crea solo (guid 0:0). `page()` añade un `CANVAS`; `add()` una capa
 * hija con `parentIndex` y una posición mayor que la de sus hermanos anteriores (el primero queda abajo).
 * `node()` añade un `NodeChange` tal cual (para huérfanos, ciclos, `REMOVED`…).
 */
export class FigBuilder {
  readonly nodes: FixtureNode[] = [];
  readonly blobs: { bytes: Uint8Array }[] = [];
  readonly root: Guid;
  private nextId = 1;
  private children = new Map<string, number>();

  constructor(name = "Documento") {
    this.root = guid(0);
    this.nodes.push({ guid: this.root, type: "DOCUMENT", name, phase: "CREATED" });
  }

  /** Siguiente guid libre (sesión 0). */
  id(): Guid {
    return guid(this.nextId++);
  }

  node(n: FixtureNode): Guid {
    this.nodes.push(n);
    return n.guid;
  }

  add(parent: Guid, type: string, props: Plain = {}): Guid {
    const g = (props.guid as Guid | undefined) ?? this.id();
    const key = `${parent.sessionID}:${parent.localID}`;
    const i = this.children.get(key) ?? 0;
    this.children.set(key, i + 1);
    this.nodes.push({ phase: "CREATED", visible: true, opacity: 1, transform: IDENTITY, ...props, guid: g, type, parentIndex: { guid: parent, position: position(i) } });
    return g;
  }

  page(name: string, props: Plain = {}): Guid {
    return this.add(this.root, "CANVAS", { name, backgroundColor: color(0.96, 0.96, 0.96), ...props });
  }

  /** Añade un blob y devuelve su índice (para `commandsBlob` de `fillGeometry`/`strokeGeometry`). */
  blob(bytes: Uint8Array): number {
    this.blobs.push({ bytes });
    return this.blobs.length - 1;
  }

  /** `[{ windingRule, commandsBlob }]` listo para `fillGeometry`. */
  geometry(cmds: readonly PathCommand[], windingRule: "NONZERO" | "ODD" = "NONZERO") {
    return [{ windingRule, commandsBlob: this.blob(commandsBlob(cmds)) }];
  }

  message(): FixtureMessage {
    return { type: "NODE_CHANGES", nodeChanges: [...this.nodes], blobs: [...this.blobs] };
  }
}

/** Mensaje pequeño y variado: 2 páginas, frame con auto layout, rect, texto, vector, imagen y componente + instancia. */
export function sampleMessage(opts: { imageHash?: string } = {}): FixtureMessage {
  const b = new FigBuilder("Muestra");
  const p1 = b.page("Portada");
  const frame = b.add(p1, "FRAME", {
    name: "Tarjeta", size: { x: 320, y: 200 }, transform: matrix(40, 40), fillPaints: [solid(1, 1, 1)], cornerRadius: 12,
    stackMode: "VERTICAL", stackSpacing: 8, stackPadding: 16, effects: [dropShadow(0, 4, 12)],
  });
  b.add(frame, "TEXT", {
    name: "Título", size: { x: 288, y: 24 }, transform: matrix(16, 16), fillPaints: [solid(0.07, 0.07, 0.07)],
    textData: { characters: "Hola Figma" }, fontName: { family: "Inter", style: "Bold", postscript: "" }, fontSize: 20,
    textAutoResize: "HEIGHT", lineHeight: { value: 120, units: "PERCENT" },
  });
  b.add(frame, "RECTANGLE", { name: "Bloque", size: { x: 288, y: 40 }, transform: matrix(16, 48), fillPaints: [solid(0.2, 0.4, 1)] });
  if (opts.imageHash) b.add(p1, "RECTANGLE", { name: "Foto", size: { x: 120, y: 90 }, transform: matrix(400, 40), fillPaints: [imagePaint(opts.imageHash)] });
  b.add(p1, "VECTOR", {
    name: "Triángulo", size: { x: 100, y: 100 }, transform: matrix(40, 280), fillPaints: [solid(1, 0.3, 0.3)],
    fillGeometry: b.geometry([["M", 0, 100], ["L", 50, 0], ["L", 100, 100], ["Z"]]),
  });
  const p2 = b.page("Componentes");
  const symbol = b.add(p2, "SYMBOL", { name: "Botón", size: { x: 120, y: 40 }, transform: matrix(0, 0), fillPaints: [solid(0, 0, 0)], cornerRadius: 8 });
  b.add(symbol, "TEXT", { name: "Etiqueta", size: { x: 80, y: 20 }, transform: matrix(20, 10), fillPaints: [solid(1, 1, 1)], textData: { characters: "OK" }, fontName: { family: "Inter", style: "Regular", postscript: "" }, fontSize: 14 });
  b.add(p2, "INSTANCE", { name: "Botón", size: { x: 120, y: 40 }, transform: matrix(0, 80), symbolData: { symbolID: symbol, symbolOverrides: [] } });
  return b.message();
}

/** Mensaje → bytes Kiwi con `FIG_SCHEMA` (o el esquema que se pase). */
export function encodeFigMessage(message: FixtureMessage | Plain, schema: SchemaDef = FIG_SCHEMA): Uint8Array {
  return encodeKiwiMessage(schema, "Message", message as Plain);
}

// ---------------------------------------------------------------------------
// 4 · Contenedores

export type Compression = "deflate" | "zlib" | "zstd" | "none";
const MAGIC_BYTES = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function compress(data: Uint8Array, how: Compression, level?: number): Uint8Array {
  if (how === "none") return data;
  if (how === "deflate") return new Uint8Array(deflateRawSync(data, level === undefined ? {} : { level }));
  if (how === "zlib") return new Uint8Array(deflateSync(data, level === undefined ? {} : { level }));
  return new Uint8Array(zstdCompressSync(data));
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const le32 = (n: number) => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
const le16 = (n: number) => Uint8Array.of(n & 255, (n >>> 8) & 255);

/** Bajo nivel: prelude (8 bytes ASCII) + versión + trozos `[longitud][datos]` tal cual. */
export function canvasFromChunks(chunks: readonly Uint8Array[], opts: { prelude?: string; version?: number } = {}): Uint8Array {
  const prelude = opts.prelude ?? "fig-kiwi";
  return concat([MAGIC_BYTES(prelude), le32(opts.version ?? 48), ...chunks.flatMap((c) => [le32(c.length), c])]);
}

export interface CanvasOptions {
  /** "fig-kiwi" (por defecto), "fig-jam." (FigJam), "fig-deck" (Slides) u otra cosa. */
  prelude?: string;
  version?: number;
  /** Por defecto "deflate" (en bruto), como Figma. */
  schemaCompression?: Compression;
  /** Por defecto "zstd" (los `.fig` recientes); "deflate" para los antiguos. */
  messageCompression?: Compression;
  schema?: SchemaDef;
  /** Sustituyen al esquema/mensaje codificados (sin comprimir: se comprimen con las opciones de arriba). */
  schemaBytes?: Uint8Array;
  messageBytes?: Uint8Array;
  /** Trozos de más (se ignoran al leer). */
  extraChunks?: Uint8Array[];
}

/** `canvas.fig` (o binario `fig-kiwi` en bruto / del portapapeles) con el mensaje. */
export function figCanvas(message: FixtureMessage | Plain, opts: CanvasOptions = {}): Uint8Array {
  const schema = opts.schema ?? FIG_SCHEMA;
  const schemaBytes = opts.schemaBytes ?? encodeKiwiSchema(schema);
  const messageBytes = opts.messageBytes ?? encodeFigMessage(message, schema);
  return canvasFromChunks(
    [compress(schemaBytes, opts.schemaCompression ?? "deflate"), compress(messageBytes, opts.messageCompression ?? "zstd"), ...(opts.extraChunks ?? [])],
    opts,
  );
}

export interface ZipInput {
  name: string;
  data: Uint8Array;
  /** "store" (por defecto, como Figma) o "deflate". */
  method?: "store" | "deflate";
  /** Falsificaciones para pruebas hostiles (directorio central y cabecera local). */
  crc?: number;
  flags?: number;
  methodCode?: number;
  size?: number;
  compressedSize?: number;
  localOffset?: number;
}

export interface ZipOptions {
  comment?: string;
  /** Añade un localizador de EOCD64 justo antes del EOCD. */
  eocd64Locator?: boolean;
  /** Falsifica campos del EOCD. */
  eocd?: Partial<{ disk: number; cdDisk: number; entriesHere: number; entries: number; cdSize: number; cdOffset: number }>;
}

export const crc32 = (data: Uint8Array): number => zlibCrc32(data) >>> 0;

/** ZIP en memoria (stored o deflate), con directorio central y EOCD. */
export function zipFile(entries: readonly ZipInput[], opts: ZipOptions = {}): Uint8Array {
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const deflate = e.method === "deflate";
    const body = deflate ? new Uint8Array(deflateRawSync(e.data)) : e.data;
    const method = e.methodCode ?? (deflate ? 8 : 0);
    const crc = e.crc ?? crc32(e.data);
    const flags = e.flags ?? 0x800;
    const size = e.size ?? e.data.length;
    const csize = e.compressedSize ?? body.length;
    const local = concat([le32(0x04034b50), le16(20), le16(flags), le16(method), le16(0), le16(0x21), le32(crc), le32(csize), le32(size), le16(name.length), le16(0), name, body]);
    central.push(concat([le32(0x02014b50), le16(20), le16(20), le16(flags), le16(method), le16(0), le16(0x21), le32(crc), le32(csize), le32(size), le16(name.length), le16(0), le16(0), le16(0), le16(0), le32(0), le32(e.localOffset ?? offset), name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = concat(central);
  const comment = new TextEncoder().encode(opts.comment ?? "");
  const f = { disk: 0, cdDisk: 0, entriesHere: entries.length, entries: entries.length, cdSize: cd.length, cdOffset: offset, ...opts.eocd };
  const locator = opts.eocd64Locator ? concat([le32(0x07064b50), new Uint8Array(16)]) : new Uint8Array(0);
  const eocd = concat([le32(0x06054b50), le16(f.disk), le16(f.cdDisk), le16(f.entriesHere), le16(f.entries), le32(f.cdSize), le32(f.cdOffset), le16(comment.length), comment]);
  return concat([...locals, cd, locator, eocd]);
}

export interface FigFileOptions {
  canvas?: CanvasOptions;
  /** Bytes de imágenes (se guardan como `images/<sha1>`) o pares nombre → bytes para nombres a mano. */
  images?: readonly Uint8Array[] | Record<string, Uint8Array>;
  /** `meta.json · file_name`. `null` = sin `meta.json`. */
  fileName?: string | null;
  method?: "store" | "deflate";
  /** Entradas de más (al final). */
  extra?: ZipInput[];
}

/** `.fig` de «Guardar copia local»: ZIP con `canvas.fig`, `meta.json`, `thumbnail.png` e `images/`. */
export function figFile(message: FixtureMessage | Plain, opts: FigFileOptions = {}): Uint8Array {
  const method = opts.method ?? "store";
  const entries: ZipInput[] = [{ name: "canvas.fig", data: figCanvas(message, opts.canvas), method }];
  if (opts.fileName !== null) entries.push({ name: "meta.json", data: new TextEncoder().encode(JSON.stringify({ client_meta: {}, file_name: opts.fileName ?? "Diseño" })), method });
  entries.push({ name: "thumbnail.png", data: pngBytes(2, 2, [200, 200, 200, 255]), method });
  const images = opts.images ?? [];
  const named = Array.isArray(images) ? (images as Uint8Array[]).map((b) => [`images/${sha1Hex(b)}`, b] as const) : Object.entries(images);
  for (const [name, data] of named) entries.push({ name, data, method });
  entries.push(...(opts.extra ?? []));
  return zipFile(entries);
}

// ---------------------------------------------------------------------------
// 5 · Portapapeles

/** El `text/html` que Figma pone al copiar: `(figmeta)` con JSON en base64 y `(figma)` con el binario. */
export function clipboardHtml(buffer: Uint8Array, opts: { meta?: Plain | null; lineBreakEvery?: number } = {}): string {
  let b64 = Buffer.from(buffer).toString("base64");
  if (opts.lineBreakEvery) b64 = b64.replace(new RegExp(`(.{${opts.lineBreakEvery}})`, "g"), "$1\n");
  const meta = opts.meta === null ? "" : `<span data-metadata="<!--(figmeta)${Buffer.from(JSON.stringify(opts.meta ?? { fileKey: "AbCdEf123", pasteID: 1, dataType: "scene" })).toString("base64")}(/figmeta)-->"></span>`;
  return `<meta charset="utf-8"><div>${meta}<span data-buffer="<!--(figma)${b64}(/figma)-->"></span></div><span style="white-space:pre-wrap;">Capa</span>`;
}

/** HTML de portapapeles con el mensaje (binario `fig-kiwi` con su esquema; mensaje en deflate por defecto). */
export function pasteHtml(message: FixtureMessage | Plain, canvas: CanvasOptions = {}, html: Parameters<typeof clipboardHtml>[1] = {}): string {
  return clipboardHtml(figCanvas(message, { messageCompression: "deflate", ...canvas }), html);
}

// ---------------------------------------------------------------------------
// 6 · Imágenes

export const sha1Hex = (bytes: Uint8Array): string => createHash("sha1").update(bytes).digest("hex");

/** PNG RGBA válido de un color (lo reconoce `sniffImage`). */
export function pngBytes(w: number, h: number, rgba: readonly [number, number, number, number] | readonly number[]): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const td = concat([MAGIC_BYTES(type), data]);
    const be = (n: number) => Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
    return concat([be(data.length), td, be(crc32(td))]);
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgba.slice(0, 4), y * (1 + w * 4) + 1 + x * 4);
  return concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array(0))]);
}
