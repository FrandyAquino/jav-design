import { type DocumentAction } from "../../../src/core/editorProtocol.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { ManagedDocument } from "../../../src/editor/services/net.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";
import {
  DOCUMENT_MISSING,
  DOCUMENT_RENAMED,
  closeDocumentDialog,
  deleteDescription,
  dialogBlocker,
  duplicateDocument,
  getDocumentsUi,
  openDeleteDocument,
  openRenameDocument,
  renameProblem,
  resetDocumentsUiForTests,
  setDocumentsRunnerForTests,
  setRenameDraft,
  submitDocumentDialog,
} from "../../../src/editor/state/documents.ts";

// Sprint 6 · diálogos de renombrar y borrar, y duplicar: modelo sin DOM.

type Call = { action: DocumentAction; input: { id: string; name?: string } };
let calls: Call[] = [];
let reply: (call: Call) => Promise<ManagedDocument>;
let release: (() => void) | null = null;

const DOCS = [
  { id: "landing", name: "Landing", updatedAt: "" },
  { id: "app", name: "App", updatedAt: "" },
];

beforeEach(() => {
  calls = [];
  reply = async (c) => ({ id: c.input.id, active: "landing", ...(c.input.name ? { name: c.input.name } : {}) });
  setDocumentsRunnerForTests((action, input) => {
    const call = { action, input };
    calls.push(call);
    return reply(call);
  });
  useEditor.setState({ connected: true, documents: DOCS, docId: "landing" });
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  setDocumentsRunnerForTests(null);
  resetDocumentsUiForTests();
  release = null;
});

const gate = () =>
  new Promise<void>((r) => {
    release = r;
  });

test("renombrar: abre con el nombre actual; mismo nombre cierra sin enviar", async () => {
  assert.equal(openRenameDocument("landing"), true);
  assert.equal(getDocumentsUi().dialog?.draft, "Landing");
  assert.equal(await submitDocumentDialog(), true);
  assert.equal(getDocumentsUi().dialog, null);
  assert.deepEqual(calls, []);
});

test("renombrar: nombre inválido muestra el motivo y no envía", async () => {
  openRenameDocument("landing");
  setRenameDraft("   ");
  assert.equal(renameProblem(getDocumentsUi().dialog), "Escribe un nombre.");
  assert.equal(await submitDocumentDialog(), false);
  assert.equal(getDocumentsUi().dialog?.error, "Escribe un nombre.");
  assert.deepEqual(calls, []);
});

test("renombrar: pendiente bloquea doble envío y cerrar; al confirmar cierra y avisa", async () => {
  openRenameDocument("landing");
  setRenameDraft("  Landing v2 ");
  const wait = gate();
  reply = async (c) => {
    await wait;
    return { id: c.input.id, active: "landing", name: "Landing v2" };
  };
  const first = submitDocumentDialog();
  assert.equal(getDocumentsUi().dialog?.pending, true);
  assert.equal(await submitDocumentDialog(), false);
  assert.equal(closeDocumentDialog(), false, "no se cierra mientras espera");
  release!();
  assert.equal(await first, true);
  assert.deepEqual(calls, [{ action: "rename", input: { id: "landing", name: "Landing v2" } }]);
  assert.equal(getDocumentsUi().dialog, null);
  assert.match(useToasts.getState().toasts.at(-1)!.message, /Landing v2/);
});

test("renombrar: error del servidor queda en el diálogo y se puede reintentar", async () => {
  openRenameDocument("landing");
  setRenameDraft("Otro");
  reply = async () => {
    throw new Error("No se pudo renombrar el documento.");
  };
  assert.equal(await submitDocumentDialog(), false);
  const d = getDocumentsUi().dialog!;
  assert.equal(d.pending, false);
  assert.equal(d.error, "No se pudo renombrar el documento.");
  // Escribir limpia el error.
  setRenameDraft("Otro 2");
  assert.equal(getDocumentsUi().dialog?.error, null);
});

test("borrar: cancelar no envía nada", async () => {
  openDeleteDocument("app");
  assert.equal(closeDocumentDialog(), true);
  assert.equal(getDocumentsUi().dialog, null);
  assert.deepEqual(calls, []);
});

test("borrar: confirma con el nombre que vio la persona y avisa (también si se creó uno en blanco)", async () => {
  openDeleteDocument("landing");
  reply = async () => ({ id: "landing", active: "sin-titulo", created: true });
  assert.equal(await submitDocumentDialog(), true);
  assert.deepEqual(calls, [{ action: "delete", input: { id: "landing", name: "Landing" } }]);
  const toast = useToasts.getState().toasts.at(-1)!;
  assert.match(toast.message, /«Landing»/);
  assert.match(toast.hint ?? "", /en blanco/);
});

test("sin conexión o documento desaparecido: el botón se bloquea con el motivo y no envía", async () => {
  openDeleteDocument("app");
  useEditor.setState({ connected: false });
  assert.equal(dialogBlocker(getDocumentsUi().dialog, useEditor.getState()), "Sin conexión con el servidor Jav");
  assert.equal(await submitDocumentDialog(), false);
  useEditor.setState({ connected: true, documents: DOCS.filter((d) => d.id !== "app") });
  assert.equal(dialogBlocker(getDocumentsUi().dialog, useEditor.getState()), DOCUMENT_MISSING);
  assert.equal(await submitDocumentDialog(), false);
  assert.deepEqual(calls, []);
  assert.equal(openRenameDocument("nada"), false);
});

test("borrar: si el documento cambia de nombre con el diálogo abierto, se bloquea (revalidar)", async () => {
  openDeleteDocument("app");
  useEditor.setState({ documents: [DOCS[0]!, { id: "app", name: "App renombrada", updatedAt: "" }] });
  assert.equal(dialogBlocker(getDocumentsUi().dialog, useEditor.getState()), DOCUMENT_RENAMED);
  assert.equal(await submitDocumentDialog(), false);
  assert.deepEqual(calls, []);
});

test("deleteDescription: activo, último y aviso de que no se puede deshacer", () => {
  assert.match(deleteDescription({ isActive: false, isLast: false }), /no se puede deshacer/i);
  assert.match(deleteDescription({ isActive: true, isLast: false }), /se abrirá otro/i);
  assert.match(deleteDescription({ isActive: true, isLast: true }), /en blanco/i);
});

test("duplicar: uno a la vez, con aviso de éxito o de error", async () => {
  const wait = gate();
  reply = async () => {
    await wait;
    return { id: "landing-copia", active: "landing-copia", name: "Landing (copia)" };
  };
  const first = duplicateDocument("landing");
  assert.equal(getDocumentsUi().duplicating, "landing");
  assert.equal(await duplicateDocument("landing"), false);
  release!();
  assert.equal(await first, true);
  assert.equal(getDocumentsUi().duplicating, null);
  assert.match(useToasts.getState().toasts.at(-1)!.message, /Landing \(copia\)/);
  reply = async () => {
    throw new Error("No se pudo duplicar el documento.");
  };
  assert.equal(await duplicateDocument("landing"), false);
  assert.match(useToasts.getState().toasts.at(-1)!.message, /No se pudo duplicar/);
  useEditor.setState({ connected: false });
  assert.equal(await duplicateDocument("landing"), false);
  assert.equal(calls.length, 2);
});
