import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem, ChatThread } from "../../../../src/core/agents/chat.ts";
import type { ThreadGroup } from "../../../../src/core/agents/group.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { groupOf } from "../../../../src/editor/features/agent/groupModel.ts";
import { onVariantsRequest, requestVariants } from "../../../../src/editor/features/agent/variantsIntent.ts";
import {
  canJudge,
  defaultPick,
  judgeActionLabel,
  judgeBlocker,
  judgeReasonLine,
  judgeView,
  pickBlocker,
  pickButtonLabel,
  pickHelp,
  pickOptions,
  pickToast,
  scoreLabel,
  sourceExists,
  variantOfNode,
} from "../../../../src/editor/features/agent/variantsModel.ts";

const AT = "2026-10-30T12:00:00.000Z";
const item = (kind: ChatItem["kind"], text: string, over: Partial<ChatItem> = {}): ChatItem => ({ id: 0, kind, text, at: AT, ...over });
const VINFO = { sourceId: "hero", sourceName: "Hero", pageId: "p1", axis: "layout" as const, judge: true };
const DIRS = ["Dos columnas", "Tarjetas en rejilla", "Asimétrica editorial"];

const variant = (name: string, index: number, over: Partial<ChatThread> = {}, g: Partial<ThreadGroup> = {}): ChatThread => ({
  id: name,
  provider: "claude",
  model: "claude-sonnet-5-5",
  title: name,
  agentName: name,
  status: "idle",
  items: [item("assistant", "Hecho")],
  sessions: {},
  createdAt: AT,
  updatedAt: AT,
  group: { id: "gabc", mode: "variants", index, size: 3, color: index, zoneId: `z${index + 1}`, docId: "doc", origin: "editor", direction: DIRS[index], variant: VINFO, ...g },
  ...over,
});
const judge = (text: string, over: Partial<ChatThread> = {}): ChatThread => ({
  id: "j",
  provider: "claude",
  model: "claude-sonnet-5-5",
  title: "Crítico",
  agentName: "Otto",
  status: "idle",
  items: [item("user", "puntúa"), item("assistant", text, { role: "critic" })],
  sessions: {},
  createdAt: AT,
  updatedAt: AT,
  judge: { groupId: "gabc", origin: "editor" },
  ...over,
});
const VERDICT = "PUNTUACIÓN Nova: 8/10 — jerarquía clara\nPUNTUACIÓN Lía: 6,5/10 — densa\nPUNTUACIÓN Bruno: 7/10 — rara\nRECOMENDADA: Nova";
const base = () => [variant("Nova", 0), variant("Lía", 1), variant("Bruno", 2)];

