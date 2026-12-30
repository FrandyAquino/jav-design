import { dataDocumentProblem, dataNodeProblem } from "./dataNode.ts";
import { ChartSchema } from "./chart.ts";
import { TableSchema } from "./table.ts";
import { RESPONSIVE_KEYS } from "./responsiveProps.ts";
import { responsiveProblem, repairResponsive } from "./responsive.ts";
import { normalizeInteractiveStates } from "./interactiveStates.ts";
import { MotionSchema, motionProblem } from "./motion.ts";
import { CodeLayerSchema, codeLayerProblem, repairCodeLayers } from "./codeLayer.ts";
import { PrototypeLinksSchema, prototypeSources } from "./prototype.ts";
import { slideTransitionProblem } from "./slideTransition.ts";
import { disallowedWebFrameKeys, namesRejectedWebHost, WebFrameSchema, webFramePropProblem } from "./webFrame.ts";
import { z } from "zod";
import { CommentsSchema } from "./comments.ts";
import { MAX_PAGES, migrateDocument } from "./pages.ts";
import { fontFaceKey, fontWeightDescriptor, FONT_WEIGHT_RANGE_MESSAGE, isFontWeightRange, MAX_FONT_BYTES, MAX_FONTS, MAX_FONTS_TOTAL_BYTES, sniffFontHead } from "./fontInfo.ts";
import { MAX_BLUR, MAX_FILLS, MAX_IMAGE_FILLS, MAX_SHADOWS, MAX_STOPS, MAX_STROKES, maxTextureSize } from "./paints.ts";
import { MAX_SHADER_COLORS, MAX_SHADER_SEED, MIN_SHADER_COLORS } from "./shaders.ts";
import { isSafeColor, isSafeFont, isSafeFontFile, isSafeHref, isSafeIdent, isSafePageName, isSafeSrc, isSafeStopColor, isSafeText, isSafeThemeId, isSafeThemeName, RESERVED_KEYS } from "./safe.ts";
import { disallowedGroupKeys, groupPropProblem } from "./group.ts";
import { isPathDataError, parsePathData } from "./path.ts";
import { disallowedVectorKeys, MAX_COORD, MAX_PATH_DATA, MAX_PATH_POINTS, MAX_POINT_COUNT, MAX_SUBPATHS, MIN_INNER_RADIUS, MIN_POINT_COUNT, pathPointTotal, vectorPropProblem } from "./vector.ts";
import { walk } from "./tree.ts";
import { breakComponentCycles, componentCycleMessage, componentCycles } from "./componentCycles.ts";
import { isValidCrop } from "./crop.ts";
import { CROP_RANGE_MESSAGE, cropMaskPropProblem, disallowedCropMaskKeys, withoutMask } from "./mask.ts";
import { disallowedLayoutGridKeys, LayoutGridSchema, layoutGridProblem, PageGuidesSchema, parsePageGuides } from "./canvasGuides.ts";
import { disallowedNoteKeys, notePropProblem } from "./note.ts";
import { disallowedSpeakerNotesKeys, MAX_SPEAKER_NOTES, SPEAKER_NOTES_CONTROL_MESSAGE, SPEAKER_NOTES_LENGTH_MESSAGE, speakerNotesProblem, speakerNotesPropProblem } from "./speakerNotes.ts";
import { ImportReceiptSchema, importReceiptPropProblem } from "./importReceipt.ts";
import { devAnnotationProblem, devHandoffPropProblem, DEV_ANNOTATION_MAX } from './devHandoff.ts';
import { DevRequirementsSchema, devRequirementsPropProblem } from './devRequirements.ts';
import { TextRunsSchema, overrideTextRunsProblem, textRunsPropProblem } from './textRuns.ts';
import { effectiveTextRunsProblem } from './textRunsEffective.ts';
import { codeConnectProblem, codeConnectPropProblem, checkCodeConnect } from './codeConnect.ts';
import { MAX_AXIS_VALUES, MAX_VARIANT_AXES, VARIANT_NAME_MAX } from "./componentVariants.ts";
import { MAX_COMPONENT_PROPS, MAX_PROP_TEXT, MAX_SWAP_PREFERRED, PROP_ID, RESERVED_PROP_IDS, repairComponentModel } from "./componentProps.ts";
import { BLEND_MODES, EXPORT_FORMATS, EXPORT_SCALES, GRADIENT_COLOR_SPACES, SHADERS, TEXTURES } from "./types.ts";
import { LibrariesSchema, LibraryInfoSchema, LibraryRefSchema, PageLibrarySchema, repairLibraries } from "../library/shared.ts";
import { STATIC_SEMANTICS } from "./types.ts";
import type { DocumentFont, JavDocument, JavDocumentV1, JavNode, JavPage, NodeProps, NodeType, StrokeSide, ThemeAxis, Variable } from "./types.ts";


/** Primer segmento reservado de un id o clave (`instancia/hijo`, `a.b`), o `undefined`. */
export function reservedSegment(key: string): string | undefined {
  return key.split(/[/.]/).find((part) => RESERVED_KEYS.has(part));
}

export const reservedKeyMessage = (key: string) =>
  `"${reservedSegment(key) ?? key}" es un nombre reservado: no se puede usar como id, alias, variable ni clave de overrides`;

const notReserved = (s: string) => reservedSegment(s) === undefined;
const nodeId = (message: string) =>
  z.string().regex(/^[\w-]+$/, message).refine(notReserved, { error: (iss) => reservedKeyMessage(String(iss.input)) });
const overrideKey = z
  .string()
  .regex(/^[\w/-]+$/, "id de hijo inválido")
  .refine(notReserved, { error: (iss) => reservedKeyMessage(String(iss.input)) });

const varRef = z
  .string()
  .regex(/^\$[\w.-]+$/, "referencia de variable inválida, usa $nombre")
  .refine((s) => notReserved(s.slice(1)), { error: (iss) => reservedKeyMessage(String(iss.input).slice(1)) });
const num = z.union([z.number(), varRef]);

/**
 * Zod descarta en silencio la clave `__proto__` de un registro: se rechaza antes, con mensaje, para que
 * un `theme` o unos `values` manipulados no pasen por válidos con menos claves de las que traían.
 */
const noReservedKeys = <T extends z.ZodType>(schema: T) =>
  z
    .custom<unknown>(
      (v) => !v || typeof v !== "object" || !Object.keys(v).some((k) => RESERVED_KEYS.has(k)),
      { error: "clave reservada (__proto__, constructor, prototype)" },
    )
    .pipe(schema);

export const THEME_ID_MESSAGE = "usa minúsculas, números y guiones (máx. 32), empezando por letra";
const themeIdSchema = z.string().refine(isSafeThemeId, `id inválido: ${THEME_ID_MESSAGE}`);
const themeTheme = noReservedKeys(
  z.record(themeIdSchema, themeIdSchema).refine((r) => Object.keys(r).length <= 4, "máximo 4 ejes"),
);
const color = z.string().refine(isSafeColor, "color inválido: usa $variable, #hex, rgb()/hsl()/oklch() o un degradado (sin url(), comillas ni ;)");
const ident = (what: string) => z.string().refine(isSafeIdent, `${what} inválido: solo letras, números, espacios, _ y -`);
const size = z.union([z.number().nonnegative(), z.literal("fill"), z.literal("hug")]);
const LIMIT_MESSAGE = "entre 0 y 100000";
// Tope de mín./máx.: un número enorme no rompe nada, pero no tiene sentido en un lienzo y es un valor manipulado.
const sizeLimit = z.number({ error: LIMIT_MESSAGE }).min(0, LIMIT_MESSAGE).max(100000, LIMIT_MESSAGE);

export const STROKE_SIDES = ["top", "right", "bottom", "left"] as const satisfies readonly StrokeSide[];

const SIDES_MESSAGE = "usa top, right, bottom o left sin repetir";
const strokeSides = z
  .array(z.unknown(), { error: SIDES_MESSAGE })
  .refine((a) => a.length > 0, "no puede estar vacío; para quitar el borde usa stroke: null")
  .refine(
    (a): a is StrokeSide[] =>
      a.length === 0 ||
      (a.length <= 4 && new Set(a).size === a.length && a.every((v) => (STROKE_SIDES as readonly unknown[]).includes(v))),
    SIDES_MESSAGE,
  );

// Los agentes prueban la forma CSS de 3 valores; sin este mensaje solo verían «Invalid input».
const PADDING_MESSAGE = "usa un número, [vertical, horizontal] o [arriba, derecha, abajo, izquierda]";
const SRC_MESSAGE = "src inválido: usa https://…, data:image/…;base64 o una ruta relativa";
const src = z.string().refine(isSafeSrc, SRC_MESSAGE);

export const BLEND_MESSAGE = `blendMode inválido: usa ${BLEND_MODES.slice(0, -1).join(", ")} o ${BLEND_MODES[BLEND_MODES.length - 1]}`;
const blendMode = z.enum(BLEND_MODES, { error: BLEND_MESSAGE });
const unit = (what: string) => z.number({ error: `${what}: entre 0 y 1` }).min(0, `${what}: entre 0 y 1`).max(1, `${what}: entre 0 y 1`);

const hasReservedKey = (v: unknown, depth = 0): boolean =>
  depth < 8 && !!v && typeof v === "object" &&
  Object.keys(v).some((k) => RESERVED_KEYS.has(k) || hasReservedKey((v as Record<string, unknown>)[k], depth + 1));

/**
 * Valida con el esquema que elige `pick` según la forma del valor (string, lista u objeto) y deja los
 * mensajes de ese esquema. Una `z.union` daría «Invalid input» sin decir qué falla, y estos mensajes los leen los agentes.
 */
const byShape = (pick: (v: unknown) => z.ZodType | string) =>
  z.unknown().superRefine((v, ctx) => {
    if (hasReservedKey(v)) {
      ctx.addIssue({ code: "custom", message: "clave reservada (__proto__, constructor, prototype)" });
      return;
    }
    const schema = pick(v);
    if (typeof schema === "string") {
      ctx.addIssue({ code: "custom", message: schema });
      return;
    }
    const r = schema.safeParse(v);
    if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: "custom", message: i.message, path: [...i.path] });
  });

const kindOf = (v: unknown) => (typeof v === "string" ? "string" : Array.isArray(v) ? "array" : v && typeof v === "object" ? "object" : "other");

