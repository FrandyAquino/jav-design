import { create } from "zustand";
import type { ProviderCapabilities } from "../../core/agentSettings.ts";
import type { AgentProvider, ChatThread, ProviderInfo } from "../../core/chat.ts";
import type { JavDocument, NodeProps } from "../../core/types.ts";

export type Tool = "select" | "frame" | "rect" | "ellipse" | "text" | "hand";

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface ActivityEntry {
  id: number;
  at: string;
  agent: string;
  summary: string;
  nodeIds: string[];
  docId: string;
}

export interface AgentPresence {
  agent: string;
  /** "Mirando", "Capturando", "Diseñando"… */
  action: string;
  detail?: string;
  nodeIds: string[];
  docId: string;
  /** Momento en que llegó (reloj del editor). */
  at: number;
}

function loadFollow(): boolean {
  try {
    return localStorage.getItem("jav.follow") !== "0";
  } catch {
    return true;
  }
}

export interface DocInfo {
  id: string;
  name: string;
  updatedAt: string;
}

export type InspectorTab = "design" | "variables" | "agent";

interface EditorState {
  connected: boolean;
  docId: string;
  doc: JavDocument | null;
  documents: DocInfo[];
  selection: string[];
  hover: string | null;
  tool: Tool;
  camera: Camera;
  editingText: string | null;
  /** Cambios locales en curso (arrastre, redimensionado) antes de confirmarlos al servidor. */
  patches: Record<string, Partial<NodeProps>>;
  activity: ActivityEntry[];
  flash: Record<string, { agent: string; until: number }>;
  /** Qué hace ahora mismo cada agente y sobre qué nodos (para verlo en vivo en el canvas). */
  presence: Record<string, AgentPresence>;
  /** La cámara sigue al agente mientras trabaja. */
  follow: boolean;
  setFollow: (follow: boolean) => void;
  error: string | null;
  tab: InspectorTab;
  fitRequest: number;
  providers: ProviderInfo[];
  /** Modelos, esfuerzos y presupuesto que admite cada proveedor (llega del servidor). */
  capabilities: Record<AgentProvider, ProviderCapabilities> | null;
  threads: Record<string, ChatThread>;
  /** Conversación abierta en el chat; null = nueva. */
  activeThread: string | null;

  setSelection: (ids: string[]) => void;
  setHover: (id: string | null) => void;
  setTool: (tool: Tool) => void;
  setCamera: (camera: Camera) => void;
  setEditingText: (id: string | null) => void;
  setPatches: (patches: Record<string, Partial<NodeProps>>) => void;
  setTab: (tab: InspectorTab) => void;
  requestFit: () => void;
  setActiveThread: (id: string | null) => void;
}

export const useEditor = create<EditorState>((set) => ({
  connected: false,
  docId: "",
  doc: null,
  documents: [],
  selection: [],
  hover: null,
  tool: "select",
  camera: { x: 80, y: 80, zoom: 0.6 },
  editingText: null,
  patches: {},
  activity: [],
  flash: {},
  presence: {},
  follow: loadFollow(),
  error: null,
  tab: "design",
  fitRequest: 0,
  providers: [],
  capabilities: null,
  threads: {},
  activeThread: null,

  setSelection: (selection) => set({ selection }),
  setHover: (hover) => set({ hover }),
  setTool: (tool) => set({ tool }),
  setCamera: (camera) => set({ camera }),
  setEditingText: (editingText) => set({ editingText }),
  setPatches: (patches) => set({ patches }),
  setTab: (tab) => set({ tab }),
  requestFit: () => set((s) => ({ fitRequest: s.fitRequest + 1 })),
  setFollow: (follow) => {
    try {
      localStorage.setItem("jav.follow", follow ? "1" : "0");
    } catch {
      // Sin almacenamiento: se recuerda solo en esta sesión.
    }
    set({ follow });
  },
  setActiveThread: (activeThread) => set({ activeThread }),
}));