const docOf = (children: JavNode[]): JavDocument => ({
  format: "jav",
  version: 2,
  name: "Doc",
  variables: {},
  pages: [{ id: "p1", name: "Página 1", children }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
});
const frame = (id: string): JavNode => ({ id, type: "frame", name: id });
const full = docOf([frame("hero"), frame("z1"), frame("z2"), frame("z3")]);

test("judgeView: juicio leído del hilo juez sembrado", () => {
  const v = judgeView([...base(), judge(VERDICT)], "gabc")!;
  assert.equal(v.threadId, "j");
  assert.equal(v.state, "done");
  assert.deepEqual(v.judgement!.scores.map((s) => [s.name, s.score]), [["Nova", 8], ["Lía", 6.5], ["Bruno", 7]]);
  assert.equal(v.judgement!.recommended, "Nova");
  assert.equal(judgeView(base(), "gabc"), null);
  assert.equal(judgeView([...base(), judge(VERDICT)], "gotro"), null);
  assert.equal(scoreLabel(8), "8");
  assert.equal(scoreLabel(6.5), "6,5");
});

test("defaultPick: recomendada > hilo abierto > primera terminada", () => {
  const scored = groupOf([...base(), judge(VERDICT)], "Nova")!;
  assert.equal(defaultPick(scored, "Bruno"), "z1");
  const plain = groupOf(base(), "Nova")!;
  assert.equal(defaultPick(plain, "Bruno"), "z3");
  // Hilo abierto que no es una variante (el juez o uno suelto): la primera terminada.
  const mixed = groupOf([variant("Nova", 0, { status: "error" }), variant("Lía", 1), variant("Bruno", 2)], "Nova")!;
  assert.equal(defaultPick(mixed, "j"), "z2");
  // La recomendada sin frame no se preselecciona.
  const opts = pickOptions(scored, docOf([frame("hero"), frame("z2"), frame("z3")]));
  assert.equal(defaultPick(scored, null, opts), "z2");
});

test("pickOptions: filas en orden con nota y las de frame inexistente desactivadas", () => {
  const view = groupOf([...base(), judge(VERDICT)], "Nova")!;
  const opts = pickOptions(view, docOf([frame("hero"), frame("z1"), frame("z3")]));
  assert.deepEqual(opts.map((o) => o.zoneId), ["z1", "z2", "z3"]);
  assert.deepEqual(opts.map((o) => o.disabled), [null, "El frame de esa variante ya no existe", null]);
  assert.deepEqual(opts.map((o) => o.score), [8, 6.5, 7]);
  assert.deepEqual(opts.map((o) => o.recommended), [true, false, false]);
  assert.equal(opts[0]!.zoneName, "Nova · Dos columnas");
  assert.equal(pickButtonLabel(opts[0]!.zoneName), "Usar «Nova · Dos columnas»");
  assert.ok(pickOptions(view, null).every((o) => o.disabled));
});

test("pickBlocker y judgeBlocker: cada motivo", () => {
  const idle = groupOf(base(), "Nova")!;
  assert.equal(pickBlocker(idle), null);
  assert.equal(pickBlocker(idle, false), "Sin conexión con el servidor");
  const working = groupOf([variant("Nova", 0, { status: "running" }), variant("Lía", 1)], "Nova")!;
  assert.equal(pickBlocker(working), "Espera a que terminen o detenlos");
  const judging = groupOf([...base(), judge(VERDICT, { status: "running" })], "Nova")!;
  assert.equal(pickBlocker(judging), "El Crítico está puntuando; espera o detenlo");

  assert.equal(judgeBlocker(idle, { connected: true, runningGrouped: 0 }), null);
  assert.equal(judgeBlocker(idle, { connected: true, runningGrouped: 6 }), "Ya hay 6 agentes trabajando en paralelo; detén alguno para lanzar más");
  assert.equal(judgeBlocker(idle, { connected: false, runningGrouped: 0 }), "Sin conexión con el servidor");
  assert.equal(judgeBlocker(judging, { connected: true, runningGrouped: 1 }), "El Crítico ya está puntuando");
});

test("canJudge: ≥ 2 terminadas y nadie trabajando; etiqueta Puntuar / Volver a puntuar", () => {
  const idle = groupOf(base(), "Nova")!;
  assert.equal(canJudge(idle), true);
  assert.equal(judgeActionLabel(idle), "Puntuar");
  const stopped = (name: string, i: number) => variant(name, i, { items: [item("status", "Detenido")] });
  assert.equal(canJudge(groupOf([variant("Nova", 0), stopped("Lía", 1), stopped("Bruno", 2)], "Nova")!), false);
  assert.equal(canJudge(groupOf([variant("Nova", 0), variant("Lía", 1, { status: "running" }), variant("Bruno", 2)], "Nova")!), false);
  const scored = groupOf([...base(), judge(VERDICT)], "Nova")!;
  assert.equal(canJudge(scored), true);
  assert.equal(judgeActionLabel(scored), "Volver a puntuar");
  assert.equal(canJudge(groupOf([...base(), judge(VERDICT, { status: "running" })], "Nova")!), false);
  // Otros modos: nunca.
  assert.equal(canJudge({ ...idle, mode: "compare" }), false);
});

test("variantOfNode: contenedor de variante del editor, con el motivo si alguien trabaja", () => {
  const threads = base();
  assert.deepEqual(variantOfNode(threads, "z2"), { groupId: "gabc", threadId: "Lía", zoneId: "z2", zoneName: "Lía · Tarjetas en rejilla", blocker: null });
  assert.equal(variantOfNode(threads, "hero"), null);
  assert.equal(variantOfNode(threads, "z2", "otro-doc"), null);
  assert.equal(variantOfNode([variant("Nova", 0, { status: "running" }), variant("Lía", 1)], "z2")!.blocker, "Espera a que terminen o detenlos");
  // Grupo MCP: el editor no elige.
  assert.equal(variantOfNode([variant("Nova", 0, {}, { origin: "mcp" })], "z1"), null);
});

test("pickHelp, motivo del Crítico y original existente", () => {
  assert.equal(pickHelp("archive", "Hero", true), "Ocupa el lugar de «Hero». El original y las demás pasan a la página «Variantes». Se deshace con ⌘Z.");
  assert.equal(pickHelp("delete", "Hero", true), "Ocupa el lugar de «Hero». El original y las demás se borran. Se deshace con ⌘Z.");
  assert.equal(pickHelp("delete", "Hero", false), "«Hero» ya no existe: la elegida se queda donde está.");
  const view = groupOf([...base(), judge(VERDICT)], "Nova")!;
  const j = view.variant!.judge!.judgement;
  assert.equal(judgeReasonLine(j, "Nova"), "Crítico: jerarquía clara");
  assert.equal(judgeReasonLine(j, "Lía"), null);
  const inferred = groupOf([...base(), judge("PUNTUACIÓN Lía: 9/10 — bien")], "Nova")!.variant!.judge!.judgement;
  assert.equal(judgeReasonLine(inferred, "Lía"), "Crítico: no dijo cuál recomienda; esta tiene la mejor nota");
  assert.equal(sourceExists(view, full), true);
  assert.equal(sourceExists(view, docOf([frame("z1")])), false);
});

test("pickToast: archivadas o borradas, sin contar el original", () => {
  assert.deepEqual(pickToast({ action: "archive", archived: 3, deleted: 0 }, "Nova · Dos columnas"), {
    message: "Usando «Nova · Dos columnas» · 2 variantes archivadas en «Variantes»",
    tone: "info",
    duration: 6000,
    group: "variant-pick",
  });
  assert.equal(pickToast({ action: "delete", archived: 0, deleted: 3 }, "Nova").message, "Usando «Nova» · 2 variantes borradas");
  assert.equal(pickToast({ action: "delete", archived: 0, deleted: 1 }, "Nova", false).message, "Usando «Nova» · 1 variante borrada");
  assert.equal(pickToast({ action: "archive", archived: 1, deleted: 0 }, "Nova").message, "Usando «Nova»");
});

test("variantsIntent: entrega a los suscritos y guarda la petición si aún no hay nadie", () => {
  let calls = 0;
  requestVariants();
  const off = onVariantsRequest(() => calls++);
  assert.equal(calls, 1);
  requestVariants();
  assert.equal(calls, 2);
  off();
  requestVariants();
  assert.equal(calls, 2);
  const off2 = onVariantsRequest(() => calls++);
  assert.equal(calls, 3);
  off2();
});
