import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createMcpToolSession, TOOL_LIMITS } from '../../src/server/agents/api/mcpTools.ts';
import { createRpc } from '../../src/server/api/rpc.ts';
import { DocStore } from '../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../src/server/storage/attachments.ts';
import { createHttpHandler } from '../../src/server/http/router.ts';
import { createAccessPolicy } from '../../src/server/http/access.ts';
import { tsxChildEnv } from '../helpers/childEnv.ts';

test('agente API descubre guía y lee datos paginados por MCP real sin recorte', { timeout: 20000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-data-mcp-'));
  const store = new DocStore(dir); await store.init();
  const docId = await store.create('Datos MCP', 'blank'); await store.activate(docId);
  let closeClient = async () => {}, closeServer = async () => {};
  t.after(async () => { await closeClient(); await closeServer(); await store.flush(); await rm(dir, { recursive: true, force: true }); });
  const attachments = new AttachmentStore(dir);
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, attachments);
  const table = { columns: [1], rows: Array.from({ length: 70 }, () => ['á"\\'.repeat(600)]), header: true };
  await rpc.batch!({ ops: [{ op: 'insert', node: { id: 'table', type: 'table', table } }] });
  let handler: ReturnType<typeof createHttpHandler>;
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  closeServer = async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); };
  const port = (server.address() as AddressInfo).port;
  handler = createHttpHandler({ access: createAccessPolicy(port, null), rpc, store, attachments, fonts: { css: async () => ({ reason: 'offline' }), file: async () => null }, dist: join(dir, 'dist') });
  const allowed = ['jav_get_nodes', 'jav_get_guidelines', 'jav_batch_design'];
  const session = await createMcpToolSession({
    mcp: { command: process.execPath, args: [fileURLToPath(import.meta.resolve('tsx/cli')), fileURLToPath(new URL('../../src/server/mcp.ts', import.meta.url))] },
    env: { ...tsxChildEnv(), JAV_PORT: String(port), JAV_ALLOWED_TOOLS: allowed.join(','), JAV_MCP_AUTOSTART: '0', JAV_AGENT_NAME: 'Datos' },
    allowed, cwd: fileURLToPath(new URL('../..', import.meta.url)),
  });
  closeClient = () => session.close();
  assert.match(session.tools.find(tool => tool.name === 'jav_batch_design')!.description, /jav_get_guidelines\("data"\)/);
  const signal = new AbortController().signal;
  const guide = await session.call('jav_get_guidelines', { topic: 'data' }, signal);
  assert.equal(guide.ok, true); assert.match(guide.text, /nextOffset/);
  let text = '', expected: string | undefined, offset = 0;
  do {
    const result = await session.call('jav_get_nodes', { docId, ids: ['table'], dataRead: { field: 'table', offset, expected } }, signal);
    assert.equal(result.ok, true, result.text);
    assert.ok(result.text.length < TOOL_LIMITS.textChars); assert.ok(!result.text.includes('[recortado:'));
    const page = JSON.parse(result.text) as { text: string; expected: string; nextOffset: number | null };
    expected ??= page.expected; assert.equal(page.expected, expected);
    text += page.text; offset = page.nextOffset ?? -1;
  } while (offset !== -1);
  assert.deepEqual(JSON.parse(text), table);
});
