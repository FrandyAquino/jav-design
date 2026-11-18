import { create } from 'zustand';
import type { DrawingMode, DrawingPoint } from '../../core/model/freehand.ts';
import type { NodeInput } from '../../core/model/schema.ts';
export interface DrawingDraft {
  id: string;
  docId: string;
  page: string;
  mode: DrawingMode;
  points: DrawingPoint[];
  node: NodeInput;
  status: 'ready' | 'saving' | 'error';
  error?: string;
}
export const useDrawing = create<{
  mode: DrawingMode | null;
  draft: DrawingDraft | null;
  setMode: (mode: DrawingMode | null) => void;
  setDraft: (draft: DrawingDraft | null) => void;
}>(set => ({ mode: null, draft: null, setMode: mode => set({ mode }), setDraft: draft => set({ draft }) }));
