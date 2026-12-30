import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { prototypeStartFrame } from "../../../src/core/model/prototype.ts";
import { prototypeOverview, PROTOTYPE_OVERVIEW_MAX_LINKS, PROTOTYPE_REACH_MAX_LINKS } from "../../../src/core/model/prototypeOverview.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

function fixture(): JavDocument {
  const doc = blankDocument("Flujo");
  const page = doc.pages[0]!;
  page.children = [
    { id: "home", type: "frame", name: "Inicio", width: 400, height: 300, children: [
      { id: "go", type: "text", text: "Ir", prototype: [
        { trigger: "click", action: "navigate", targetId: "detail" },
        { trigger: "hover", action: "overlay", targetId: "gone" },
        { trigger: "afterDelay", action: "navigate", targetId: "hidden", delayMs: 500 },
      ] },
      { id: "nested", type: "frame", children: [{ id: "deep", type: "text", text: "x" }] },
      { id: "toNested", type: "text", text: "a", prototype: [{ trigger: "click", action: "navigate", targetId: "nested" }] },
      { id: "toNote", type: "text", text: "b", prototype: [{ trigger: "click", action: "overlay", targetId: "memo" }] },
      { id: "ghost", type: "text", text: "c", visible: false, prototype: [{ trigger: "click", action: "navigate", targetId: "detail" }] },
    ] },
    { id: "detail", type: "frame", name: "Detalle", children: [
      { id: "backBtn", type: "text", text: "Volver", prototype: [{ trigger: "click", action: "back" }] },
      { id: "toTail", type: "text", text: "d", prototype: [{ trigger: "click", action: "navigate", targetId: "tail" }] },
    ] },
    { id: "hidden", type: "frame", name: "Oculto", visible: false, children: [
      { id: "inHidden", type: "text", text: "e", prototype: [{ trigger: "click", action: "navigate", targetId: "home" }] },
    ] },
    { id: "memo", type: "frame", note: true },
    { id: "orphan", type: "frame", name: "Suelto" },
  ];
  doc.pages.push({ id: "p2", name: "Otra", children: [{ id: "tail", type: "frame", name: "Final" }] });
  return doc;
}

test("overview classifies every destination problem and explains source problems", () => {
  const doc = fixture(), before = JSON.stringify(doc);
  const o = prototypeOverview(doc, "home");
  assert.equal(JSON.stringify(doc), before, "pure: never mutates");
  const by = (source: string, trigger: string) => o.links.find((l) => l.sourceId === source && l.trigger === trigger)!;
  assert.equal(by("go", "click").status, "ok");
  assert.equal(by("go", "click").targetName, "Detalle");
  assert.equal(by("go", "hover").status, "missing");
  assert.equal(by("go", "afterDelay").status, "hidden");
  assert.equal(by("toNested", "click").status, "notRoot");
  assert.equal(by("toNote", "click").status, "note");
  assert.equal(by("backBtn", "click").status, "back");
  assert.equal(by("ghost", "click").status, "sourceHidden");
  assert.equal(by("inHidden", "click").status, "sourceOutside");
  assert.equal(by("toTail", "click").status, "ok");
  assert.equal(by("toTail", "click").targetPageId, "p2");
  assert.equal(o.start?.id, "home");
  assert.deepEqual(o.reachable, ["home", "detail", "tail"]);
  assert.deepEqual(o.unreachable!.map((f) => f.id), ["orphan"]);
  assert.equal(o.problems, 6);
  assert.equal(o.truncated, false);
  for (const l of o.links) assert.equal(typeof l.frameId === "string" || l.frameId === null, true);
});

test("overview without a valid start keeps the list and reports nothing reachable", () => {
  const o = prototypeOverview(fixture(), "missing-start");
  assert.equal(o.start, null);
  assert.equal(o.reachable, null);
  assert.equal(o.unreachable, null);
  assert.ok(o.links.length > 0);
});

