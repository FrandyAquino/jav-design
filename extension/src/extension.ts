/**
 * Jav Design para VS Code / Cursor: registra el editor personalizado de `.jav`. Todo lo pesado (servidor, MCP y
 * editor compilado) va dentro de la extensión (`dist/server`, `dist/editor`).
 */
import { join } from "node:path";
import * as vscode from "vscode";
import { JavEditorProvider, VIEW_TYPE, type JavDocument } from "./provider.ts";

let provider: JavEditorProvider | null = null;

/** API solo para las pruebas en el host (`JAV_IDE_TEST=1` en el entorno del host de pruebas). */
export interface JavIdeTestApi {
  documents(): JavDocument[];
  rejectedMessages(): number;
  deliver(document: JavDocument, raw: unknown): boolean;
  backup(document: JavDocument, destination: vscode.Uri): Thenable<vscode.CustomDocumentBackup>;
}

export function activate(context: vscode.ExtensionContext): JavIdeTestApi | undefined {
  const output = vscode.window.createOutputChannel("Jav Design");
  context.subscriptions.push(output);
  const root = context.extensionUri.fsPath;
  provider = new JavEditorProvider(
    { serverDir: join(root, "dist", "server"), editorDir: join(root, "dist", "editor"), storageDir: context.globalStorageUri.fsPath },
    output,
  );
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      // Sin retener el webview oculto: el estado vive en el servidor de la sesión y el canvas se vuelve a montar.
      webviewOptions: { retainContextWhenHidden: false },
      supportsMultipleEditorsPerDocument: true,
    }),
  );
  if (process.env.JAV_IDE_TEST !== "1") return undefined;
  const p = provider;
  return {
    documents: () => [...p.documents],
    rejectedMessages: () => p.rejectedMessages,
    deliver: (document, raw) => p.deliverForTest(document, raw),
    backup: (document, destination) => p.backupCustomDocument(document, { destination }),
  };
}

export async function deactivate(): Promise<void> {
  await provider?.disposeAll();
  provider = null;
}
