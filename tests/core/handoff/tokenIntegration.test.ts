import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { BRAND_GUIDE_PREFIX, planBrandStyle, readBrandStyle } from '../../../src/core/library/brandStyle.ts';
import { EDITORIAL } from '../../../src/core/library/styles/data/editorial.ts';
import { applyVariablesPatch } from '../../../src/core/model/themes.ts';
import { exportTokens, parseTokens, planTokenImport, type TokenFormat } from '../../../src/core/handoff/tokenSync.ts';

const branded = () => {
  const doc=blankDocument('Marca');
  return applyVariablesPatch(doc,planBrandStyle(doc,EDITORIAL).patch).doc;
};

for(const format of ['css','style-dictionary','w3c'] as const) {
  test(`${format}: intercambio público conserva guía y permite editar style.*`,()=>{
    const source=branded(),before=structuredClone(source);
    const publicVariables=Object.fromEntries(Object.entries(source.variables).filter(([name])=>!name.startsWith(BRAND_GUIDE_PREFIX)));
    const exported=exportTokens(source,format);
    const bundle=parseTokens(exported,format);
    assert.deepEqual(bundle.variables,publicVariables);
    assert.ok(!JSON.stringify(bundle).includes('jav-style-uri-v1'));
    bundle.variables['style.surface'].value='#123456';
    const plan=planTokenImport(source,bundle);
    const after=applyVariablesPatch(source,plan.patch).doc;
    assert.equal(after.variables['style.surface'].value,'#123456');
    assert.deepEqual(readBrandStyle(after),EDITORIAL);
    assert.deepEqual(Object.fromEntries(Object.entries(after.variables).filter(([name])=>name.startsWith(BRAND_GUIDE_PREFIX))),Object.fromEntries(Object.entries(before.variables).filter(([name])=>name.startsWith(BRAND_GUIDE_PREFIX))));
    assert.deepEqual(source,before);
  });
}

test('import y plan rechazan metadata de marca incluso detrás de nombres y aliases',()=>{
  const source=branded(),before=structuredClone(source);
  for(const name of ['brand.guide.count','brand.guide.part0','brand.guide.custom']) {
    assert.throws(()=>parseTokens(JSON.stringify({brand:{guide:{[name.split('.').at(-1)!]:{$type:'number',$value:1}}}}),'w3c'),/reservad.*marca|marca.*reservad/i);
    assert.throws(()=>parseTokens(JSON.stringify({[name]:{type:'number',value:1}}),'style-dictionary'),/reservad.*marca|marca.*reservad/i);
    assert.throws(()=>planTokenImport(source,{variables:{[name]:{type:'number',value:1}},themes:[],warnings:[]}),/reservad.*marca|marca.*reservad/i);
  }
  const meta={themes:[],tokens:{count:{name:'brand.guide.count',type:'number'}}};
  assert.throws(()=>parseTokens(`/* jav-tokens-v1:${encodeURIComponent(JSON.stringify(meta))} */\n:root { --count: 1; }`,'css'),/reservad.*marca|marca.*reservad/i);
  assert.throws(()=>parseTokens(JSON.stringify({safe:{$type:'number',$value:1,$extensions:{'org.jav-design':{originalName:'brand.guide.count'}}}}),'w3c'),/reservad.*marca|marca.*reservad/i);
  assert.throws(()=>parseTokens(JSON.stringify({brand:{guide:{count:{$type:'number',$value:1,$extensions:{'org.jav-design':{originalName:'public'}}}}}}),'w3c'),/reservad.*marca|marca.*reservad/i);
  assert.throws(()=>parseTokens(JSON.stringify({'constructor.part':{$type:'number',$value:1,$extensions:{'org.jav-design':{originalName:'public'}}}}),'w3c'),/inválido/i);
  assert.throws(()=>parseTokens(JSON.stringify({read:{$type:'string',$value:'{brand.guide.part0}'}}),'w3c'),/reservad.*marca|marca.*reservad/i);
  assert.throws(()=>planTokenImport(source,{variables:{read:{type:'string',value:'$brand.guide.part0'}},themes:[],warnings:[]}),/reservad.*marca|marca.*reservad/i);
  assert.throws(()=>exportTokens({...source,variables:{...source.variables,read:{type:'string',value:'$brand.guide.part0'}}},'w3c'),/reservad.*marca|marca.*reservad/i);
  assert.deepEqual(source,before);
});

