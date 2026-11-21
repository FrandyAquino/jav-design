import { once } from "node:events";
import { WebSocket } from "ws";

export async function until(
  check: () => Promise<boolean>,
  timeout: number,
  what: string,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Tiempo agotado (${timeout} ms): ${what}`);
}

/** CDP is only used for the isolated editor; canvas evidence comes through real MCP. */
export class LiveBrowser {
  private sequence = 0;
  private pending = new Map<
    number,
    {
      resolve: (value: any) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private constructor(private socket: WebSocket) {
    socket.on("message", (raw) => {
      const message = JSON.parse(String(raw));
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
    socket.on("close", () => this.rejectPending());
    socket.on("error", () => this.rejectPending());
  }
  static async connect(port: number): Promise<LiveBrowser> {
    let url: string | undefined;
    await until(
      async () => {
        try {
          const targets = (await (
            await fetch(`http://127.0.0.1:${port}/json`, {
              signal: AbortSignal.timeout(1500),
            })
          ).json()) as { type: string; webSocketDebuggerUrl: string }[];
          url = targets.find(
            (target) => target.type === "page",
          )?.webSocketDebuggerUrl;
          return !!url;
        } catch {
          return false;
        }
      },
      20000,
      "Chrome aislado",
    );
    const socket = new WebSocket(url!);
    const instance = new LiveBrowser(socket);
    await once(socket, "open", { signal: AbortSignal.timeout(10000) });
    await instance.send("Runtime.enable");
    await instance.send("Page.enable");
    return instance;
  }
  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text,
      );
    return result.result.value as T;
  }
  private rejectPending() {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("CDP cerrado"));
    }
    this.pending.clear();
  }
  close() {
    this.rejectPending();
    this.socket.close();
  }
}
