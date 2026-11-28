import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHARE_META_CSP, validateShareHtml } from '../../src/core/export/shareHtml.ts';
const wrap=(body:string)=>`<!doctype html>\n<html><head><meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}"></head><body>${body}</body></html>`;
test('table opt-in does not broaden the default share policy',()=>{
  const html=wrap('<table><colgroup><col style="width:100%"></colgroup><tbody><tr><th scope="col">Title</th></tr><tr><td>Value</td></tr></tbody></table>');
  assert.ok(validateShareHtml(html).problems.length>0);
  assert.deepEqual(validateShareHtml(html,{tables:true}),{remote:0,problems:[]});
});
test('table opt-in keeps scripts, handlers, invalid scope and remote CSS rejected',()=>{
  for(const html of [wrap('<table onclick="x()"><tbody></tbody></table>'),wrap('<table><tr><th scope="row">Title</th></tr></table>'),wrap('<script>alert(1)</script>')]) assert.ok(validateShareHtml(html,{tables:true}).problems.length>0);
  assert.equal(validateShareHtml(wrap('<table style="background-image:url(&quot;https://evil.example/a.png&quot;)"></table>'),{tables:true}).remote,1);
});
