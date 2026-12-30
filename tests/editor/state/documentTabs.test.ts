import assert from "node:assert/strict";
import { test } from "node:test";
import { cancelPendingClose } from "../../../src/editor/state/pendingClose.ts";
import { closeCurrentDocument, closeDocumentTab, getDocumentTabs, lastClosedDocument, MAX_TABS, parseTabs, previousDocument, switchTabs } from "../../../src/editor/state/documentTabs.ts";
import { useEditor } from "../../../src/editor/state/store.ts";

test("switchTabs: el documento que se deja ocupa el hueco del que se abre", () => {
  assert.deepEqual(switchTabs([], "", "a"), []);
  assert.deepEqual(switchTabs([], "a", "b"), ["a"]);
  assert.deepEqual(switchTabs(["a", "x", "y"], "b", "x"), ["a", "b", "y"]);
  assert.deepEqual(switchTabs(["a"], "b", "c"), ["b", "a"]);
  assert.equal(switchTabs(["1", "2", "3", "4", "5", "6"], "b", "c").length, MAX_TABS);
});

test("parseTabs: solo ids válidos, sin repetir", () => {
  assert.deepEqual(parseTabs('["uno","uno","../x",3]'), ["uno"]);
  for (const bad of [null, "", "{", "{}"]) assert.deepEqual(parseTabs(bad), []);
});

test("previousDocument: si el último dejado se borró, ofrece el siguiente que exista", () => {
  for (const docId of ["a", "b", "c"]) useEditor.setState({ docId });
  assert.equal(previousDocument([{ id: "a" }, { id: "b" }, { id: "c" }]), "b");
  assert.equal(previousDocument([{ id: "a" }, { id: "c" }]), "a");
  assert.equal(previousDocument([{ id: "c" }]), undefined);
  useEditor.setState({ docId: "" });
});

test("⇧⌘T: devuelve la última pestaña quitada que exista y no esté abierta", () => {
  const all = ["p", "q", "r"].map((id) => ({ id }));
  for (const docId of ["p", "q", "r"]) useEditor.setState({ docId });
  closeDocumentTab("p");
  closeDocumentTab("q");
  closeDocumentTab("no-abierta");
  assert.equal(lastClosedDocument(all), "q");
  assert.equal(lastClosedDocument([{ id: "p" }]), "p");
  useEditor.setState({ docId: "q" });
  assert.equal(lastClosedDocument(all), "p");
  useEditor.setState({ docId: "p" });
  assert.equal(lastClosedDocument(all), undefined);
  useEditor.setState({ docId: "" });
});

test("⌘W: el documento cerrado no queda entre las pestañas y ⇧⌘T lo devuelve", () => {
  const all = ["m", "n", "o"].map((id) => ({ id }));
  for (const id of [...getDocumentTabs()]) closeDocumentTab(id);
  useEditor.setState({ docId: "m" });
  for (const id of [...getDocumentTabs()]) closeDocumentTab(id);
  assert.equal(closeCurrentDocument(all), undefined, "sin otro abierto no hay a dónde ir");
  useEditor.setState({ docId: "n" });
  assert.equal(closeCurrentDocument(all), "m");
  useEditor.setState({ docId: "m" });
  assert.ok(!getDocumentTabs().includes("n"));
  assert.equal(lastClosedDocument(all), "n");
  // Si al final se abre otro distinto, no se cierra nada.
  useEditor.setState({ docId: "n" });
  assert.equal(closeCurrentDocument(all), "m");
  useEditor.setState({ docId: "o" });
  assert.ok(getDocumentTabs().includes("n"));
  useEditor.setState({ docId: "" });
});

test("⌘W: si la otra pestaña no llega a abrirse, abrirla después no cierra la de origen", () => {
  const all = ["u", "v"].map((id) => ({ id }));
  for (const cancel of [cancelPendingClose, () => { useEditor.setState({ connected: true }); useEditor.setState({ connected: false }); }]) {
    for (const id of [...getDocumentTabs()]) closeDocumentTab(id);
    useEditor.setState({ docId: "u" });
    useEditor.setState({ docId: "v" });
    assert.equal(closeCurrentDocument(all), "u");
    cancel();
    useEditor.setState({ docId: "u" });
    assert.ok(getDocumentTabs().includes("v"));
  }
  useEditor.setState({ docId: "" });
});