const stopColor = z.string().superRefine((v, ctx) => {
  if (!isSafeColor(v)) ctx.addIssue({ code: "custom", message: "color inválido: usa $variable, #hex o rgb()/hsl()/oklch()" });
  else if (!isSafeStopColor(v)) ctx.addIssue({ code: "custom", message: "una parada no puede ser un degradado" });
});
const stopSchema = byShape((v) =>
  typeof v === "string" ? stopColor : z.object({ color: stopColor, position: unit("position") }).strict(),
);
const imagePosition = z.tuple([unit("position"), unit("position")]);
const paintBase = { opacity: unit("opacity").optional(), blendMode: blendMode.optional(), visible: z.boolean().optional() };
const STOPS_MESSAGE = `entre 2 y ${MAX_STOPS} paradas`;
const SHADER_COLORS_MESSAGE = `colors: entre ${MIN_SHADER_COLORS} y ${MAX_SHADER_COLORS} colores`;
const SHADER_SEED_MESSAGE = `seed: un entero entre 0 y ${MAX_SHADER_SEED}`;
const HEX6 = /^#[0-9a-f]{6}$/i;
const tileDimension = z.number().min(1).max(MAX_COORD);
const gradientShape = {
  ...paintBase,
  stops: z.array(stopSchema, { error: STOPS_MESSAGE }).min(2, STOPS_MESSAGE).max(MAX_STOPS, STOPS_MESSAGE),
  angle: z.number().optional(),
  center: z.tuple([unit("center"), unit("center")]).optional(),
  size: z.tuple([z.number().gt(0, "size: entre 0 y 4").max(4, "size: entre 0 y 4"), z.number().gt(0, "size: entre 0 y 4").max(4, "size: entre 0 y 4")]).optional(),
  tile: z.tuple([tileDimension, tileDimension]).optional(),
  colorSpace: z.enum(GRADIENT_COLOR_SPACES).optional(),
};
const PAINT_SCHEMAS: Record<string, z.ZodType> = {
  solid: z.object({ ...paintBase, type: z.literal("solid"), color }).strict(),
  linear: z.object({ ...gradientShape, type: z.literal("linear") }).strict(),
  radial: z.object({ ...gradientShape, type: z.literal("radial") }).strict(),
  angular: z.object({ ...gradientShape, type: z.literal("angular") }).strict(),
  image: z.object({ ...paintBase, type: z.literal("image"), src, fit: z.enum(["cover", "contain", "stretch"]).optional(), position: imagePosition.optional() }).strict(),
  texture: z.object({
    ...paintBase,
    type: z.literal("texture"),
    texture: z.enum(TEXTURES, { error: `texture: usa ${TEXTURES.join(", ")}` }),
    color: stopColor.optional(),
    size: z.number().min(1, "size: entre 1 y 400").max(400, "size: entre 1 y 400").optional(),
    weight: z.number().min(0.5, "weight: entre 0.5 y 400").max(400, "weight: entre 0.5 y 400").optional(),
    angle: z.number().optional(),
    center: z.tuple([unit("center"), unit("center")]).optional(),
  }).strict().refine((p) => p.texture !== "grain" || p.color === undefined || HEX6.test(p.color), "el color de grain es un #rrggbb (sin $variable)")
    .refine((p) => (p.size ?? 1) <= maxTextureSize(p.texture), "size de grain: entre 1 y 40"),
  shader: z.object({
    ...paintBase,
    type: z.literal("shader"),
    shader: z.enum(SHADERS, { error: `shader: usa ${SHADERS.join(", ")}` }),
    colors: z.array(z.string().regex(HEX6, "colors: cada color es un #rrggbb (sin $variable)")).min(MIN_SHADER_COLORS, SHADER_COLORS_MESSAGE).max(MAX_SHADER_COLORS, SHADER_COLORS_MESSAGE).optional(),
    scale: z.number().min(0.25, "scale: entre 0.25 y 4").max(4, "scale: entre 0.25 y 4").optional(),
    intensity: unit("intensity").optional(),
    angle: z.number().min(-360, "angle: entre -360 y 360").max(360, "angle: entre -360 y 360").optional(),
    seed: z.number().int().min(0, SHADER_SEED_MESSAGE).max(MAX_SHADER_SEED, SHADER_SEED_MESSAGE).optional(),
  }).strict(),
};
const PAINT_TYPE_MESSAGE = "type de relleno inválido: usa solid, linear, radial, angular, image, texture o shader";
const paintSchema = (v: unknown) => {
  const type = (v as { type?: unknown }).type;
  return typeof type === "string" && Object.hasOwn(PAINT_SCHEMAS, type) ? PAINT_SCHEMAS[type] : PAINT_TYPE_MESSAGE;
};
const fillItem = byShape((v) => (kindOf(v) === "string" ? color : kindOf(v) === "object" ? paintSchema(v) : "cada capa es un color o un objeto con type"));
const fillList = z
  .array(fillItem)
  .min(1, "la lista no puede estar vacía; para quitar el relleno usa fill: null")
  .max(MAX_FILLS, `máximo ${MAX_FILLS} capas`)
  .refine(
    (list) => list.filter((p) => !!p && typeof p === "object" && (p as { type?: unknown }).type === "image").length <= MAX_IMAGE_FILLS,
    `máximo ${MAX_IMAGE_FILLS} imágenes`,
  );
const fillSchema = byShape((v) => {
  const kind = kindOf(v);
  if (kind === "string") return color;
  if (kind === "array") return fillList;
  if (kind === "object") return paintSchema(v);
  return "fill: usa un color, $variable, un degradado CSS, una capa {type, …} o una lista de capas";
});

const isDashed = (s: unknown) => {
  const style = (s as { style?: unknown } | null)?.style;
  return style === "dashed" || style === "dotted";
};
const strokeObject = z
  .object({
    color,
    width: num,
    sides: strokeSides.optional(),
    align: z.enum(["inside", "center", "outside"]).optional(),
    style: z.enum(["solid", "dashed", "dotted"]).optional(),
    boxEdge: z.literal(true).optional(),
    visible: z.boolean().optional(),
  })
  .strict()
  .refine((s) => !(isDashed(s) && s.sides !== undefined && !s.boxEdge), "un borde discontinuo o punteado va en los cuatro lados (quita sides)");
const strokeSchema = byShape((v) =>
  kindOf(v) === "array"
    ? z
        .array(strokeObject)
        .min(1, "la lista no puede estar vacía; para quitar el borde usa stroke: null")
        .max(MAX_STROKES, `máximo ${MAX_STROKES} bordes`)
        .refine((list) => list.filter((s) => isDashed(s) && !s.boxEdge).length <= 1, "solo un borde discontinuo o punteado por capa")
    : strokeObject,
);

const shadowObject = z
  .object({
    x: z.number(),
    y: z.number(),
    blur: z.number().min(0),
    spread: z.number().optional(),
    color,
    inset: z.boolean().optional(),
    visible: z.boolean().optional(),
  })
  .strict();
const shadowSchema = byShape((v) =>
  kindOf(v) === "array"
    ? z
        .array(shadowObject)
        .min(1, "la lista no puede estar vacía; para quitar la sombra usa shadow: null")
        .max(MAX_SHADOWS, `máximo ${MAX_SHADOWS} sombras`)
    : shadowObject,
);

const BLUR_MESSAGE = `entre 0 y ${MAX_BLUR} px`;
const blurValue = byShape((v) => (typeof v === "number" ? z.number().min(0, BLUR_MESSAGE).max(MAX_BLUR, BLUR_MESSAGE) : varRef));

export const HREF_MESSAGE = "href inválido: usa https://, mailto:, tel:, #ancla o una ruta que empiece por /";

export const ROTATION_MESSAGE = "rotation inválido: grados entre -360 y 360 (positivo = sentido horario)";
// z.number de zod 4 ya rechaza NaN e Infinity (con el mismo mensaje).
const rotation = z.number({ error: ROTATION_MESSAGE }).min(-360, ROTATION_MESSAGE).max(360, ROTATION_MESSAGE);

export const NODE_TYPES = ["table", "frame", "group", "rect", "ellipse", "text", "image", "icon", "instance", "path", "polygon", "star"] as const satisfies readonly NodeType[];
/** Cada tipo de `NodeType` está en `NODE_TYPES` (el `satisfies` de arriba solo comprueba lo contrario). */
const allNodeTypes: [NodeType] extends [(typeof NODE_TYPES)[number]] ? true : false = true;
void allNodeTypes;

// Geometría de vectores (spec 020 · D1): números puros, sin $variables (no hay ruta a CSS).
const COORD_MESSAGE = `coordenada inválida: un número entre -${MAX_COORD} y ${MAX_COORD}`;
const coord = z.number({ error: COORD_MESSAGE }).finite(COORD_MESSAGE).min(-MAX_COORD, COORD_MESSAGE).max(MAX_COORD, COORD_MESSAGE);
const HANDLE_MESSAGE = "manejador inválido: usa [dx, dy]";
const handle = z.tuple([coord, coord], { error: HANDLE_MESSAGE });
const pathPoint = z
  .object({ x: coord, y: coord, in: handle.optional(), out: handle.optional(), type: z.enum(["corner", "smooth"], { error: 'type: usa "corner" o "smooth"' }).optional() })
  .strict();
const POINTS_MESSAGE = "un subtrayecto necesita una lista de puntos {x, y}";
const subPath = z
  .object({ points: z.array(pathPoint, { error: POINTS_MESSAGE }).min(1, POINTS_MESSAGE), closed: z.boolean().optional() })
  .strict();
const SUBPATHS_MESSAGE = `entre 1 y ${MAX_SUBPATHS} subtrayectos`;
const pathsSchema = z
  .array(subPath, { error: 'usa una lista de subtrayectos [{ points: [{x, y}, …], closed? }]' })
  .min(1, SUBPATHS_MESSAGE)
  .max(MAX_SUBPATHS, `máximo ${MAX_SUBPATHS} subtrayectos por trazado`)
  .superRefine((paths, ctx) => {
    const total = pathPointTotal(paths);
    if (total > MAX_PATH_POINTS) ctx.addIssue({ code: "custom", message: `máximo ${MAX_PATH_POINTS} puntos por trazado (hay ${total})` });
  });
