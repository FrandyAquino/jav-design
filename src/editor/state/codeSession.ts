import { create } from "zustand";
import type { CodeResult } from "../../core/model/codeRuntime.ts";

export const useCodeSession = create<{
  session: CodeResult | null;
  pending: { docId: string; id: string } | null;
  busy: boolean;
  error: { docId: string; id: string; message: string } | null;
}>(() => ({ session: null, pending: null, busy: false, error: null }));
