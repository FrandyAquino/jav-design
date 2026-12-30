import { paintsOf, strokesOf } from "../../../core/model/paints.ts";
import type { JavNode } from "../../../core/model/types.ts";

/** Hijo dibujado dentro de la caja de «Medidas»: el texto es una barra estrecha, el resto un bloque. */
export interface DevChild {
  id: string;
  text: boolean;
}

/** Lectura de «Medidas» del panel Dev (Pen ha4WG · «Spec Section»): solo presenta valores del nodo resuelto. */
export interface DevSpecs {
  size: string;
  padding: string;
  gap: string;
  radius: string;
  fill: string;
  stroke: string;
  children: DevChild[];
}

/** Cuántos hijos caben en la caja de 296 px sin tapar el tamaño. */
export const DEV_MAX_CHILDREN = 6;
const NONE = "—";

const num = (v: number) => String(Math.round(v * 100) / 100);

/** Resuelve `$variable` con los modos efectivos del nodo; `undefined` si no se puede. Sin él, se muestra el token. */
export type DevResolve = (value: unknown) => unknown;

/**
 * Un componente numérico tal como se lee: número, número resuelto de un `$token` o el propio token. Nunca «0» para
 * algo desconocido: un valor que no se entiende se muestra tal cual (o «?» si ni siquiera es texto).
 */
function part(v: unknown, resolve?: DevResolve): string {
  if (typeof v === "number") return Number.isFinite(v) ? num(v) : "?";
  if (typeof v !== "string") return "?";
  if (v.startsWith("$")) {
    const r = resolve?.(v);
    if (typeof r === "number" && Number.isFinite(r)) return num(r);
    if (typeof r === "string" && r.trim() !== "" && Number.isFinite(Number(r))) return num(Number(r));
    return v;
  }
  return v;
}

function dimension(v: unknown, resolve?: DevResolve): string {
  if (v === "fill" || v === "fill_container") return "relleno";
  if (v === "hug" || v === "fit_content" || v === undefined) return "auto";
  return part(v, resolve);
}

/** `undefined` es el valor por defecto (0); cualquier otra cosa se lee componente a componente. */
function box(v: unknown, resolve?: DevResolve): string {
  if (v === undefined || v === null) return "0";
  if (Array.isArray(v)) {
    const parts = v.map((n) => part(n, resolve));
    return parts.every((p) => p === parts[0]) ? parts[0]! : parts.join(" ");
  }
  return part(v, resolve);
}

function paintLabel(node: JavNode): string {
  const first = paintsOf(node.fill)[0];
  if (!first) return NONE;
  if (first.type === "solid") return first.color;
  return first.type === "image" ? "imagen" : first.type === "texture" ? "textura" : first.type === "shader" ? "sombreador" : "degradado";
}

function strokeLabel(node: JavNode): string {
  const first = strokesOf(node.stroke ?? null)[0];
  if (!first) return NONE;
  const width = typeof first.width === "number" ? `${num(first.width)} ` : "";
  return `${width}${first.color}`.trim() || NONE;
}

export function devSpecs(node: JavNode, resolve?: DevResolve): DevSpecs {
  const kids = Array.isArray(node.children) ? node.children : [];
  return {
    size: `${dimension(node.width, resolve)} × ${dimension(node.height, resolve)}`,
    padding: Array.isArray(node.padding) ? node.padding.map((n) => part(n, resolve)).join(" ") : box(node.padding, resolve),
    gap: node.gap === undefined ? NONE : part(node.gap, resolve),
    radius: box(node.radius, resolve),
    fill: paintLabel(node),
    stroke: strokeLabel(node),
    children: kids.slice(0, DEV_MAX_CHILDREN).map((c) => ({ id: c.id, text: c.type === "text" })),
  };
}
