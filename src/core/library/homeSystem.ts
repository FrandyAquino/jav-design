export type HomeSystemSource = { json: string } | { docId: string } | { kitId: string };

export type HomeSystemRequest =
  | { action: "prepare"; source: HomeSystemSource }
  | { action: "import"; token: string; name: string; groups: string[]; resolution?: "arc" | "skip" | "file"; dependencyJson?: string }
  | { action: "undo"; token: string }
  | { action: "use"; docId: string; name: string };

export interface HomeSystemGroup {
  id: string;
  name: string;
  count: number;
  examples: string[];
  disabled?: boolean;
}

export type HomeSystemReply =
  | { kind: "preview"; token: string; name: string; groups: HomeSystemGroup[] }
  | { kind: "missing"; token: string; missing: string[]; affected: number; groupId: string; canUseArc: boolean }
  | { kind: "imported"; docId: string; name: string; units: number; groups: number; linked: number; undoToken: string }
  | { kind: "undone" }
  | { kind: "created"; docId: string };
