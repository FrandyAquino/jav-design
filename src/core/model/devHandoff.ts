import type { JavNode } from './types.ts';

export const DEV_ANNOTATION_MAX = 2000;
export function devAnnotationProblem(value: string): string | null {
  if (value.length > DEV_ANNOTATION_MAX) return 'devAnnotation: máximo 2000 caracteres';
  if (/[^\P{Cc}\n\t]/u.test(value)) return 'devAnnotation: sin caracteres de control';
  return null;
}

export function devHandoffPropProblem(type: string, props: object): string | null {
  const ready = (props as Record<string, unknown>).devReady;
  return ready != null && type !== 'frame' ? 'devReady: solo se admite en frames' : null;
}

/** Mover la capa no invalida el borrador de sus metadatos. */
export function devHandoffKey(node: JavNode | undefined): string {
  return JSON.stringify([node?.devAnnotation ?? null, node?.devReady ?? null]);
}
