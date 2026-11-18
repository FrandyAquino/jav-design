import { z } from "zod";
import { RESERVED_KEYS } from "./safe.ts";
import { walk } from "./tree.ts";
import type { JavDocument, JavNode } from "./types.ts";

export const CODE_LIMITS = {
  sourceChars: 65536,
  propsBytes: 16384,
  propsDepth: 8,
  maxSide: 1920,
  operationMs: 8000,
  launchMs: 20000,
  sessionMs: 120000,
  imageBytes: 3 * 1024 * 1024,
  outputBytes: 2 * 1024 * 1024,
  nodes: 500,
  depth: 32,
} as const;

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
type CodeProps = { [key: string]: JsonValue };

function validCodeProps(value: unknown): value is CodeProps {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  let bytes = 0;
  const textBytes = (text: string): number => text.length > CODE_LIMITS.propsBytes
    ? CODE_LIMITS.propsBytes + 1
    : new TextEncoder().encode(JSON.stringify(text)).length;
  const visit = (item: unknown, depth: number): boolean => {
    if (depth > CODE_LIMITS.propsDepth || bytes > CODE_LIMITS.propsBytes) return false;
    if (item === null) bytes += 4;
    else if (typeof item === "boolean") bytes += item ? 4 : 5;
    else if (typeof item === "number") {
      if (!Number.isFinite(item)) return false;
      bytes += JSON.stringify(item).length;
    } else if (typeof item === "string") bytes += textBytes(item);
    else if (typeof item === "object") {
      const array = Array.isArray(item);
      const prototype = Object.getPrototypeOf(item);
      if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false;
      const keys = Reflect.ownKeys(item);
      if (keys.length > CODE_LIMITS.propsBytes || keys.some(key => typeof key !== "string" || RESERVED_KEYS.has(key))) return false;
      bytes += 2;
      if (array) {
        if (item.length > CODE_LIMITS.propsBytes / 2 || keys.length !== item.length + 1) return false;
        for (let i = 0; i < item.length; i++) {
          const descriptor = Object.getOwnPropertyDescriptor(item, String(i));
          if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return false;
          if (i) bytes++;
          if (!visit(descriptor.value, depth + 1)) return false;
        }
      } else {
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i] as string, descriptor = Object.getOwnPropertyDescriptor(item, key)!;
          if (!descriptor.enumerable || !("value" in descriptor)) return false;
          bytes += textBytes(key) + 1 + (i ? 1 : 0);
          if (!visit(descriptor.value, depth + 1)) return false;
        }
      }
    } else return false;
    return bytes <= CODE_LIMITS.propsBytes;
  };
  return visit(value, 0);
}

export const CodeLayerSchema = z.object({
  kind: z.enum(["react", "generator"]),
  source: z.string().min(1).max(CODE_LIMITS.sourceChars),
  props: z.custom<CodeProps>(validCodeProps, {
    error: "code.props: objeto JSON de hasta 16 KiB y profundidad 8, sin claves reservadas",
  }).optional(),
}).strict();
export type CodeLayer = z.infer<typeof CodeLayerSchema>;

/** Eligible roots only; configuration is inert until an explicit execution request. */
export function codeLayerRoots(doc: JavDocument): JavNode[] {
  return doc.pages.flatMap(page => page.library ? [] : page.children.filter(node =>
    node.type === "frame" && node.visible !== false && !node.note && !node.reusable && !node.variantSet && !node.chart,
  ));
}

export function codeLayerExpected(node: JavNode): string {
  return JSON.stringify(node.code ?? null);
}

export function codeLayerProblem(doc: JavDocument): string | null {
  const roots = new Set(codeLayerRoots(doc));
  let problem: string | null = null;
  for (const page of doc.pages) walk(page.children, node => {
    if (node.code !== undefined && !roots.has(node))
      problem ??= `${node.id}.code: solo en un frame raíz visible, sin nota, componente reutilizable ni conjunto de variantes, fuera de páginas de librería`;
  });
  return problem;
}

export function repairCodeLayers(doc: JavDocument, pages = doc.pages): string[] {
  const roots = new Set(codeLayerRoots({ ...doc, pages })), dropped: string[] = [];
  for (const page of pages) walk(page.children, node => {
    if (node.code !== undefined && (!roots.has(node) || !CodeLayerSchema.safeParse(node.code).success)) {
      delete node.code;
      dropped.push(`${node.id}.code`);
    }
    for (const [child, patch] of Object.entries(node.overrides ?? {})) {
      if (Object.hasOwn(patch, "code")) {
        delete patch.code;
        dropped.push(`${node.id}/${child}.code`);
        if (!Object.keys(patch).length) delete node.overrides![child];
      }
    }
    if (node.overrides && !Object.keys(node.overrides).length) delete node.overrides;
  });
  return dropped;
}

export function codeViewport(root: JavNode): { width: number; height: number } {
  const { width, height } = root;
  if (typeof width !== "number" || typeof height !== "number" || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || width > CODE_LIMITS.maxSide || height > CODE_LIMITS.maxSide)
    throw new Error("code: la ejecución requiere ancho y alto enteros fijos de 1 a 1920 px");
  return { width, height };
}