const VIEWBOX_MESSAGE = "viewBox: usa [minX, minY, ancho, alto] con ancho y alto ≥ 0";
const viewBox = z
  .tuple([coord, coord, coord, coord], { error: VIEWBOX_MESSAGE })
  .refine((v) => v[2] >= 0 && v[3] >= 0, VIEWBOX_MESSAGE);
const POINT_COUNT_MESSAGE = `pointCount: un entero entre ${MIN_POINT_COUNT} y ${MAX_POINT_COUNT}`;
const INNER_RADIUS_MESSAGE = `innerRadius: entre ${MIN_INNER_RADIUS} y 1 (fracción del radio exterior)`;
const ARROW_MESSAGE = "usa none, line, triangle, circle, diamond o bar";
const arrowHead = z.enum(["none", "line", "triangle", "circle", "diamond", "bar"], { error: ARROW_MESSAGE });

const cropNumber = z.number({ error: CROP_RANGE_MESSAGE }).finite(CROP_RANGE_MESSAGE);

// Spec 031 · D2: variantes y propiedades de componente. Ids = nombre de la prop React (camelCase, no reservado).
const PROP_ID_MESSAGE = "id inválido: camelCase de 1 a 32 letras o números, empezando por minúscula (\"mostrarIcono\")";
const propId = z
  .string({ error: PROP_ID_MESSAGE })
  .regex(PROP_ID, PROP_ID_MESSAGE)
  .refine((s) => !RESERVED_PROP_IDS.has(s), { error: (iss) => `"${String(iss.input)}" es un nombre reservado: elige otro id` });
const ONE_LINE = /^[^\p{Cc}\u2028\u2029]*$/u;
const shortName = (what: string, max: number) => {
  const message = `${what}: de 1 a ${max} caracteres en una línea`;
  return z
    .string({ error: message })
    .refine((s) => s.trim().length > 0 && s.length <= max && ONE_LINE.test(s), message);
};
const axisValue = shortName("valor de variante", VARIANT_NAME_MAX);
const variantAxis = z
  .object({
    id: propId,
    name: shortName("nombre del eje", VARIANT_NAME_MAX),
    values: z
      .array(axisValue, { error: "values: una lista de valores" })
      .min(1, `values: entre 1 y ${MAX_AXIS_VALUES} valores`)
      .max(MAX_AXIS_VALUES, `values: entre 1 y ${MAX_AXIS_VALUES} valores`),
  })
  .strict();
const variantSetSchema = z
  .object({
    states: z.object({
      hover: noReservedKeys(z.record(propId, axisValue)).optional(),
      pressed: noReservedKeys(z.record(propId, axisValue)).optional(),
      focus: noReservedKeys(z.record(propId, axisValue)).optional(),
    }).strict().optional(),
    axes: z
      .array(variantAxis, { error: "axes: una lista de ejes {id, name, values}" })
      .min(1, `axes: entre 1 y ${MAX_VARIANT_AXES} ejes`)
      .max(MAX_VARIANT_AXES, `axes: entre 1 y ${MAX_VARIANT_AXES} ejes`),
  })
  .strict()
  .superRefine((def, ctx) => {
    for (const [state, mapping] of Object.entries(def.states ?? {})) {
      if (!Object.keys(mapping).length) ctx.addIssue({ code: "custom", path: ["states", state], message: "Un estado necesita al menos un eje" });
      for (const [id, value] of Object.entries(mapping)) {
        if (!def.axes.some((a) => a.id === id && a.values.includes(value))) ctx.addIssue({ code: "custom", path: ["states", state, id], message: "Estado: eje o valor inexistente" });
      }
    }
    const ids = new Set<string>();
    def.axes.forEach((axis, i) => {
      if (ids.has(axis.id)) ctx.addIssue({ code: "custom", path: ["axes", i, "id"], message: `"${axis.id}" está repetido` });
      ids.add(axis.id);
      const values = new Set<string>();
      axis.values.forEach((v, j) => {
        if (values.has(v)) ctx.addIssue({ code: "custom", path: ["axes", i, "values", j], message: `"${v}" está repetido en "${axis.id}"` });
        values.add(v);
      });
    });
  });
const variantSchema = noReservedKeys(
  z.record(propId, axisValue).refine((r) => Object.keys(r).length <= MAX_VARIANT_AXES, `máximo ${MAX_VARIANT_AXES} ejes`),
);
const propName = shortName("nombre de la propiedad", VARIANT_NAME_MAX);
const propText = z.string({ error: "un texto" }).max(MAX_PROP_TEXT, `máximo ${MAX_PROP_TEXT} caracteres`);
const componentPropSchema = z.discriminatedUnion(
  "type",
  [
    z.object({ id: propId, name: propName, type: z.literal("boolean"), default: z.boolean({ error: "default: true o false" }) }).strict(),
    z.object({ id: propId, name: propName, type: z.literal("text"), default: propText }).strict(),
    z
      .object({
        id: propId,
        name: propName,
        type: z.literal("swap"),
        default: nodeId("default: id de componente inválido"),
        preferred: z
          .array(nodeId("id de componente inválido"))
          .max(MAX_SWAP_PREFERRED, `máximo ${MAX_SWAP_PREFERRED} preferidos`)
          .refine((list) => new Set(list).size === list.length, "preferred: hay ids repetidos")
          .optional(),
      })
      .strict(),
  ],
  { error: "type de propiedad inválido: usa boolean, text o swap" },
);
const componentPropsSchema = z
  .array(componentPropSchema, { error: "componentProps: una lista de propiedades" })
  .max(MAX_COMPONENT_PROPS, `máximo ${MAX_COMPONENT_PROPS} propiedades`);
const bindSchema = z.object({ visible: propId.optional(), text: propId.optional(), ref: propId.optional() }).strict();
const propValuesSchema = noReservedKeys(
  z
    .record(propId, z.union([z.boolean(), propText], { error: "un valor es true/false o un texto" }))
    .refine((r) => Object.keys(r).length <= MAX_COMPONENT_PROPS, `máximo ${MAX_COMPONENT_PROPS} propiedades`),
);

const visualPropsShape = {
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: size,
  height: size,
  absolute: z.boolean(),
  constraintX: z.enum(["left", "right", "center", "stretch", "scale"]),
  constraintY: z.enum(["top", "bottom", "center", "stretch", "scale"]),
  minWidth: sizeLimit,
  maxWidth: sizeLimit,
  minHeight: sizeLimit,
  maxHeight: sizeLimit,
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: z.number().min(0).max(1),
  fill: fillSchema,
  stroke: strokeSchema,
  radius: z.union([num, z.tuple([num, num, num, num])]),
  shadow: shadowSchema,
  blur: blurValue,
  backdropBlur: blurValue,
  blendMode,
  rotation,
  flipX: z.boolean(),
  flipY: z.boolean(),
  clip: z.boolean(),
  insetClip: z.tuple([coord.nonnegative(), coord.nonnegative(), coord.nonnegative(), coord.nonnegative()]),
  overflow: z.enum(["visible", "hidden", "scroll-x", "scroll-y", "scroll"]),
  layout: z.enum(["none", "horizontal", "vertical"]),
  gap: num,
  padding: z.union([num, z.tuple([num, num]), z.tuple([num, num, num, num])], { error: PADDING_MESSAGE }),
  align: z.enum(["start", "center", "end", "stretch", "baseline"]),
  justify: z.enum(["start", "center", "end", "between", "around"]),
  wrap: z.boolean(),
  text: z.string(),
  textRuns: TextRunsSchema,
  fontSize: num,
  fontWeight: num,
  fontFamily: z.string().refine(isSafeFont, "fontFamily inválido: solo letras, números, espacios, puntos, _ y -"),
  color,
  lineHeight: z.union([z.number().positive(), varRef]),
  letterSpacing: num,
  textAlign: z.enum(["left", "center", "right", "justify"]),
  fontStyle: z.enum(["normal", "italic"]),
  textDecoration: z.enum(["none", "underline", "line-through"]),
  textTransform: z.enum(["none", "uppercase", "lowercase", "capitalize"]),
  verticalAlign: z.enum(["top", "middle", "bottom"]),
  maxLines: z.number().int().min(1).max(20),
  href: z.string().refine(isSafeHref, HREF_MESSAGE),
  semantic: z.enum(STATIC_SEMANTICS),
  alt: z.string().max(256).regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]*$/),
  src,
  fit: z.enum(["cover", "contain", "stretch"]),
  icon: ident("icono"),
  iconSet: z.enum(["lucide", "material", "phosphor"], { message: 'iconSet inválido: usa "lucide", "material" o "phosphor"' }),
  reusable: z.boolean(),
  ref: nodeId("ref inválido"),
  // Los overrides se validan con las mismas reglas que las props (ver OverridePatchSchema).
  overrides: z.record(overrideKey, z.record(z.string().refine(notReserved, "clave reservada"), z.unknown())),
  theme: themeTheme,
  paths: pathsSchema,
  fillRule: z.enum(["nonzero", "evenodd"], { error: "fillRule: usa nonzero o evenodd" }),
  viewBox,
  pointCount: z.number({ error: POINT_COUNT_MESSAGE }).int(POINT_COUNT_MESSAGE).min(MIN_POINT_COUNT, POINT_COUNT_MESSAGE).max(MAX_POINT_COUNT, POINT_COUNT_MESSAGE),
  innerRadius: z.number({ error: INNER_RADIUS_MESSAGE }).min(MIN_INNER_RADIUS, INNER_RADIUS_MESSAGE).max(1, INNER_RADIUS_MESSAGE),
  strokeCap: z.enum(["butt", "round", "square"], { error: "strokeCap: usa butt, round o square" }),
  strokeJoin: z.enum(["miter", "round", "bevel"], { error: "strokeJoin: usa miter, round o bevel" }),
  startArrow: arrowHead,
  endArrow: arrowHead,
  // Spec 023 · D6/D8: el tipo lo comprueba cropMaskPropProblem (crop solo en image; mask en formas e imágenes).
  imagePosition,
  crop: z
    .object({ x: cropNumber, y: cropNumber, w: cropNumber, h: cropNumber }, { error: CROP_RANGE_MESSAGE })
    .strict()
    .refine(isValidCrop, CROP_RANGE_MESSAGE),
  mask: z.boolean(),
  // Slots (spec 030). El tope es MAX_SLOT_SUGGESTED de slots.ts (no se importa: slots.ts depende de este módulo).
  slot: z.object({ suggested: z.array(nodeId("id de componente inválido")).max(8, "máximo 8 componentes sugeridos").optional() }).strict(),
  slotOf: nodeId("slotOf inválido"),
  // Variantes y propiedades (spec 031 · D2). Dónde valen lo comprueban componentVariants.ts y componentProps.ts.
  variantSet: variantSetSchema,
  variant: variantSchema,
  componentProps: componentPropsSchema,
  bind: bindSchema,
  propValues: propValuesSchema,
  // Spec 027 · D1: ajuste de exportación de la capa.
  export: z
    .object({
      format: z.enum(EXPORT_FORMATS, { error: "export.format: usa png, jpeg, webp o pdf" }),
      scale: z.union([z.literal(EXPORT_SCALES[0]), z.literal(EXPORT_SCALES[1]), z.literal(EXPORT_SCALES[2])], { error: "export.scale: usa 1, 2 o 3" }),
    })
    .strict(),
  // Spec 032 · D2: solo en raíces de una página de librería (lo comprueba repairLibraries).
  libraryRef: LibraryRefSchema,
  // Sprint 6: rejilla de columnas de ayuda; solo en frames (layoutGridProblem). No se pinta ni se exporta.
  layoutGrid: LayoutGridSchema,
  // Sprint 6 · pizarra: nota adhesiva; solo en frames (notePropProblem). Para quitarla, `note: null`.
  note: z.literal(true, { error: "note: solo admite true (para quitarlo usa null)" }),
  // Spec 037: configuración de entrada en diapositivas; nunca un estilo de instancia.
  motion: MotionSchema,
  code: CodeLayerSchema,
  prototype: PrototypeLinksSchema,
  // Frame web: dirección canónica y dispositivo; datos inertes (abrir un documento nunca carga la dirección).
  web: WebFrameSchema,
  slideTransition: z.object({
    kind: z.enum(["none", "fade", "slide", "smart"], { error: "slideTransition: tipo de transición desconocido" }),
    durationMs: z.number({ error: "slideTransition: la duración debe ser numérica" }).finite().min(80, { error: "slideTransition: mínimo 80 ms" }).max(2000, { error: "slideTransition: máximo 2000 ms" }),
  }).strict(),
  // Spec 036 · D3: notas del presentador; solo en frames (speakerNotesPropProblem). Dato hostil: tope y sin control.
  speakerNotes: z
    .string({ error: "speakerNotes: debe ser texto" })
    .max(MAX_SPEAKER_NOTES, { error: SPEAKER_NOTES_LENGTH_MESSAGE })
    .refine((v) => speakerNotesProblem(v) === null, { error: SPEAKER_NOTES_CONTROL_MESSAGE }),
  // U10: recibo de «Importar web»; solo frames. Cifras, códigos cerrados y origen sin ruta.
  importReceipt: ImportReceiptSchema,
  devAnnotation: z.string().max(DEV_ANNOTATION_MAX, {error:'devAnnotation: máximo 2000 caracteres'}).refine(v => devAnnotationProblem(v) === null, {error:'devAnnotation: sin caracteres de control'}),
  devReady: z.boolean(),
  devRequirements: DevRequirementsSchema,
  codeConnect: z.object({module:z.string(),export:z.string(),props:z.record(z.string(),z.string()).optional(),slots:z.record(z.string(),z.string()).optional()}).strict().superRefine((value,ctx)=>{const message=codeConnectProblem(value);if(message)ctx.addIssue({code:'custom',message});}),
};

