import { z } from "zod";
import { isNodeIdParam, isSafePageName } from "../../core/model/safe.ts";

export const MAX_HOME_PROJECTS = 512;
export const MAX_PROJECT_RESULTS = 64;
export const MAX_SEARCH_RESULTS = 2048;

function safeLabel(value: string) {
  return value.length > 0 && value.length <= 128 && value === value.trim() && !/[<>\p{Cc}\p{Cf}\u2028\u2029]/u.test(value);
}

const id = z.string().refine(isNodeIdParam);
const name = z.string().refine(safeLabel);
const target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("page"), name: name.refine(isSafePageName), pageId: id }).strict(),
  z.object({ kind: z.enum(["screen", "component"]), name, pageId: id, nodeId: id }).strict(),
]);
export const homeTargetsSchema = z.object({
  entries: z.array(target).max(MAX_PROJECT_RESULTS), complete: z.boolean(),
}).strict();
export type HomeTargets = z.infer<typeof homeTargetsSchema>;

export function addTarget(targets: HomeTargets, kind: "page" | "screen" | "component", pageId: string, label?: string, nodeId?: string) {
  if (targets.entries.length >= MAX_PROJECT_RESULTS || !isNodeIdParam(pageId)) {
    targets.complete = false;
    return;
  }
  if (kind === "page") {
    const name = label?.trim();
    if (name && safeLabel(name) && isSafePageName(name)) targets.entries.push({ kind, name, pageId });
    else targets.complete = false;
  } else if (isNodeIdParam(nodeId)) {
    // Una capa sin nombre visible seguro conserva su destino mediante el mismo id que muestra el editor.
    const name = label && label.length <= 128 ? label.trim() : "";
    targets.entries.push({ kind, name: safeLabel(name) ? name : nodeId, pageId, nodeId });
  } else targets.complete = false;
}
