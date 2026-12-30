import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportCode } from '../../../src/core/export/code.ts';
import { exportDocumentTheme } from '../../../src/core/export/exportReact.ts';
import { responsiveFixture } from '../../../scripts/shots/sprint10ResponsiveFixture.ts';
import { prepareResponsiveExport } from '../../../src/core/export/responsive.ts';
import { ensureIconCatalogs, preloadIconGlyphs } from '../../../src/core/render/iconSets.ts';
import { iconRefsIn } from '../../../src/core/render/iconRefs.ts';
test('responsive exports one tree, real range utilities, complete CSS resets and parent layout',async()=>{
 const doc=responsiveFixture();await ensureIconCatalogs();const icons=await preloadIconGlyphs(iconRefsIn(doc,doc.pages[0]!.children));
 const p=prepareResponsiveExport(doc);assert.match(p.css,/@media \(width < 1024px\)/);assert.match(p.css,/flex-wrap:initial!important/);assert.match(p.css,/flex-basis:initial!important/);
 for(const format of ['html-css','html-tailwind','react-tailwind'] as const){
  const out=exportCode(doc,{ids:['r-web']},format,{fullDocument:true,layerAttrs:'ids'},icons);
  assert.match(out.code+(out.css??''),/@media \(width < 768px\)/);
  assert.equal((out.code.match(/Componente responsive con texto que se ajusta/g)??[]).length,2);
  if(format!=='html-css')assert.match(out.code,/max-\[1024px\]:\[font-size:40px\]!/);
 }
});
test('selection export excludes other web CSS and responsive typography font usage includes inherited profiles',async()=>{
 const doc=responsiveFixture();doc.pages[0]!.children.push({id:'private',type:'frame',responsive:{enabled:true},fill:'#aabbcc',children:[{id:'private-text',type:'text',text:'Unrelated secret'}]});
 const selected=prepareResponsiveExport(doc,['r-title']);assert.ok(!selected.css.includes('#aabbcc'));assert.equal(selected.ids.has('r-title'),true);assert.equal(selected.ids.has('r-web'),false);
 const {fontUsage}=await import('../../../src/core/export/fonts.ts');
 const title=doc.pages[0]!.children[0]!.children![0]!;title.breakpoints={tablet:{fontFamily:'Roboto',fontWeight:500},mobile:{fontStyle:'italic'}};
 const usage=fontUsage(doc,[{node:doc.pages[0]!.children[0]!,modes:{}}]);assert.ok(usage.get('Roboto')?.normal.has(500));assert.ok(usage.get('Roboto')?.italic.has(500));
});
test('responsive Tailwind preserves live color tokens across theme switches',async()=>{
 const {exportReact}=await import('../../../src/core/export/exportReact.ts');const doc=responsiveFixture();doc.pages[0]!.children[0]!.children=doc.pages[0]!.children[0]!.children!.filter(n=>n.type!=='icon'&&n.id!=='r-icons');
 const out=exportReact(doc,'r-web');assert.match(out.css,/color:var\(--color-ink\)!important/);assert.match(out.css,/data-theme-modo/);assert.match(out.css,/#7c3aed/);
});

test('el tema compartido reúne los perfiles de los destinos sin incluir otras pantallas', () => {
 const doc = responsiveFixture();
 doc.pages[0]!.children.push(
  { id: 'selected', type: 'frame', width: 100, fill: '#1a2b3c', responsive: { enabled: true } },
  { id: 'unrelated', type: 'frame', width: 100, fill: '#aabbcc', responsive: { enabled: true } },
 );
 const { css } = exportDocumentTheme(doc, ['r-web', 'selected']);
 assert.equal((css.match(/@theme/g) ?? []).length, 1);
 assert.match(css, /@media \(width < 768px\)/);
 assert.match(css, /#1a2b3c/);
 assert.doesNotMatch(css, /#aabbcc/);
});

test('responsive selection starts at its own origin in every profile',()=>{
 const doc=responsiveFixture();doc.pages[0]!.children[0]!.children=[{id:'selected',type:'frame',x:100,y:50,width:100,height:80,breakpoints:{tablet:{x:40,y:30}}}];
 const out=exportCode(doc,{ids:['selected']},'html-css',{fullDocument:true});
 assert.doesNotMatch(out.code,/left:(100|40)px!important/);
 assert.doesNotMatch(out.code,/top:(50|30)px!important/);
 assert.match(out.code,/position:relative!important/);
});

test('direct React and HTML Tailwind exports externalize responsive image CSS',async()=>{
 const {exportReact,exportReactMany,exportHtmlTailwind}=await import('../../../src/core/export/exportReact.ts');
 const doc=responsiveFixture(),data='data:image/png;base64,AAAA';
 doc.pages[0]!.children[0]!.children=[{id:'paint',type:'frame',width:100,height:80,breakpoints:{tablet:{fill:[{type:'image',src:data}]}}}];
 for(const out of [exportReact(doc,'r-web',{assets:false}),exportReactMany(doc,{ids:['r-web']},{assets:false}),exportHtmlTailwind(doc,{ids:['r-web']},{assets:false})]) {
  assert.ok(!JSON.stringify(out).includes(data));assert.match(out.css,/\.\/assets\//);
 }
});