const responsivePatchShape = Object.fromEntries(RESPONSIVE_KEYS.map(k=>[k,visualPropsShape[k].optional()])) as {[K in typeof RESPONSIVE_KEYS[number]]: z.ZodOptional<(typeof visualPropsShape)[K]>};
const ResponsivePatchSchema = z.object(responsivePatchShape).strict() as z.ZodType<import("./responsiveProps.ts").ResponsivePatch>;
export const propsShape = {...visualPropsShape,
 table: TableSchema,
 chart: ChartSchema,
 pathText: z.object({ text: z.string().max(2000), size: z.number().positive().max(1000), font: z.string().refine(isSafeFont), color, offset: z.number().min(0).max(100000) }).strict(),
 responsive: z.object({enabled:z.literal(true)}).strict(),
 breakpoints:z.object({tablet:ResponsivePatchSchema.optional(),mobile:ResponsivePatchSchema.optional()}).strict(),
};
type PropKey = keyof typeof propsShape;
export const PROP_KEYS = Object.keys(propsShape) as PropKey[];

/*
 * `NodeProps` (types.ts) y `propsShape` describen lo mismo: una propiedad o un valor de enumeración nuevo en un lado
 * y no en el otro no compila. Excepciones conocidas, donde el esquema es más estricto o más amplio a propósito:
 * `fill`/`stroke`/`shadow` (el tipo conserva la forma heredada, ver `PaintProps`), `blur`/`backdropBlur` (radio con
 * su propio validador) y `note` (el tipo admite `boolean`; el esquema, solo `true`).
 */
type SameType<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type KnownPropDifferences = "fill" | "stroke" | "shadow" | "blur" | "backdropBlur" | "note";
type PropDrift = {
  [K in PropKey & keyof NodeProps]-?: K extends KnownPropDifferences ? never : SameType<z.infer<(typeof propsShape)[K]>, NonNullable<NodeProps[K]>> extends true ? never : K;
}[PropKey & keyof NodeProps];
type KeyDrift = Exclude<keyof NodeProps, PropKey> | Exclude<PropKey, keyof NodeProps>;
const propsMatchTypes: [PropDrift | KeyDrift] extends [never] ? true : false = true;
void propsMatchTypes;

const optionalShape = Object.fromEntries(PROP_KEYS.map((k) => [k, propsShape[k].optional()])) as {
  [K in PropKey]: z.ZodOptional<(typeof propsShape)[K]>;
};
const nullableShape = Object.fromEntries(PROP_KEYS.map((k) => [k, propsShape[k].nullable().optional()])) as {
  [K in PropKey]: z.ZodOptional<z.ZodNullable<(typeof propsShape)[K]>>;
};

/** Valida el color de fondo de una página (`updatePage`): devuelve el valor o lanza con el motivo. */
export function parsePageBackground(raw: unknown, where = "background"): string {
  const r = color.safeParse(raw);
  if (!r.success) throw new Error(`${where}: ${r.error.issues[0]?.message ?? "color inválido"}`);
  return r.data;
}

/** Cambios de un hijo dentro de una instancia: mismas props y reglas que un nodo (sin anidar overrides). */
// `slot` y `slotOf` (spec 030) son de la estructura del componente y del contenido: nunca van en overrides.
// `export` (spec 027) es de la capa que se descarga, no de lo que pinta una instancia.
// Las cinco claves de la spec 031 son estructura del componente o de la instancia: tampoco van en overrides.
const {
  responsive: _responsive,
  overrides: _overrides,
  slot: _slot,
  slotOf: _slotOf,
  export: _export,
  variantSet: _variantSet,
  variant: _variant,
  componentProps: _componentProps,
  bind: _bind,
  propValues: _propValues,
  // Spec 032: de dónde viene una copia de librería; es de la raíz copiada, no de lo que pinta una instancia.
  libraryRef: _libraryRef,
  // Ayuda de maquetación del frame del componente, no de lo que pinta una instancia.
  layoutGrid: _layoutGrid,
  // Qué es la capa (una nota), no lo que pinta una instancia.
  note: _note,
  // Las instancias no son diapositivas y una nota no es un estilo.
  speakerNotes: _speakerNotes,
  importReceipt: _importReceipt,
  devAnnotation: _devAnnotation,
  devReady: _devReady,
  devRequirements: _devRequirements,
  codeConnect: _codeConnect,
  motion: _motion,
  code: _code,
  prototype: _prototype,
  slideTransition: _slideTransition,
  // La dirección de un frame web es de la capa, no un estilo de instancia.
  web: _web,
  ...overridableShape
} = optionalShape;
/**
 * Lo que nunca va en un override (`instancia/hijo`): las claves quitadas arriba. La comprobación de tipos de debajo
 * ata la lista a esa forma en los dos sentidos; `applyOps` la usa al escribir un override con `update`, `duplicate`
 * o `repeat`, así lo que se escribe es lo mismo que acepta `validateDocument`.
 */
export const NOT_OVERRIDABLE = [
  "responsive",
  "overrides",
  "slot",
  "slotOf",
  "export",
  "variantSet",
  "variant",
  "componentProps",
  "bind",
  "propValues",
  "libraryRef",
  "layoutGrid",
  "note",
  "speakerNotes",
  "importReceipt",
  "devAnnotation",
  "devReady",
  "devRequirements",
  "codeConnect",
  "slideTransition",
  "prototype",
  "motion",
  "code",
  "web",
] as const;
type Removed = Exclude<keyof typeof optionalShape, keyof typeof overridableShape>;
const notOverridableMatches: [Removed] extends [(typeof NOT_OVERRIDABLE)[number]] ? ([(typeof NOT_OVERRIDABLE)[number]] extends [Removed] ? true : false) : false = true;
void notOverridableMatches;
const OverridePatchSchema = z.object(overridableShape).strict();
const OverridesSchema = z.record(overrideKey, OverridePatchSchema);

/** Props para `update`: `null` borra la propiedad. */
export const UpdatePropsSchema = z.object({ ...nullableShape, overrides: OverridesSchema.nullable().optional() }).strict();

const NodeHeadSchema = z
  .object({
    ...optionalShape,
    overrides: OverridesSchema.optional(),
    type: z.enum(NODE_TYPES),
    id: nodeId("id solo admite letras, números, _ y -").optional(),
    as: z.string().optional(),
    children: z.array(z.unknown()).optional(),
  })
  .strict();

/**
 * Fase 5 · esquema de nodo que usa `parseNode`. El servidor lo sustituye por su versión compilada (`z.compile`,
 * `server/storage/compiledSchemas.ts`): mismos resultados y mismos errores, porque ante cualquier entrada que el
 * camino compilado no acepta Zod vuelve al parser de siempre, que es quien da los mensajes. El editor no lo compila
 * (CSP sin `unsafe-eval` y tope del bundle inicial).
 */
let nodeHeadSchema: z.ZodType = NodeHeadSchema;

