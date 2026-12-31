import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { FlushReply } from "../src/server/quitIpc.ts";

type SaveResult = "saved" | "failed" | "busy" | "slow" | "disconnected";
type SaveProblem = Exclude<SaveResult, "saved">;
type Decision = "stay" | "retry" | "discard";

function requestSave(child: ChildProcess, timeoutMs: number): Promise<SaveResult> {
  if (!child.connected) return Promise.resolve("disconnected");
  return new Promise(resolve => {
    const ref = randomUUID();
    const timer = setTimeout(() => finish("slow"), timeoutMs);
    const lost = () => finish("disconnected");
    function receive(message: unknown) {
      const reply = FlushReply.safeParse(message);
      if (reply.success && reply.data.ref === ref) {
        finish(reply.data.result);
      }
    }
    function finish(result: SaveResult) {
      clearTimeout(timer);
      child.off("message", receive);
      child.off("exit", lost);
      child.off("disconnect", lost);
      resolve(result);
    }
    child.on("message", receive);
    child.once("exit", lost);
    child.once("disconnect", lost);
    try { child.send({ type: "jav:flush-documents", ref }, error => { if (error) lost(); }); }
    catch { lost(); }
  });
}

/** Tras empezar el apagado el servidor ya no admite ediciones. Solo forzar por decisión explícita. */
export function watchShutdown(child: ChildProcess, confirmForce: (signal: AbortSignal) => Promise<boolean>,
  force: () => void, done: () => void, timeoutMs = 15_000) {
  const controller = new AbortController();
  const finish = () => {
    clearTimeout(timer);
    controller.abort();
    child.off("exit", finish);
    done();
  };
  const check = async () => {
    const confirmed = await confirmForce(controller.signal).catch(() => false);
    if (controller.signal.aborted) return;
    if (!confirmed) {
      timer = setTimeout(check, timeoutMs);
      return;
    }
    force();
    finish();
  };
  let timer = setTimeout(check, timeoutMs);
  child.once("exit", finish);
}

/** Electron exige cancelar before-quit de forma síncrona, incluso si ya hay una decisión en curso. */
export function createQuitGuard(options: {
  decide: (problem: SaveProblem) => Promise<Decision>;
  keepOpen: () => void;
  shutdown: (child: ChildProcess | null) => void;
}, timeoutMs = 5000) {
  let checking = false;
  return async (event: { preventDefault(): void }, child: ChildProcess | null, ready: boolean) => {
    if (checking || child?.pid) event.preventDefault();
    if (checking) return;
    if (child?.pid && ready) {
      checking = true;
      try {
        for (;;) {
          const result = await requestSave(child, timeoutMs);
          if (result === "saved") break;
          const decision = await options.decide(result);
          if (decision === "discard") break;
          if (decision === "retry") continue;
          options.keepOpen();
          return;
        }
      } catch {
        // Un diálogo que desaparece tampoco autoriza perder cambios.
        options.keepOpen();
        return;
      } finally {
        checking = false;
      }
    }
    options.shutdown(child);
  };
}
