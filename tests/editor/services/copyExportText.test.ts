import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { copyTailwind } from "../../../src/editor/features/code/copyTailwind.ts";
import { writeExportText } from "../../../src/editor/services/copyExportText.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";

class FakeClipboardItem {
  constructor(readonly parts: Record<string, Promise<Blob>>) {}
}

function clipboard(t: TestContext, item: typeof FakeClipboardItem | undefined, write?: (items: FakeClipboardItem[]) => Promise<void>) {
  const texts: string[] = [];
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const oldItem = Object.getOwnPropertyDescriptor(globalThis, "ClipboardItem");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true, value: { clipboard: { write, writeText: async (text: string) => { texts.push(text); } } },
  });
  Object.defineProperty(globalThis, "ClipboardItem", { configurable: true, value: item });
  t.after(() => {
    if (oldNavigator) Object.defineProperty(globalThis, "navigator", oldNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
    if (oldItem) Object.defineProperty(globalThis, "ClipboardItem", oldItem);
    else Reflect.deleteProperty(globalThis, "ClipboardItem");
  });
  return texts;
}

test("SVG conserva su tipo de imagen y su marcado cuando admite ClipboardItem", async t => {
  const clips: FakeClipboardItem[] = [];
  const texts = clipboard(t, FakeClipboardItem, async items => { clips.push(...items); });
  const svg = "<svg/>";
  await writeExportText(Promise.resolve(svg), ["text/plain", "image/svg+xml"]);
  assert.deepEqual(Object.keys(clips[0]!.parts), ["text/plain", "image/svg+xml"]);
  for (const [type, part] of Object.entries(clips[0]!.parts)) {
    const blob = await part;
    assert.equal(blob.type, type);
    assert.equal(await blob.text(), svg);
  }
  assert.deepEqual(texts, []);
});

test("portapapeles sin ClipboardItem usa texto", async t => {
  const texts = clipboard(t, undefined, async () => assert.fail("sin ClipboardItem no se llama write"));
  await writeExportText(Promise.resolve("<svg/>"), ["text/plain", "image/svg+xml"]);
  assert.deepEqual(texts, ["<svg/>"]);
});

test("rechazo del tipo de imagen cae al marcado sin volver a generarlo", async t => {
  const texts = clipboard(t, FakeClipboardItem, async () => { throw new Error("tipo no admitido"); });
  await writeExportText(Promise.resolve("<svg/>"), ["text/plain", "image/svg+xml"]);
  assert.deepEqual(texts, ["<svg/>"]);
  await assert.rejects(writeExportText(Promise.reject(new Error("capa eliminada"))), /capa eliminada/);
  assert.deepEqual(texts, ["<svg/>"]);
});

test("Tailwind avisa cuando no hay CSS y confirma cada copia de texto válida", async t => {
  const texts = clipboard(t, undefined);
  const state = useEditor.getState(), toasts = useToasts.getState();
  t.after(() => { useEditor.setState(state, true); useToasts.setState(toasts, true); });
  const doc = blankDocument("Prueba");
  doc.pages[0]!.children = [{ id: "frame", type: "frame", width: 120, height: 100 }];
  useEditor.setState({ doc: { ...doc, variables: {} }, selection: ["frame"] });
  await copyTailwind("css");
  assert.deepEqual(texts, []);
  assert.equal(useToasts.getState().toasts.at(-1)?.message, "La selección no requiere CSS de Tailwind");
  await copyTailwind("html");
  assert.match(texts[0]!, /<div/);
  assert.equal(useToasts.getState().toasts.at(-1)?.message, "HTML + Tailwind copiado");
  useEditor.setState({ doc });
  await copyTailwind("css");
  assert.match(texts[1]!, /@theme/);
  assert.equal(useToasts.getState().toasts.at(-1)?.message, "CSS de Tailwind copiado");
});