/** Solo servidor: instala la versión compilada del esquema de nodo (idempotente; recibe el original). */
export function installNodeHeadCompiler(compile: (schema: typeof NodeHeadSchema) => z.ZodType): void {
  nodeHeadSchema = compile(NodeHeadSchema);
}

/** Pruebas diferenciales: el esquema de nodo original (sin compilar) y el que está en uso. */
export const nodeHeadSchemas = () => ({ runtime: NodeHeadSchema as z.ZodType, active: nodeHeadSchema });

/** Nodo de entrada (desde agentes o el editor): sin id obligatorio y con alias `as`. */
export type NodeInput = Omit<JavNode, "id" | "children"> & {
  id?: string;
  as?: string;
  children?: NodeInput[];
};

export class JavValidationError extends Error {}

function formatIssues(error: z.ZodError, where: string): string {
  return error.issues
    .map((i) => `${where}${i.path.length ? "." + i.path.join(".") : ""}: ${i.message}`)
    .join("; ");
}

/**
 * Zod descarta `__proto__` en silencio y da un error genérico para otras claves de registro; aquí se
 * rechazan antes y con un mensaje claro las claves reservadas de `overrides` (y de cada parche).
 */
function checkReservedOverrides(raw: unknown, where: string) {
  if (!raw || typeof raw !== "object" || !Object.hasOwn(raw, "overrides")) return;
  const overrides = (raw as { overrides: unknown }).overrides;
  if (!overrides || typeof overrides !== "object") return;
  for (const key of Object.keys(overrides)) {
    if (reservedSegment(key)) throw new JavValidationError(`${where}.overrides: ${reservedKeyMessage(key)}`);
    const patch = (overrides as Record<string, unknown>)[key];
    if (!patch || typeof patch !== "object") continue;
    for (const prop of Object.keys(patch)) {
      if (RESERVED_KEYS.has(prop)) throw new JavValidationError(`${where}.overrides.${key}: ${reservedKeyMessage(prop)}`);
    }
  }
}

export function parseNodeInput(raw: unknown, where = "node"): NodeInput {
  return parseNode(raw, where, false);
}

/**
 * `stored`: nodo ya guardado (validateDocument). Un `path` guardado puede no tener `paths` (repairDocument
 * borra uno inválido y el nodo se pinta vacío); uno nuevo (insert/replace) sí lo necesita.
 */
function parseNode(raw: unknown, where: string, stored: boolean): NodeInput {
  checkReservedOverrides(raw, where);
  const head = nodeHeadSchema.safeParse(stored ? raw : withPathData(raw, where));
  if (!head.success) throw new JavValidationError(formatIssues(head.error, where));
  const { children, ...rest } = head.data as z.output<typeof NodeHeadSchema>;
  const type = rest.type as NodeType;
  if (rest.chart && (type !== "frame" || children?.length)) throw new JavValidationError(`${where}: chart requiere un frame sin children`);
  if ((type === "table") !== (rest.table !== undefined)) throw new JavValidationError(`${where}: table requiere tipo table y datos de tabla`);
  if (children && type !== "frame" && type !== "group" && type !== "instance") {
    throw new JavValidationError(`${where}: solo los frames, los grupos y las instancias pueden tener children (tipo "${type}")`);
  }
  const cropMask = cropMaskPropProblem(type, rest) ?? layoutGridProblem(type, rest) ?? notePropProblem(type, rest) ?? speakerNotesPropProblem(type, rest) ?? webFramePropProblem(type, rest) ?? devHandoffPropProblem(type, rest) ?? slideTransitionProblem(type, rest) ?? importReceiptPropProblem(type, rest) ?? devRequirementsPropProblem(type, rest) ?? textRunsPropProblem(type, rest);
  if (cropMask) throw new JavValidationError(`${where}: ${cropMask}`);
  const connectionError = codeConnectPropProblem(type, rest);
  if (connectionError) throw new JavValidationError(`${where}: ${connectionError}`);
  if (type === "group") {
    const problem = groupPropProblem(rest);
    if (problem) throw new JavValidationError(`${where}: ${problem}`);
  }
  if (type !== "group") {
    const problem = vectorPropProblem(type, withoutMask(rest));
    if (problem) throw new JavValidationError(`${where}: ${problem}`);
  }
  if (type === "path" && !stored && rest.paths === undefined) {
    throw new JavValidationError(`${where}: un path necesita "paths"`);
  }
  if (type === "instance" && !rest.ref) {
    throw new JavValidationError(`${where}: una instancia necesita "ref" con el id del componente`);
  }
  const node = rest as NodeInput;
  if (children) node.children = children.map((c, i) => parseNode(c, `${where}.children[${i}]`, stored));
  return node;
}

/** `d` de SVG → subtrayectos, con los topes del esquema; errores con la ruta (`node.paths: SVG inválido…`). */
function pathsFromData(d: string, where: string): unknown {
  try {
    return parsePathData(d, { maxLength: MAX_PATH_DATA, maxPoints: MAX_PATH_POINTS, maxSubpaths: MAX_SUBPATHS });
  } catch (e) {
    if (isPathDataError(e)) throw new JavValidationError(`${where}.paths: ${e.message}`);
    throw e;
  }
}

/**
 * Spec 020 · D5: en `insert`, `replace`, `update` y overrides, `paths` acepta también un `d` de SVG que se
 * convierte aquí, antes de validar; se guarda siempre la forma estructurada. Copia lo que cambia: nunca
 * muta la entrada. Lo que no es un objeto o no trae un `d` sale tal cual (el esquema dará el error).
 */
function withPathData(raw: unknown, where: string): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const input = raw as Record<string, unknown>;
  let out: Record<string, unknown> | null = null;
  if (typeof input.paths === "string") out = { ...input, paths: pathsFromData(input.paths, where) };
  const overrides = input.overrides;
  if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) {
    let patched: Record<string, unknown> | null = null;
    for (const [key, patch] of Object.entries(overrides)) {
      if (!patch || typeof patch !== "object" || typeof (patch as Record<string, unknown>).paths !== "string") continue;
      patched ??= { ...overrides };
      // defineProperty: la clave viene del agente (las reservadas ya las rechazó checkReservedOverrides).
      Object.defineProperty(patched, key, {
        value: { ...patch, paths: pathsFromData((patch as { paths: string }).paths, `${where}.overrides.${key}`) },
        enumerable: true, writable: true, configurable: true,
      });
    }
    if (patched) out = { ...(out ?? input), overrides: patched };
  }
  return out ?? raw;
}

export function parseUpdateProps(raw: unknown, where = "props"): Record<string, unknown> {
  if (raw && typeof raw === "object" && ("type" in raw || "id" in raw || "children" in raw)) {
    throw new JavValidationError(`${where}: no se puede cambiar type, id ni children con update; usa replace o insert`);
  }
  checkReservedOverrides(raw, where);
  const parsed = UpdatePropsSchema.safeParse(withPathData(raw, where));
  if (!parsed.success) throw new JavValidationError(formatIssues(parsed.error, where));
  return parsed.data;
}

const ALIAS = /^\$[\w.-]+$/;
/** Un alias (`$a.b`) no puede apuntar a un nombre reservado. */
const aliasNotReserved = (s: string) => !ALIAS.test(s) || notReserved(s.slice(1));
const ALIAS_RESERVED = { error: (iss: { input: unknown }) => reservedKeyMessage(String(iss.input).slice(1)) };

const colorValue = z.string().refine(isSafeColor, "color inválido").refine(aliasNotReserved, ALIAS_RESERVED);
const numberValue = z.union([z.number().finite(), varRef], { error: "escribe un número o $variable" });
const textValue = z.string().refine(isSafeText, "texto inválido (sin { } < > ` \\ ;)").refine(aliasNotReserved, ALIAS_RESERVED);

/** Variante de variable por tipo: `value` y cada uno de `values` con la misma regla (literal o alias). */
const variableVariant = <T extends "color" | "number" | "string">(type: T, value: z.ZodType) =>
  z.object({
    type: z.literal(type),
    value,
    description: z.string().max(200).optional(),
    axis: themeIdSchema.optional(),
    values: noReservedKeys(
      z.record(themeIdSchema, value).refine((r) => Object.keys(r).length <= 7, "máximo 7 valores (uno por modo además del primero)"),
    ).optional(),
  });

export const VariableSchema = z
  .discriminatedUnion("type", [
    variableVariant("color", colorValue),
    variableVariant("number", numberValue),
    variableVariant("string", textValue),
  ])
  .superRefine((v, ctx) => {
    if (v.values !== undefined && v.axis === undefined) {
      ctx.addIssue({ code: "custom", path: ["values"], message: "values exige axis (el id del eje)" });
    }
  })
  .transform((v) => v as Variable);

const THEME_NAME_MESSAGE = "nombre inválido: 1–32 caracteres, sin < > { } ` \\";
const themeName = z.string().refine(isSafeThemeName, THEME_NAME_MESSAGE);
const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

const ThemeModeSchema = z.object({ id: themeIdSchema, name: themeName });
const themeModes = z
  .array(ThemeModeSchema, { error: "entre 1 y 8 modos" })
  .min(1, "entre 1 y 8 modos")
  .max(8, "entre 1 y 8 modos")
  .superRefine((modes, ctx) => {
    const ids = new Set<string>();
    const names = new Set<string>();
    modes.forEach((m, i) => {
      if (ids.has(m.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: `el modo "${m.id}" se repite` });
      if (names.has(nameKey(m.name))) ctx.addIssue({ code: "custom", path: [i, "name"], message: `ya existe un modo «${m.name.trim()}» en este eje` });
      ids.add(m.id);
      names.add(nameKey(m.name));
    });
  });

export const ThemeAxisSchema = z.object({
  id: z.string().refine(isSafeThemeId, `id de eje inválido: ${THEME_ID_MESSAGE}`),
  name: themeName,
  modes: themeModes,
});

/** Ejes del documento: 0–4, ids y nombres (sin distinguir mayúsculas) únicos. */
export const ThemesSchema = z
  .array(ThemeAxisSchema)
  .max(4, "máximo 4 ejes")
  .superRefine((axes, ctx) => {
    const ids = new Set<string>();
    const names = new Set<string>();
    axes.forEach((a, i) => {
      if (ids.has(a.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: `el eje "${a.id}" se repite` });
      if (names.has(nameKey(a.name))) ctx.addIssue({ code: "custom", path: [i, "name"], message: `ya existe un eje «${a.name.trim()}»` });
      ids.add(a.id);
      names.add(nameKey(a.name));
    });
  });

