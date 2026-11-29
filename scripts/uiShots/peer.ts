/** Segundo editor real en el mismo Chrome aislado de ui-shots. */
export async function editorPeer(debugPort: number, url: string) {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!response.ok) throw new Error(`No se pudo abrir el segundo editor: ${response.status}`);
  const target = await response.json() as { id: string; webSocketDebuggerUrl: string };
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => { socket.onopen = () => resolve(); socket.onerror = reject; });
  let nextId = 0;
  const pending = new Map<number, (value: unknown) => void>();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as { id?: number; result?: { result?: { value?: unknown } }; error?: unknown };
    if (message.id) { pending.get(message.id)?.(message.error ? undefined : message.result?.result?.value); pending.delete(message.id); }
  };
  return {
    eval: <T = unknown>(expression: string) => new Promise<T>((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error("El segundo editor no respondió")); }, 5000);
      pending.set(id, (value) => { clearTimeout(timeout); resolve(value as T); });
      socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
    }),
    close: async () => { socket.close(); await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`); },
  };
}
