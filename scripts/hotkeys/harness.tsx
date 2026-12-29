/**
 * Página mínima para `scripts/check-hotkeys-adapter.ts`: monta el adaptador real (`state/appHotkeys.ts`) en
 * StrictMode con TanStack Hotkeys 1.1.0 y cuenta las llamadas. No toca la app ni documentos.
 */
import { HotkeysProvider, getHotkeyManager } from "@tanstack/react-hotkeys";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CommandId } from "../../src/core/keyboard/commands.ts";
import type { KeyPlatform } from "../../src/core/keyboard/types.ts";
import { controlOwnsKey } from "../../src/editor/lib/editorKeyGates.ts";
import { useCommandHotkeys } from "../../src/editor/state/appHotkeys.ts";

declare global {
  interface Window {
    counts: Record<string, number>;
    setMounted: (on: boolean) => void;
    registrations: () => number;
    javHotkeysPlatform?: KeyPlatform;
  }
}

const platform: KeyPlatform = window.javHotkeysPlatform ?? "mac";
window.counts = {};
const IDS: CommandId[] = ["editor.shortcuts", "editor.nudge", "tool.select", "editor.undo", "ide.save", "editor.enter", "editor.delete"];
const handlers = Object.fromEntries(IDS.map((id) => [id, () => void (window.counts[id] = (window.counts[id] ?? 0) + 1)]));

function Registered() {
  // Como `app/EditorHotkeys.tsx`: las teclas de un control enfocado son suyas (guarda del dueño).
  useCommandHotkeys(handlers, platform, { guard: controlOwnsKey });
  return null;
}

function Harness() {
  const [mounted, setMounted] = useState(true);
  window.setMounted = setMounted;
  return (
    <HotkeysProvider scope="ide">
      <HotkeysProvider scope="editor">
        {mounted && <Registered />}
        <input id="field" aria-label="Campo" />
        <textarea id="area" aria-label="Área" />
        <button id="btn" type="button">Botón</button>
        <div id="plain" tabIndex={0}>Lienzo</div>
      </HotkeysProvider>
    </HotkeysProvider>
  );
}

window.registrations = () => getHotkeyManager().registrations.state.size;
createRoot(document.getElementById("root")!).render(<StrictMode><Harness /></StrictMode>);
