import assert from "node:assert/strict";
import { test } from "node:test";
import { captureRequest } from "../../../src/editor/services/captureRequest.ts";
import { capturePptxScene } from "../../../src/editor/services/pptxScene.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
test("capturas diferidas: cancelación y destino equivocado se rechazan antes del DOM", async () => {
  const original = useEditor.getState();
  try {
    useEditor.setState({ docId: "fijo", doc: blankDocument("Prueba"), patches: {} });
    const request = { type: "pptx:scene" as const, docId: "fijo", pageId: "p", revision: "r", documentHash: "a".repeat(64) };
    const abort = new AbortController(); abort.abort();
    await assert.rejects(captureRequest(request, abort.signal, "fijo"));
    await assert.rejects(captureRequest(request, new AbortController().signal, "anterior"), /documento cambió/);
    await assert.rejects(captureRequest({ ...request, docId: "otro" }, new AbortController().signal, "fijo"), /otro documento/);
    await assert.rejects(capturePptxScene(request, new AbortController().signal), /revisión del editor/);
    assert.equal(useEditor.getState().stage, original.stage);
  } finally { useEditor.setState(original); }
});