/** Eje en un parche de variables (`themes: { idEje: { name, modes } }`): nombres recortados. */
export const ThemeAxisInputSchema = z
  .object({
    name: themeName.transform((n) => n.trim()),
    modes: themeModes.transform((modes) => modes.map((m) => ({ id: m.id, name: m.name.trim() }))),
  })
  .strict();

/** Problema de un `theme` de nodo frente a los ejes del documento: `key` es el eje afectado. */
export function themeProblem(themes: readonly ThemeAxis[] | undefined, theme: Record<string, string>): { key?: string; message: string } | null {
  const keys = Object.keys(theme);
  if (keys.length === 0) return null;
  if (!themes || themes.length === 0) return { message: "el documento no tiene temas; créalos con jav_set_variables (themes)" };
  for (const key of keys) {
    const axis = themes.find((a) => a.id === key);
    if (!axis) return { message: `el eje "${key}" no existe; ejes: ${themes.map((a) => a.id).join(", ")}` };
    const mode = theme[key];
    if (!axis.modes.some((m) => m.id === mode)) {
      return { key, message: `el modo "${mode}" no existe en «${axis.name}» (modos: ${axis.modes.map((m) => m.id).join(", ")})` };
    }
  }
  return null;
}

/** Problema del eje o de los `values` de una variable frente a los ejes del documento (con ruta `$x.…`). */
export function variableThemeProblem(themes: readonly ThemeAxis[] | undefined, name: string, v: Variable): string | null {
  if (v.axis === undefined) return v.values === undefined ? null : `$${name}.values: values exige axis (el id del eje)`;
  const axis = themes?.find((a) => a.id === v.axis);
  if (!axis) {
    const ids = themes?.length ? `ejes: ${themes.map((a) => a.id).join(", ")}` : "el documento no tiene ejes de tema";
    return `$${name}.axis: el eje "${v.axis}" no existe; ${ids}`;
  }
  for (const key of Object.keys(v.values ?? {})) {
    if (key === axis.modes[0].id) return `$${name}.values.${key}: "${key}" es el primer modo de «${axis.name}»: su valor va en value`;
    if (!axis.modes.some((m) => m.id === key)) return `$${name}.values.${key}: el modo "${key}" no existe en «${axis.name}»`;
  }
  return null;
}

export const VARIABLE_NAME = /^[\w.-]+$/;

export function parseVariable(raw: unknown, name: string): Variable {
  if (!VARIABLE_NAME.test(name)) throw new JavValidationError(`nombre de variable inválido: "${name}"`);
  if (reservedSegment(name)) throw new JavValidationError(reservedKeyMessage(name));
  const parsed = VariableSchema.safeParse(raw);
  if (!parsed.success) throw new JavValidationError(formatIssues(parsed.error, `$${name}`));
  return parsed.data;
}

/** Id de un archivo de fuente propio: `f-` + 12 hex del SHA-256 de sus bytes. */
export const FONT_ID = /^f-[a-f0-9]{12}$/;
const MAX_FONT_BASE64 = Math.ceil(MAX_FONT_BYTES / 3) * 4;

/** Bytes que ocupa un base64 (sin decodificarlo). */
export const base64Bytes = (data: string) => Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);

export const FontSchema = z
  .object({
    family: z
      .string()
      .refine((v) => isSafeFont(v) && !v.startsWith("$"), "Familia: solo letras, números, espacios, puntos, _ y - (máx. 64)."),
    weight: z.number().int().min(1).max(1000),
    weightRange: z.tuple([z.number(), z.number()]).refine(isFontWeightRange, FONT_WEIGHT_RANGE_MESSAGE).optional(),
    style: z.enum(["normal", "italic"]),
    format: z.enum(["ttf", "otf", "woff", "woff2"]),
    data: z
      .string()
      .max(MAX_FONT_BASE64, "La fuente pesa más de 4 MB.")
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, "data: base64 inválido"),
    file: z.string().refine(isSafeFontFile, "nombre de archivo inválido").optional(),
  })
  .strict()
  .transform((v) => v as DocumentFont);

/** Registro de fuentes propias por id; las reglas entre fuentes (total, duplicados, magic bytes) van en `fontsProblem`. */
export const FontsSchema = noReservedKeys(
  z
    .record(z.string(), FontSchema)
    .superRefine((r, ctx) => {
      // Zod solo dice «Invalid key in record»: se comprueba aparte para dar el motivo.
      for (const id of Object.keys(r)) {
        if (!FONT_ID.test(id)) ctx.addIssue({ code: "custom", path: [id], message: "id de fuente inválido (f- y 12 hex)" });
      }
      if (Object.keys(r).length > MAX_FONTS) ctx.addIssue({ code: "custom", message: `máximo ${MAX_FONTS} archivos de fuente por documento` });
    }),
);

/** Magic bytes del `data` frente al `format` declarado; `null` si cuadran. */
export function fontDataProblem(font: DocumentFont): string | null {
  const head = sniffFontHead(font.data);
  if (head === "collection") return "Las colecciones (.ttc) no se admiten: exporta cada estilo por separado.";
  if (head === "invalid") return "El archivo no es una fuente válida (TTF, OTF, WOFF o WOFF2).";
  return head === font.format ? null : `el contenido es ${head}, no ${font.format}`;
}

/**
 * Reglas entre las fuentes de un documento ya validadas una a una: magic bytes, total ≤ 24 MB y
 * Descriptores de cara únicos. Devuelve `{ id, message }` del primer problema o `null`.
 */
export function fontsProblem(fonts: Record<string, DocumentFont>): { id?: string; message: string } | null {
  let total = 0;
  const seen = new Set<string>();
  for (const [id, font] of Object.entries(fonts)) {
    const data = fontDataProblem(font);
    if (data) return { id, message: data };
    total += base64Bytes(font.data);
    if (total > MAX_FONTS_TOTAL_BYTES) return { id, message: "Las fuentes del documento superarían 24 MB." };
    const key = fontFaceKey(font);
    if (seen.has(key)) return { id, message: `Ya existe «${font.family}» ${fontWeightDescriptor(font)} ${font.style} en este documento.` };
    seen.add(key);
  }
  return null;
}

/** Quita las fuentes inválidas (una a una, en orden) y la clave si se vacía al reparar. */
function repairFonts(doc: JavDocument, dropped: string[]) {
  if (!Object.hasOwn(doc, "fonts")) return;
  const raw: unknown = doc.fonts;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    delete doc.fonts;
    dropped.push("fonts");
    return;
  }
  const keys = Object.keys(raw);
  if (keys.length === 0) return;
  const kept: Record<string, DocumentFont> = {};
  let total = 0;
  const seen = new Set<string>();
  for (const id of keys) {
    const parsed = FONT_ID.test(id) && !RESERVED_KEYS.has(id) ? FontSchema.safeParse((raw as Record<string, unknown>)[id]) : null;
    const font = parsed?.success ? parsed.data : null;
    const bytes = font ? base64Bytes(font.data) : 0;
    if (
      !font || fontDataProblem(font) || seen.has(fontFaceKey(font)) ||
      Object.keys(kept).length >= MAX_FONTS || total + bytes > MAX_FONTS_TOTAL_BYTES
    ) {
      dropped.push(`fuente ${id}`);
      continue;
    }
    kept[id] = font;
    total += bytes;
    seen.add(fontFaceKey(font));
  }
  if (Object.keys(kept).length === keys.length) return;
  if (Object.keys(kept).length === 0) delete doc.fonts;
  else doc.fonts = kept;
}

const PAGE_ID = /^[\w-]+$/;
const isPageObject = (p: unknown): p is JavPage => !!p && typeof p === "object" && !Array.isArray(p);
const pageKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

/**
 * Repara un documento guardado con valores que ya no son válidos (versiones anteriores o editado a mano):
 * descarta solo las props, overrides y variables que no pasan la validación, en vez de impedir abrirlo.
 * Antes migra v1 → v2. En las páginas, un id inválido o repetido pasa a `page-N` y un nombre inválido a
 * «Página N»; uno repetido a «{nombre} 2». Devuelve la lista de lo descartado o cambiado ("nodo.prop",
 * "página id.name") para avisar al usuario.
 */
