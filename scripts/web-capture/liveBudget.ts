/** El objetivo local es un cuadro. Solo dos casos superan ese tiempo en los runners de Ubuntu. */
export const BLOCK_TARGET_MS = 16;

export function liveBlockBudget(label: string, ci: boolean) {
  if (ci && label === "tabla") return 30;
  if (ci && label === "imagen-3mib") return 120;
  return BLOCK_TARGET_MS;
}
