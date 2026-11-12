import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { exportPrototypeHtml, PROTOTYPE_RUNTIME } from "../../../src/core/export/prototypeHtml.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";

test("HTML prototype: explicit runtime, escaped hostile text, all frames and no notes/private state", () => {
  const doc = starterDocument(); doc.name = '</script><script>alert(1)</script>';
  doc.pages[0]!.children = [{ id: "a", type: "frame", width: 800, height: 600, speakerNotes: "PRIVATE NOTES", prototype: [{ trigger: "click", action: "navigate", targetId: "b" }], children: [
    { id: "text", type: "text", text: '</template><script>alert("x")</script>', href: "https://example.com" },
  ] }, { id: "b", type: "frame" }, { id: "note", type: "frame", note: true, speakerNotes: "PRIVATE NOTE" }];
  const before = JSON.stringify(doc), { html, warnings } = exportPrototypeHtml(doc, "a");
  assert.ok(html.includes('data-frame="b"')); assert.ok(html.includes('prototype-data'));
  assert.ok(!html.includes("PRIVATE")); assert.ok(!html.includes('data-frame="note"')); assert.ok(!html.includes('href="https://example.com"'));
  assert.ok(html.includes('&lt;/template&gt;&lt;script&gt;')); assert.ok(!html.includes('</template><script>alert'));
  assert.ok(!exportHtml(doc, { id: "a" }).includes("prototype-data"));
  assert.equal(JSON.stringify(doc), before); assert.ok(warnings.length);
  assert.doesNotThrow(() => new vm.Script(PROTOTYPE_RUNTIME));
  assert.throws(() => exportPrototypeHtml(doc, "text"));
});

test('component states retain base export paint, links and an explicit HTML limitation',async()=>{
  const {stateFixture}=await import('../../fixtures/interactiveStates.ts');
  const doc=stateFixture();
  doc.pages[0].children.push({id:'screen',type:'frame',width:500,height:300,prototype:[{trigger:'click',action:'overlay',targetId:'overlay'}],children:[{id:'button',type:'instance',ref:'sm-base'}]},{id:'overlay',type:'frame',width:100,height:100});
  const before=JSON.stringify(doc),result=exportPrototypeHtml(doc,'screen');
  assert.ok(result.warnings.some(w=>w.includes('hover, pressed y focus')&&w.includes('variante base')));
  assert.ok(result.html.includes('estos estados')||result.html.includes('Los estados hover'));
  assert.ok(result.html.includes('"action":"overlay","targetId":"overlay"'));
  const screen=result.html.split('<template data-frame="screen">')[1].split('</template>')[0];
  assert.ok(screen.includes('#111111'));assert.ok(!screen.includes('#222222'));
  assert.ok(exportHtml(doc,{id:'screen'}).includes('#111111'));
  assert.equal(JSON.stringify(doc),before);
});