export function repairDocument(raw: JavDocument | JavDocumentV1): string[] {
  migrateDocument(raw);
  const doc = raw as JavDocument;
  const dropped: string[] = [];
  if (doc.comments !== undefined && !CommentsSchema.safeParse(doc.comments).success) {
    delete doc.comments;
    dropped.push("comments");
  }
  repairThemes(doc, dropped);
  repairFonts(doc, dropped);
  for (const [name, v] of Object.entries(doc.variables ?? {})) {
    if (!VARIABLE_NAME.test(name) || reservedSegment(name) || !v || typeof v !== "object" || !VariableSchema.safeParse(baseVariable(v)).success) {
      delete doc.variables[name];
      dropped.push(`$${name}`);
      continue;
    }
    repairVariableTheme(doc.themes, name, v, dropped);
  }
  const pages = Array.isArray(doc.pages) ? doc.pages.filter(isPageObject) : [];
  repairPages(pages, dropped);
  for (const page of pages) {
    if (page.background !== undefined && !(typeof page.background === "string" && isSafeColor(page.background))) {
      delete page.background;
      dropped.push(`página ${page.id}.background`);
    }
    if (page.guides !== undefined && !PageGuidesSchema.safeParse(page.guides).success) {
      delete page.guides;
      dropped.push(`página ${page.id}.guides`);
    }
  }
  const shape = propsShape as Record<string, z.ZodType>;
  const clean = (target: Record<string, unknown>, where: string) => {
    if (namesRejectedWebHost(target)) {
      target.name = "Web";
      dropped.push(`${where}.name`);
    }
    for (const [key, value] of Object.entries(target)) {
      if (key === "id" || key === "type" || key === "children" || key === "overrides") continue;
      const schema = Object.hasOwn(shape, key) ? shape[key] : undefined;
      if (schema && !schema.safeParse(value).success) {
        delete target[key];
        dropped.push(`${where}.${key}`);
      }
    }
  };
  const dropKeys = (target: Record<string, unknown>, keys: string[], where: string) => {
    for (const key of keys) {
      delete target[key];
      dropped.push(`${where}.${key}`);
    }
  };
  // Tipo de cada nodo por id (únicos en todo el documento, también dentro de componentes): resuelve a qué
  // tipo apunta un override `hijo` o `instancia/hijo` para quitarle las claves que su tipo no admite.
  const typeOf = nodeTypesById(pages);
  const visit = (node: JavNode) => {
    const target = node as unknown as Record<string, unknown>;
    if (node.variantSet?.states && Array.isArray(node.variantSet.axes)) {
      const normalized = normalizeInteractiveStates(node.variantSet.states, node.variantSet.axes);
      if (JSON.stringify(normalized) !== JSON.stringify(node.variantSet.states)) {
        node.variantSet = { ...node.variantSet, states: normalized };
        dropped.push(`${node.id}.variantSet.states`);
      }
    }
    clean(target, node.id);
    if (node.type === "group") dropKeys(target, disallowedGroupKeys(node), node.id);
    else dropKeys(target, disallowedVectorKeys(node.type, withoutMask(node)), node.id);
    dropKeys(target, disallowedCropMaskKeys(node.type, node), node.id);
    dropKeys(target, disallowedLayoutGridKeys(node.type, node), node.id);
    dropKeys(target, disallowedNoteKeys(node.type, node), node.id);
    dropKeys(target, disallowedSpeakerNotesKeys(node.type, node), node.id);
    dropKeys(target, disallowedWebFrameKeys(node.type, node), node.id);
    if (devHandoffPropProblem(node.type, node)) dropKeys(target, ['devReady'], node.id);
    if (importReceiptPropProblem(node.type, node)) dropKeys(target, ['importReceipt'], node.id);
    if (devRequirementsPropProblem(node.type, node)) dropKeys(target, ['devRequirements'], node.id);
    if (textRunsPropProblem(node.type, node)) dropKeys(target, ['textRuns'], node.id);
    if (node.codeConnect && (codeConnectPropProblem(node.type,node) || (!node.reusable && !node.variantSet) || node.variant)) dropKeys(target,['codeConnect'],node.id);
    if (slideTransitionProblem(node.type, node)) dropKeys(target, ["slideTransition"], node.id);
    repairNodeTheme(doc.themes, node, node.id, dropped);
    for (const [child, patch] of Object.entries(node.overrides ?? {})) {
      clean(patch, `${node.id}/${child}`);
      const childType = overrideTarget(typeOf, child);
      if (overrideTextRunsProblem(childType ?? undefined, patch)) dropKeys(patch, ['textRuns'], `${node.id}/${child}`);
      const wrongKeys = childType && childType !== "group" ? disallowedVectorKeys(childType, patch) : [];
      dropKeys(patch, wrongKeys, `${node.id}/${child}`);
      const themeDropped = repairNodeTheme(doc.themes, patch, `${node.id}/${child}`, dropped);
      if ((themeDropped || wrongKeys.length > 0) && Object.keys(patch).length === 0) {
        delete node.overrides![child];
      }
    }
    if (node.overrides && Object.keys(node.overrides).length === 0) delete node.overrides;
    node.children?.forEach(visit);
  };
  for (const page of pages) if (Array.isArray(page.children)) page.children.forEach(visit);
  // Antes que los slots: la instancia que cierra un ciclo pasa a frame y sus hijos pierden `slotOf`.
  dropped.push(...breakComponentCycles(pages));
  for (const page of pages) if (Array.isArray(page.children)) repairSlots(page.children, null, dropped);
  repairComponentModel(pages, dropped);
  repairLibraries(doc, dropped);
  dropped.push(...repairResponsive(doc,pages));
  dropped.push(...repairCodeLayers(doc,pages));
  const prototypeSourceIds = prototypeSources(doc as JavDocument);
  for (const page of pages) if (Array.isArray(page.children)) walk(page.children, (n) => {
    if (n.prototype?.length && !prototypeSourceIds.has(n.id)) { delete n.prototype; dropped.push(`${n.id}.prototype`); }
  });
  const motionRootIds = new Set(pages.flatMap(p => p.children.filter(n => n.type === "frame" && !n.note).map(n => n.id)));
  for (const p of pages) walk(p.children, n => { if (n.motion && !motionRootIds.has(n.id)) { delete n.motion; dropped.push(`${n.id}.motion`); } });
  // U9: un texto RESUELTO de instancia por encima del tope (props/overrides que remapean un formato del componente) no
  // se repara: arreglarlo exigiría tocar componentes compartidos o perder formato válido. `validateDocument` lo
  // rechaza con un error preciso y el archivo queda intacto (decisión de la primera versión).
  return dropped;
}

/**
 * Spec 030: `slot` solo en frames, `slotOf` solo en hijos directos de una instancia y ninguno de los dos en
 * overrides. Lo demás (slot fuera de un componente, huérfanos) se conserva: lo avisa `checkSlots`.
 */
function repairSlots(nodes: JavNode[], parent: JavNode | null, dropped: string[]) {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (node.slot !== undefined && node.type !== "frame") {
      delete node.slot;
      dropped.push(`${node.id}.slot`);
    }
    if (node.slotOf !== undefined && parent?.type !== "instance") {
      delete node.slotOf;
      dropped.push(`${node.id}.slotOf`);
    }
    for (const [child, patch] of Object.entries(node.overrides ?? {})) {
      if (!patch || typeof patch !== "object") continue;
      for (const key of ["slot", "slotOf"] as const) {
        if (Object.hasOwn(patch, key)) {
          delete patch[key];
          dropped.push(`${node.id}/${child}.${key}`);
        }
      }
      if (Object.keys(patch).length === 0) delete node.overrides![child];
    }
    if (node.overrides && Object.keys(node.overrides).length === 0) delete node.overrides;
    if (Array.isArray(node.children)) repairSlots(node.children, node, dropped);
  }
}

/**
 * Tipo de cada nodo por id (únicos en todo el documento, también dentro de componentes). Resuelve a qué tipo
 * apunta un override `hijo` o `instancia/hijo` (su último segmento) para comprobar las claves por tipo.
 */
export function nodeTypesById(pages: readonly JavPage[]): Map<string, string> {
  const types = new Map<string, string>();
  for (const page of pages) {
    if (!Array.isArray(page.children)) continue;
    walk(page.children, (n) => {
      if (n && typeof n.id === "string" && typeof n.type === "string" && !types.has(n.id)) types.set(n.id, n.type);
    });
  }
  return types;
}

export const overrideTarget = (types: ReadonlyMap<string, string>, key: string): string | undefined => types.get(key.slice(key.lastIndexOf("/") + 1));

/** Solo `type`, `value` y `description`: lo que decide si una variable se conserva al reparar. */
function baseVariable(v: object): Record<string, unknown> {
  const { type, value, description } = v as Record<string, unknown>;
  return description === undefined ? { type, value } : { type, value, description };
}

/**
 * Ejes de tema: si `themes` no es una lista se descarta entero; si no, fuera los ejes y modos inválidos
 * o repetidos, y lo que pase de 4 ejes u 8 modos. Un eje sin modos válidos también sale.
 */
function repairThemes(doc: JavDocument, dropped: string[]) {
  if (!Object.hasOwn(doc, "themes")) return;
  const raw: unknown = doc.themes;
  if (!Array.isArray(raw)) {
    delete doc.themes;
    dropped.push("themes");
    return;
  }
  const axes: ThemeAxis[] = [];
  const axisNames = new Set<string>();
  let changed = false;
  for (const item of raw as unknown[]) {
    const a = item as Partial<ThemeAxis> | null;
    const label = a && typeof a === "object" && typeof a.id === "string" ? a.id : "?";
    if (
      !a || typeof a !== "object" || !isSafeThemeId(a.id) || !isSafeThemeName(a.name) || !Array.isArray(a.modes) ||
      axes.length >= 4 || axes.some((x) => x.id === a.id) || axisNames.has(nameKey(a.name))
    ) {
      dropped.push(`themes.${label}`);
      changed = true;
      continue;
    }
    const modes: ThemeAxis["modes"] = [];
    const modeNames = new Set<string>();
    for (const m of a.modes as unknown[]) {
      const mode = m as Partial<ThemeAxis["modes"][number]> | null;
      if (
        !mode || typeof mode !== "object" || !isSafeThemeId(mode.id) || !isSafeThemeName(mode.name) ||
        modes.length >= 8 || modes.some((x) => x.id === mode.id) || modeNames.has(nameKey(mode.name))
      ) {
        dropped.push(`themes.${a.id}.${mode && typeof mode === "object" && typeof mode.id === "string" ? mode.id : "?"}`);
        changed = true;
        continue;
      }
      modes.push(mode as ThemeAxis["modes"][number]);
      modeNames.add(nameKey(mode.name));
    }
    if (modes.length === 0) {
      dropped.push(`themes.${a.id}`);
      changed = true;
      continue;
    }
    if (modes.length !== a.modes.length) a.modes = modes;
    axes.push(a as ThemeAxis);
    axisNames.add(nameKey(a.name));
  }
  if (axes.length === 0) {
    // Una lista vacía es válida (0 ejes) y se deja como está; vaciada al reparar, se quita la clave.
    if (raw.length > 0) delete doc.themes;
  } else if (changed) {
    doc.themes = axes;
  }
}

/** Una variable con eje desconocido o `values` inválidos se queda con `value`: no se borra. */
function repairVariableTheme(themes: ThemeAxis[] | undefined, name: string, v: Variable, dropped: string[]) {
  if (v.axis !== undefined && !(isSafeThemeId(v.axis) && themes?.some((a) => a.id === v.axis))) {
    delete v.axis;
    dropped.push(`$${name}.axis`);
    if (v.values !== undefined) {
      delete v.values;
      dropped.push(`$${name}.values`);
    }
    return;
  }
  if (v.values === undefined) return;
  if (!VariableSchema.safeParse({ ...baseVariable(v), axis: v.axis, values: v.values }).success || variableThemeProblem(themes, name, v)) {
    delete v.values;
    dropped.push(`$${name}.values`);
  }
}

