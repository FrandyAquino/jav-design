import type { CodeLayer } from "../../core/model/codeLayer.ts";
import type { CodeInput } from "../../core/model/codeRuntime.ts";
export interface CodeSnapshot { width: number; height: number; src: string }
export interface CodeExecution {
  kind: CodeLayer["kind"];
  snapshot?: CodeSnapshot;
  nodes?: Record<string, unknown>[];
  input(input: CodeInput): Promise<CodeSnapshot>;
  capture(): Promise<CodeSnapshot>;
  stop(): Promise<void>;
}
export interface CodeRuntime {
  start(code: CodeLayer, size: { width: number; height: number }, signal: AbortSignal): Promise<CodeExecution>;
  dispose(): Promise<void>;
}