test("overview is bounded", () => {
  const doc = blankDocument("Grande");
  const kids: JavNode[] = Array.from({ length: PROTOTYPE_OVERVIEW_MAX_LINKS + 20 }, (_, i) => ({ id: `t${i}`, type: "text", text: "x", prototype: [{ trigger: "click", action: "navigate", targetId: "nope" }] }));
  doc.pages[0]!.children = [{ id: "root", type: "frame", children: kids }];
  const o = prototypeOverview(doc, "root");
  assert.equal(o.links.length, PROTOTYPE_OVERVIEW_MAX_LINKS);
  assert.equal(o.truncated, true);
});

test("start frame follows the selected root, else the first visible root of the page", () => {
  const doc = fixture();
  assert.equal(prototypeStartFrame(doc, ["detail"], doc.pages[0]!.id)?.id, "detail");
  assert.equal(prototypeStartFrame(doc, ["go"], doc.pages[0]!.id)?.id, "home");
  assert.equal(prototypeStartFrame(doc, [], "p2")?.id, "tail");
  assert.equal(prototypeStartFrame(doc, [], "nope"), null);
});

test("reachability and problem count use every link, not only the listed ones", () => {
  const doc = blankDocument("Ruta larga");
  const filler: JavNode[] = Array.from({ length: PROTOTYPE_OVERVIEW_MAX_LINKS + 10 }, (_, i) => ({ id: `f${i}`, type: "text", text: "x", prototype: [{ trigger: "click", action: "navigate", targetId: "nope" }] }));
  doc.pages[0]!.children = [
    { id: "root", type: "frame", children: [...filler, { id: "late", type: "text", text: "y", prototype: [{ trigger: "click", action: "navigate", targetId: "end" }] }] },
    { id: "end", type: "frame" },
  ];
  const o = prototypeOverview(doc, "root");
  assert.equal(o.truncated, true);
  assert.ok(!o.links.some((l) => l.sourceId === "late"), "la ruta queda fuera de la lista visible");
  assert.deepEqual(o.reachable, ["root", "end"]);
  assert.deepEqual(o.unreachable, []);
  assert.equal(o.problems, PROTOTYPE_OVERVIEW_MAX_LINKS + 10);
});

test("over the reach cap the overview says reachability is unknown instead of claiming no path", () => {
  const doc = blankDocument("Enorme");
  const kids: JavNode[] = Array.from({ length: PROTOTYPE_REACH_MAX_LINKS + 1 }, (_, i) => ({ id: `t${i}`, type: "text", text: "x", prototype: [{ trigger: "click", action: "navigate", targetId: "root" }] }));
  doc.pages[0]!.children = [{ id: "root", type: "frame", children: kids }, { id: "other", type: "frame" }];
  const o = prototypeOverview(doc, "root");
  assert.equal(o.reachable, null);
  assert.equal(o.unreachable, null);
  assert.equal(o.problems, null);
  assert.equal(o.truncated, true);
});

test("problems are listed first so known errors past the cap stay visible", () => {
  const doc = blankDocument("Prioridad");
  const ok: JavNode[] = Array.from({ length: PROTOTYPE_OVERVIEW_MAX_LINKS }, (_, i) => ({ id: `ok${i}`, type: "text", text: "x", prototype: [{ trigger: "click", action: "navigate", targetId: "end" }] }));
  const bad: JavNode[] = Array.from({ length: PROTOTYPE_OVERVIEW_MAX_LINKS + 1 }, (_, i) => ({ id: `bad${i}`, type: "text", text: "x", prototype: [{ trigger: "click", action: "navigate", targetId: "nope" }] }));
  doc.pages[0]!.children = [{ id: "root", type: "frame", children: [...ok, ...bad] }, { id: "end", type: "frame" }];
  const o = prototypeOverview(doc, "root");
  assert.equal(o.problems, PROTOTYPE_OVERVIEW_MAX_LINKS + 1);
  assert.equal(o.links.length, PROTOTYPE_OVERVIEW_MAX_LINKS);
  assert.ok(o.links.every((l) => l.status === "missing"));
  assert.equal(o.truncated, true);
  doc.pages[0]!.children[0]!.children = [...ok, bad[0]!];
  const one = prototypeOverview(doc, "root");
  assert.equal(one.problems, 1);
  assert.ok(one.links.some((l) => l.sourceId === "bad0"));
});