/** Quita del `theme` de un nodo (o de un override) los ejes y modos que el documento no tiene. */
function repairNodeTheme(themes: ThemeAxis[] | undefined, target: { theme?: unknown }, where: string, dropped: string[]): boolean {
  if (!Object.hasOwn(target, "theme")) return false;
  let dirty = false;
  const theme = target.theme as Record<string, string>;
  for (const key of Object.keys(theme)) {
    const axis = themes?.find((a) => a.id === key);
    if (!axis || !axis.modes.some((m) => m.id === theme[key])) {
      delete theme[key];
      dropped.push(`${where}.theme.${key}`);
      dirty = true;
    }
  }
  if (dirty && Object.keys(theme).length === 0) delete target.theme;
  return dirty;
}

/** Ids y nombres de página: inválidos o repetidos se sustituyen por el primero libre. */
function repairPages(pages: JavPage[], dropped: string[]) {
  const ids = new Set<string>();
  for (const page of pages) {
    if (Array.isArray(page.children)) {
      walk(page.children, (n) => {
        if (n && typeof n.id === "string") ids.add(n.id);
      });
    }
  }
  const pageIds = new Set<string>();
  for (const page of pages) {
    const id = page.id;
    if (typeof id === "string" && PAGE_ID.test(id) && !reservedSegment(id) && !ids.has(id) && !pageIds.has(id)) {
      pageIds.add(id);
      continue;
    }
    let n = 1;
    while (ids.has(`page-${n}`) || pageIds.has(`page-${n}`)) n++;
    page.id = `page-${n}`;
    pageIds.add(page.id);
    dropped.push(`página ${typeof id === "string" ? id : "?"}.id`);
  }
  const names = new Set<string>();
  const free = (name: string) => !names.has(pageKey(name)) && !pages.some((p) => p.name === name);
  // Primero se reservan los nombres válidos y únicos, para que una página renombrada no robe el de otra.
  const bad = new Set<JavPage>();
  for (const page of pages) {
    const ok = typeof page.name === "string" && isSafePageName(page.name);
    if (ok && !names.has(pageKey(page.name))) names.add(pageKey(page.name));
    else bad.add(page);
  }
  for (const page of bad) {
    let name: string;
    if (typeof page.name === "string" && isSafePageName(page.name)) {
      const base = page.name.trim().slice(0, 58).trimEnd();
      let n = 2;
      while (!free(`${base} ${n}`)) n++;
      name = `${base} ${n}`;
    } else {
      let n = 1;
      while (!free(`Página ${n}`)) n++;
      name = `Página ${n}`;
    }
    page.name = name;
    names.add(pageKey(name));
    dropped.push(`página ${page.id}.name`);
  }
}

/**
 * Valida un documento completo (al cargarlo del disco o importarlo): mismas reglas que las ops.
 * Migra antes un v1 a v2 en memoria (el archivo no se reescribe). Devuelve el documento; lanza
 * JavValidationError con la ruta del primer problema.
 */
export function validateDocument(raw: unknown, where = "documento"): JavDocument {
  migrateDocument(raw);
  const doc = raw as JavDocument;
  if (!doc || typeof doc !== "object" || doc.format !== "jav" || !Array.isArray(doc.pages)) {
    throw new JavValidationError(`${where}: no es un documento Jav válido`);
  }
  if (Object.hasOwn(doc, "children")) {
    throw new JavValidationError(`${where}: un documento con "pages" no puede tener "children" en la raíz`);
  }
  if (doc.pages.length < 1) throw new JavValidationError(`${where}.pages: un documento necesita al menos una página`);
  if (doc.pages.length > MAX_PAGES) throw new JavValidationError(`${where}.pages: máximo ${MAX_PAGES} páginas por documento`);
  if (doc.comments !== undefined) {
    const comments = CommentsSchema.safeParse(doc.comments);
    if (!comments.success) throw new JavValidationError(formatIssues(comments.error, `${where}.comments`));
  }
  if (doc.themes !== undefined) {
    const themes = ThemesSchema.safeParse(doc.themes);
    if (!themes.success) throw new JavValidationError(formatIssues(themes.error, `${where}.themes`));
  }
  if (doc.fonts !== undefined) {
    const fonts = FontsSchema.safeParse(doc.fonts);
    if (!fonts.success) throw new JavValidationError(formatIssues(fonts.error, `${where}.fonts`));
    const problem = fontsProblem(fonts.data as Record<string, DocumentFont>);
    if (problem) throw new JavValidationError(`${where}.fonts${problem.id ? `.${problem.id}` : ""}: ${problem.message}`);
  }
  // Spec 032 · D2: librería publicada y vínculos.
  if (doc.library !== undefined) {
    const library = LibraryInfoSchema.safeParse(doc.library);
    if (!library.success) throw new JavValidationError(formatIssues(library.error, `${where}.library`));
  }
  if (doc.libraries !== undefined) {
    const libraries = LibrariesSchema.safeParse(doc.libraries);
    if (!libraries.success) throw new JavValidationError(formatIssues(libraries.error, `${where}.libraries`));
  }
  for (const [name, v] of Object.entries(doc.variables ?? {})) {
    const problem = variableThemeProblem(doc.themes, name, parseVariable(v, name));
    if (problem) throw new JavValidationError(`${where}.variables: ${problem}`);
  }
  const checkTheme = (theme: Record<string, string> | undefined, path: string) => {
    const problem = theme ? themeProblem(doc.themes, theme) : null;
    if (problem) throw new JavValidationError(`${path}.theme${problem.key ? `.${problem.key}` : ""}: ${problem.message}`);
  };
  const check = (node: unknown, path: string) => {
    const { children, id, ...rest } = node as JavNode;
    if ((rest.table || rest.chart) && children?.length) throw new JavValidationError(`${path}: tablas y gráficos no admiten children propios`);
    if (typeof id !== "string" || !/^[\w-]+$/.test(id)) throw new JavValidationError(`${path}: id inválido`);
    if (reservedSegment(id)) throw new JavValidationError(`${path}: ${reservedKeyMessage(id)}`);
    const parsed = parseNode({ ...rest, id }, path, true);
    checkTheme(parsed.theme, path);
    for (const [child, patch] of Object.entries(parsed.overrides ?? {})) {
      checkTheme(patch.theme, `${path}.overrides.${child}`);
      const childType = overrideTarget(typeOf, child);
      const problem = childType && childType !== "group" ? vectorPropProblem(childType, withoutMask(patch)) : null;
      if (problem) throw new JavValidationError(`${path}.overrides.${child}: ${problem}`);
      const cropMask = (childType ? dataNodeProblem(childType, patch) ?? cropMaskPropProblem(childType, patch) : null) ?? overrideTextRunsProblem(childType ?? undefined, patch);
      if (cropMask) throw new JavValidationError(`${path}.overrides.${child}: ${cropMask}`);
    }
    children?.forEach((c, i) => check(c, `${path}.children[${i}]`));
  };
  const typeOf = nodeTypesById(doc.pages.filter(isPageObject));
  const pageIds = new Map<string, string>();
  const names = new Map<string, string>();
  doc.pages.forEach((page: unknown, i) => {
    const path = `${where}.pages[${i}]`;
    if (!isPageObject(page)) throw new JavValidationError(`${path}: no es una página válida`);
    const { id, name, children } = page;
    if (typeof id !== "string" || !PAGE_ID.test(id)) throw new JavValidationError(`${path}: id de página inválido`);
    if (reservedSegment(id)) throw new JavValidationError(`${path}: ${reservedKeyMessage(id)}`);
    if (pageIds.has(id)) throw new JavValidationError(`${path}: el id de página "${id}" se repite (${pageIds.get(id)})`);
    pageIds.set(id, path);
    if (typeof name !== "string" || !isSafePageName(name)) {
      throw new JavValidationError(`${path}.name: nombre de página inválido (1–60 caracteres, sin saltos de línea ni < > { } \` \\, sin empezar por @ ni ser *)`);
    }
    if (names.has(pageKey(name))) throw new JavValidationError(`${path}.name: ya existe una página «${name.trim()}»`);
    names.set(pageKey(name), path);
    if (page.background !== undefined && !(typeof page.background === "string" && isSafeColor(page.background))) {
      throw new JavValidationError(`${path}.background: color inválido`);
    }
    if (page.library !== undefined && !PageLibrarySchema.safeParse(page.library).success) {
      throw new JavValidationError(`${path}.library: id de librería inválido`);
    }
    if (page.guides !== undefined) {
      try {
        parsePageGuides(page.guides, `${path}.guides`);
      } catch (e) {
        throw new JavValidationError((e as Error).message);
      }
    }
    if (!Array.isArray(children)) throw new JavValidationError(`${path}.children: debe ser una lista de nodos`);
    children.forEach((n, j) => check(n, `${path}.children[${j}]`));
  });
  // Los ids de página comparten espacio con los de nodo.
  for (const page of doc.pages) {
    walk(page.children, (n) => {
      if (pageIds.has(n.id)) throw new JavValidationError(`${pageIds.get(n.id)}: el id de página "${n.id}" ya lo usa un nodo`);
    });
  }
  const cycle = componentCycles(doc.pages)[0];
  if (cycle) throw new JavValidationError(`${where}: ${componentCycleMessage(cycle)}`);
  const prototypeSourceIds = prototypeSources(doc);
  for (const page of doc.pages) walk(page.children, (n) => {
    if (n.prototype?.length && !prototypeSourceIds.has(n.id)) throw new JavValidationError(`${where}.${n.id}.prototype: origen fuera de un frame raíz visible`);
  });
  const responsiveError = responsiveProblem(doc);
  if (responsiveError) throw new JavValidationError(responsiveError);
  const motionError = motionProblem(doc);
  if (motionError) throw new JavValidationError(motionError);
  const dataError = dataDocumentProblem(doc);
  if (dataError) throw new JavValidationError(dataError);
  const codeError = codeLayerProblem(doc);
  if (codeError) throw new JavValidationError(codeError);
  const connectionError = checkCodeConnect(doc);
  if (connectionError) throw new JavValidationError(connectionError);
  const runsError = effectiveTextRunsProblem(doc);
  if (runsError) throw new JavValidationError(runsError);
  return doc;
}

/** Spec 032 · esquemas de librería (definidos en core/library/shared.ts para que repairLibraries no importe este módulo). */
export { LibrariesSchema, LibraryInfoSchema, LibraryLinkSchema, LibraryRefSchema } from "../library/shared.ts";
