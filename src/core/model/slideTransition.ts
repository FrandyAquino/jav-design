export interface SlideTransition {
  kind: "none" | "fade" | "slide" | "smart";
  durationMs: number;
}
export const LEGACY_TRANSITION: SlideTransition = { kind: "fade", durationMs: 140 };
export function slideTransitionProblem(type: string, props: object): string | null {
  const value = (props as { slideTransition?: unknown }).slideTransition;
  return value != null && type !== "frame" ? "slideTransition: solo un frame lleva transición" : null;
}
