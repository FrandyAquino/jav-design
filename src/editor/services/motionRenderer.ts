import type { JavDocument } from "../../core/model/types.ts";
import type { Motion } from "../../core/model/motion.ts";
export interface MotionRenderer {
  render(
    doc: JavDocument,
    frameId: string,
    timeMs: number,
    motion: Motion,
  ): void;
  close(): void;
}
let factory:
  | ((host: HTMLElement, signal: AbortSignal) => Promise<MotionRenderer>)
  | undefined;
export function configureMotionRenderer(
  value: NonNullable<typeof factory>,
): void {
  factory = value;
}
export function createMotionRenderer(
  host: HTMLElement,
  signal: AbortSignal,
): Promise<MotionRenderer> {
  if (!factory) throw new Error("Motion: renderer no disponible");
  return factory(host, signal);
}