/** Inspección independiente: cada nodo es grupo o token y todos los aliases apuntan a tokens reales. */
function standardTokens(raw: Record<string,unknown>,format:Exclude<TokenFormat,'css'>) {
  const result=new Map<string,Record<string,unknown>>(),valueKey=format==='w3c'?'$value':'value';
  const walk=(group:Record<string,unknown>,path:string[])=>{
    if(Object.hasOwn(group,valueKey)) {
      const fields=new Set([valueKey,format==='w3c'?'$type':'type',format==='w3c'?'$description':'description','$extensions']);
      assert.ok(Object.keys(group).every(key=>fields.has(key)),`token/grupo mezclado: ${path.join('.')}`);
      result.set(path.join('.'),group);return;
    }
    for(const [key,child] of Object.entries(group)) {
      if(key==='$extensions')continue;
      assert.ok(key&&!key.includes('.')&&!key.startsWith('$'));
      assert.ok(child&&typeof child==='object'&&!Array.isArray(child));
      walk(child as Record<string,unknown>,[...path,key]);
    }
  };
  walk(raw,[]);
  for(const token of result.values()) {
    const value=token[valueKey];
    if(typeof value==='string'&&value.startsWith('{'))assert.ok(result.has(value.slice(1,-1)),`alias sin destino: ${value}`);
  }
  return result;
}

for(const format of ['style-dictionary','w3c'] as const) {
  test(`${format}: prefijos solapados son reversibles, estables y usan aliases estándar`,()=>{
    const source=blankDocument('Colisiones');
    source.themes=[{id:'mode',name:'Modo',modes:[{id:'light',name:'Claro'},{id:'dark',name:'Oscuro'}]}];
    source.variables={
      'style.surface':{type:'color',value:'#ffffff',axis:'mode',values:{dark:'$style.surface.alt'},description:'Base'},
      'style.surface.alt':{type:'color',value:'#111111'},
      'style':{type:'string',value:'Estilo'},
      'style.surface.jav-value':{type:'number',value:3},
      'style.surface.jav-value.child':{type:'number',value:4},
      'style.surface.jav-value-2':{type:'number',value:5},
      'alias':{type:'color',value:'$style.surface'},
      'alias.chain':{type:'color',value:'$alias'},
      'normal':{type:'string',value:'Sin cambios'},
    };
    const output=exportTokens(source,format),json=JSON.parse(output),tokens=standardTokens(json,format);
    assert.equal(tokens.size,Object.keys(source.variables).length);
    assert.deepEqual(parseTokens(output,format).variables,source.variables);
    assert.deepEqual(parseTokens(output,format).themes,source.themes);
    const reversed={...source,variables:Object.fromEntries(Object.entries(source.variables).reverse())};
    assert.equal(exportTokens(reversed,format),output);
    const base=[...tokens.values()].find(t=>(t.$extensions as Record<string,Record<string,string>>|undefined)?.['org.jav-design']?.originalName==='style.surface');
    assert.ok(base,'la reubicación declara el nombre Jav original');
    base[format==='w3c'?'$value':'value']=format==='w3c'?{colorSpace:'srgb',components:[1,0,0],alpha:1}:'#ff0000';
    const changed=parseTokens(JSON.stringify(json),format);
    assert.match(String(changed.variables['style.surface'].value),/255|ff0000/);
    assert.equal(changed.variables.alias.value,'$style.surface');
    assert.equal(changed.variables['alias.chain'].value,'$alias');
    assert.equal(changed.variables['style.surface'].values!.dark,'$style.surface.alt');
  });

  test(`${format}: nombre restaurado inválido, repetido y token con hijos se rechazan`,()=>{
    const token=(value:number,originalName?:unknown)=>({[format==='w3c'?'$type':'type']:'number',[format==='w3c'?'$value':'value']:value,...(originalName===undefined?{}:{$extensions:{'org.jav-design':{originalName}}})});
    for(const name of ['__proto__','constructor.part','bad/name',7])assert.throws(()=>parseTokens(JSON.stringify({a:token(1,name)}),format));
    assert.throws(()=>parseTokens(JSON.stringify({a:token(1,'same'),b:token(2,'same')}),format),/repetid/i);
    assert.throws(()=>parseTokens(JSON.stringify({a:{...token(1),child:token(2)}}),format),/grupo|hijos/i);
  });
}
test('Style Dictionary groups named value/type remain groups and aliases round-trip', () => {
  const source = { variables: { 'a.value': { type: 'number' as const, value: 4 }, 'a.value.x': { type: 'number' as const, value: 1 }, 'a.z': { type: 'number' as const, value: 2 }, 'a.type.y': { type: 'number' as const, value: 3 }, ref: { type: 'number' as const, value: '$a.value.x' }, refRoot: { type: 'number' as const, value: '$a.value' } }, themes: [] };
  for (const format of ['style-dictionary', 'w3c'] as const) assert.deepEqual(parseTokens(exportTokens(source, format), format).variables, source.variables);
  assert.equal(parseTokens(JSON.stringify({ type: 'number', value: { x: { value: 1 } }, z: { value: 2 } }), 'style-dictionary').variables['value.x']!.value, 1);
});
