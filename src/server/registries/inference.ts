import type { ComponentPropDef, VariantSetAxis } from '../../core/model/types.ts';

interface Token { value: string; kind: 'word' | 'string' | 'punct'; children?: Token[] }
export interface RegistryInference { exports: string[]; axes: VariantSetAxis[]; samples: Record<string,string>[]; props: ComponentPropDef[]; children: boolean; warnings: string[] }
/** Árbol sintáctico restringido: literales y delimitadores; nunca ejecuta expresiones ni acepta spreads. */
function syntax(source: string): Token[] {
  let at=0, count=0;
  const read=(end?:string,depth=0):Token[]=>{
    if(depth>96)throw Error('Registry: sintaxis demasiado profunda');
    const result:Token[]=[];
    while(at<source.length){
      const c=source[at];
      if(/\s/.test(c)){at++;continue;}
      if(c===end){at++;return result;}
      if(c==='/'&&source[at+1]==='/'){while(at<source.length&&source[at]!=='\n')at++;continue;}
      if(c==='/'&&source[at+1]==='*'){const close=source.indexOf('*/',at+2);if(close<0)throw Error('Registry: comentario incompleto');at=close+2;continue;}
      if(++count>60000)throw Error('Registry: demasiados tokens');
      if(c==='"'||c==="'"){
        at++;let value='';let closed=false;
        while(at<source.length){const next=source[at++];if(next===c){closed=true;break;}if(next==='\\'){const escaped=source[at++];value+=escaped==='n'?'\n':escaped==='t'?'\t':escaped??'';}else value+=next;}
        if(!closed)throw Error('Registry: literal incompleto');result.push({kind:'string',value});continue;
      }
      if(c==='`'){at++;while(at<source.length){if(source[at++]==='`')break;if(source[at-1]==='\\')at++;}result.push({kind:'punct',value:'template-dynamic'});continue;}
      if(/[A-Za-z_$0-9]/.test(c)){const start=at++;while(at<source.length&&/[A-Za-z_$0-9-]/.test(source[at]))at++;result.push({kind:'word',value:source.slice(start,at)});continue;}
      at++;if(c==='{'||c==='('||c==='['){result.push({kind:'punct',value:c,children:read(c==='{'?'}':c==='('?')':']',depth+1)});}else result.push({kind:'punct',value:c});
    }
    if(end)throw Error('Registry: delimitadores incompletos');return result;
  };
  return read();
}
function object(token:Token|undefined):Map<string,Token>|null {
  if(token?.value!=='{'||!token.children)return null;
  const out=new Map<string,Token>();const ts=token.children;
  for(let i=0;i<ts.length;){const key=ts[i++];if(key.kind==='punct'||ts[i++]?.value!==':')return null;const value=ts[i++];if(!value||out.has(key.value))return null;out.set(key.value,value);if(i<ts.length&&ts[i++]?.value!==',')return null;}
  return out;
}
export function inferRegistrySamples(source:string):RegistryInference {
  if(source.length>262144)throw Error('Registry: archivo demasiado grande');
  const root=syntax(source);const warnings:string[]=[];const exports=new Set<string>();
  for(let i=0;i<root.length;i++)if(root[i].value==='export'){
    const next=root[i+1];if(next?.value==='default'){exports.add('default');continue;}
    if(['function','class','const','let'].includes(next?.value??'')&&/^[A-Z]/.test(root[i+2]?.value??''))exports.add(root[i+2].value);
    if(next?.value==='{')for(const t of next.children??[])if(t.kind==='word'&&/^[A-Z]/.test(t.value))exports.add(t.value);
  }
  let axes:VariantSetAxis[]=[];let samples:Record<string,string>[]=[{}];const props:ComponentPropDef[]=[];let children=false;
  const visit=(ts:Token[])=>{
    for(let i=0;i<ts.length;i++){
      const t=ts[i];
      if(t.value==='cva'&&ts[i+1]?.value==='('){
        const args=ts[i+1].children??[];const comma=args.findIndex(v=>v.value===',');const config=object(args[comma+1]);const variants=object(config?.get('variants'));
        if(!variants){warnings.push('Variantes CVA dinámicas: no se infieren ejes.');}
        else{
          const found:VariantSetAxis[]=[];let valid=true;
          for(const [id,value]of variants){const values=object(value);if(!/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(id)||!values||[...values.values()].some(v=>v.kind!=='string')){valid=false;break;}found.push({id,name:id,values:[...values.keys()]});}
          if(!valid||found.length>4||found.reduce((n,a)=>n*a.values.length,1)>64){warnings.push('Variantes fuera de la matriz literal acotada; se conserva la muestra base.');}
          else if(axes.length){warnings.push('Varios CVA en un archivo: no se atribuyen ejes a un export ambiguo.');axes=[];samples=[{}];}
          else{axes=found;samples=axes.reduce<Record<string,string>[]>((all,axis)=>all.flatMap(p=>axis.values.map(value=>({...p,[axis.id]:value}))),[{}]);}
        }
      }
      if(t.value==='function'&&ts[i+2]?.value==='('){
        const params=ts[i+2].children??[];const bindings=params[0]?.value==='{'?params[0].children??[]:[];
        for(let j=0;j<bindings.length;j++){
          const binding=bindings[j];if(binding.value==='children')children=true;
          if(bindings[j+1]?.value!=='='||binding.kind!=='word'||!/^[_a-zA-Z][_a-zA-Z0-9]*$/.test(binding.value)||binding.value==='children')continue;
          const value=bindings[j+2];if(value?.kind==='string')props.push({id:binding.value,name:binding.value,type:'text',default:value.value});
          else if(value?.value==='true'||value?.value==='false')props.push({id:binding.value,name:binding.value,type:'boolean',default:value.value==='true'});
        }
      }
      if(t.children)visit(t.children);
    }
  };visit(root);
  const flattened:Token[]=[];const flatten=(ts:Token[])=>{for(const t of ts){flattened.push(t);if(t.children)flatten(t.children);}};flatten(root);
  if(flattened.some((t,i)=>t.value==='.'&&flattened[i+1]?.value==='.'&&flattened[i+2]?.value==='.'&&flattened[i+3]?.value==='props'))children=true;
  if(exports.size>1&&(axes.length||props.length||children)){warnings.push('Varios exports: propiedades y ejes requieren atribución individual.');axes=[];samples=[{}];props.length=0;}
  if(/(?:hover:|focus:|active:|disabled:|focus-visible:)/.test(source))warnings.push('Los estados CSS interactivos se conservan solo en su muestra estática.');
  if(/\b(?:useState|useEffect|useLayoutEffect|useReducer|onClick|onChange|motion|animate)\b/.test(source))warnings.push('Interacción, hooks o animación no se trasladan como comportamiento al canvas.');
  return {exports:[...exports].slice(0,16),axes,samples,props:props.filter(p=>!axes.some(a=>a.id===p.id)),children,warnings};
}
