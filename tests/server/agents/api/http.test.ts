import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { ApiHttpError, createApiHttp, type StreamRequest } from "../../../../src/server/agents/api/http.ts";

async function withServer(handler: (req: IncomingMessage, res: ServerResponse) => void, fn: (port: number, seen: { headers?: IncomingMessage["headers"]; closed: boolean }) => Promise<void>) {
  const seen: { headers?: IncomingMessage["headers"]; closed: boolean } = { closed: false };
  const server = createServer((req, res) => {
    seen.headers = req.headers;
    req.socket.on("close", () => (seen.closed = true));
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((server.address() as AddressInfo).port, seen);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

const http = createApiHttp({ javPorts: () => [4573], selfAddresses: () => [] });
const req = (port: number, extra: Partial<StreamRequest> = {}): StreamRequest => ({
  url: `http://127.0.0.1:${port}/v1/chat/completions`,
  headers: { "content-type": "application/json", authorization: "Bearer sk-test-123456" },
  body: "{}",
  destination: "loopback",
  signal: new AbortController().signal,
  maxBytes: 1024,
  idleMs: 2000,
  ...extra,
});
const reason = (r: ApiHttpError["reason"]) => (e: unknown) => e instanceof ApiHttpError && e.reason === r;

test("http: trozos en orden, sin cookies ni Referer, y descompresión acotada", async () => {
  await withServer(
    (_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream", "content-encoding": "gzip" });
      res.end(gzipSync("data: a\n\ndata: b\n\n"));
    },
    async (port, seen) => {
      let text = "";
      await http.stream(req(port), (t) => (text += t));
      assert.equal(text, "data: a\n\ndata: b\n\n");
      assert.equal(seen.headers!.cookie, undefined);
      assert.equal(seen.headers!.referer, undefined);
      assert.equal(seen.headers!["user-agent"], "JavDesign/1");
      await assert.rejects(http.stream(req(port, { maxBytes: 4 }), () => {}), reason("tooBig"));
    },
  );
});

test("http: redirecciones no se siguen; error HTTP con su cuerpo; límite de espera", async () => {
  await withServer(
    (r, res) => {
      if (r.url?.includes("redir")) return void res.writeHead(302, { location: "http://169.254.169.254/" }).end();
      if (r.url?.includes("slow")) return void res.writeHead(200).write("data: x\n\n");
      res.writeHead(401, { "content-type": "application/json" }).end('{"error":{"message":"bad key"}}');
    },
    async (port) => {
      await assert.rejects(http.stream(req(port, { url: `http://127.0.0.1:${port}/redir` }), () => {}), reason("redirect"));
      await assert.rejects(http.stream(req(port), () => {}), (e: unknown) => e instanceof ApiHttpError && e.status === 401 && e.body.includes("bad key"));
      await assert.rejects(http.stream(req(port, { url: `http://127.0.0.1:${port}/slow`, idleMs: 150 }), () => {}), reason("timeout"));
    },
  );
});

test("http: cancelar corta la conexión a mitad del stream", async () => {
  await withServer(
    (_r, res) => {
      res.writeHead(200);
      res.write("data: 1\n\n");
    },
    async (port, seen) => {
      const ctl = new AbortController();
      const p = http.stream(req(port, { signal: ctl.signal }), () => ctl.abort());
      await assert.rejects(p, reason("canceled"));
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(seen.closed, true);
    },
  );
});

test("http: política de destino (http remoto, puertos de Jav, red local por DNS, mezcla de clases)", async () => {
  await assert.rejects(http.stream(req(0, { url: "http://example.com/v1", destination: "remote" }), () => {}), reason("policy"));
  await assert.rejects(http.stream(req(0, { url: "http://127.0.0.1:4573/api/rpc" }), () => {}), reason("policy"));
  await assert.rejects(http.stream(req(0, { url: "http://127.0.0.1:5173/" }), () => {}), reason("policy"));
  await assert.rejects(http.stream(req(0, { url: "https://user:pw@example.com/v1", destination: "remote" }), () => {}), reason("policy"));
  const evil = createApiHttp({ javPorts: () => [], selfAddresses: () => ["192.168.1.20"], resolve: async (h) => (h === "mix.example" ? [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }] : h === "self.example" ? [{ address: "192.168.1.20", family: 4 }] : [{ address: "10.0.0.5", family: 4 }]) });
  for (const host of ["lan.example", "mix.example", "self.example"]) {
    await assert.rejects(evil.stream(req(0, { url: `https://${host}/v1`, destination: "remote" }), () => {}), reason("policy"), host);
  }
  // Un perfil «local» no puede salir a Internet aunque el nombre resuelva.
  const pub = createApiHttp({ javPorts: () => [], selfAddresses: () => [], resolve: async () => [{ address: "8.8.8.8", family: 4 }] });
  await assert.rejects(pub.stream(req(0, { url: "http://modelos.example:8080/v1", destination: "loopback" }), () => {}), reason("policy"));
  // Cabeceras reservadas o con saltos de línea.
  await assert.rejects(http.stream(req(1, { headers: { cookie: "a=b" } }), () => {}), reason("policy"));
  await assert.rejects(http.stream(req(1, { headers: { "x-api-key": "a\r\nb" } }), () => {}), reason("policy"));
});
