import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatThread, AgentRole } from '../../../src/core/agents/chat.ts';
import { AgentRunner } from '../../../src/server/agents/runner.ts';
import { EDITOR_CONTEXT, type EditorContextScope } from '../../../src/server/collaboration/context.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { createRpc } from '../../../src/server/api/rpc.ts';
import type { AttachmentStore } from '../../../src/server/storage/attachments.ts';

class CapturedRunner extends AgentRunner {
  prompts: string[] = [];
  protected override launch(thread: ChatThread, _role: AgentRole, _bin: string, _args: string[], stdin: string) { this.prompts.push(stdin); thread.status = 'running'; }
  async finish(id: string) { await this.closed(this.threads.get(id)!, 'designer', 0); await new Promise(r => setImmediate(r)); }
}
test('cada mensaje en cola conserva contexto propio y el RPC usa ese destino por defecto', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-human-agent-'));
  const store = new DocStore(dir); await store.init();
  const runner = new CapturedRunner(dir, { port: 1, mcp: { command: 'node', args: [] }, bins: { codex: '/bin/fake-codex' }, context: async scope => ({ docId: scope?.docId ?? store.active, docName: 'Equipo', page: { id: scope?.pageId ?? 'wrong', name: scope?.pageId ?? 'Incorrecta' }, selection: (scope?.selection ?? []).map(id => ({ id, name: id })) }) });
  try {
    const rpc = createRpc(store, { connected: () => false, request: async () => { throw Error('no editor'); } }, {} as AttachmentStore, { editorContextOf: agent => runner.editorContextOf(agent), onDocumentActivated: agent => runner.clearEditorContext(agent) });
    const { id } = await rpc.createDocument({ name: 'Equipo' }) as { id: string };
    await rpc.batch({ docId: id, ops: [{ op: 'addPage', name: 'Segunda' }] });
    const doc = await store.get(id), first = doc.pages[0].id, second = doc.pages[1].id;
    const scope: EditorContextScope = { docId: id, pageId: second, selection: [] };
    const thread = await runner.send({ provider: 'codex', prompt: 'Primer encargo', [EDITOR_CONTEXT]: scope });
    assert.match(runner.prompts[0], new RegExp(second));
    const agent = `${thread.agentName} · Diseñador`;
    const state = await rpc.getState({ agent }) as { activePage: { id: string }; page: { id: string } };
    assert.equal(state.activePage.id, second); assert.equal(state.page.id, second);
    await rpc.batch({ agent, ops: [{ op: 'insert', node: { id: 'inserted', type: 'rect', width: 10, height: 10 } }] });
    assert.equal((await store.get(id)).pages[1].children[0].id, 'inserted');
    await runner.submit({ threadId: thread.id, provider: 'codex', prompt: 'Segundo encargo', withSelection:false, [EDITOR_CONTEXT]: { docId: id, pageId: first, selection: ["capa-privada"] } });
    scope.pageId = 'mutated';
    assert.equal(runner.editorContextOf(agent)?.pageId, second);
    await runner.finish(thread.id);
    assert.equal(runner.prompts.length, 2);
    assert.match(runner.prompts[1], new RegExp(first));
    assert.equal(runner.editorContextOf(agent)?.pageId, first);
    assert.deepEqual(runner.editorContextOf(agent)?.selection, [], "el contexto MCP conserva la exclusión de la selección");
    await rpc.createDocument({ agent, name: 'Nuevo destino autorizado' });
    assert.equal(runner.editorContextOf(agent), undefined);
  } finally { await runner.save(); await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
