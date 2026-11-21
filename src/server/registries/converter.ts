import { createHash } from 'node:crypto';
import type { RegistryGraph, RegistryConversion, RegistryConvertedKit, ResolvedRegistryItem } from '../../core/registries/types.ts';
import type { JavDocument, JavNode, ThemeAxis, Variable } from '../../core/model/types.ts';
import { validateDocument } from '../../core/model/schema.ts';
import { validateSynced } from '../../core/library/sync.ts';
import { convertRegistryTree } from '../../core/registries/conversion.ts';
import { compileRegistry, REGISTRY_SAMPLE_TOKENS } from './compiler.ts';
import { inferRegistrySamples } from './inference.ts';
import { prepareRegistryRuntimeResources } from './runtimeResources.ts';
import { renderRegistry, type RegistryRenderOptions } from './runtime.ts';
export const REGISTRY_CONVERTER_VERSION='jav-registry-1';
export interface RegistryConversionOptions {signal:AbortSignal;name?:string;chromePath?:string;tmpRoot?:string;loadAsset?:(url:string,signal:AbortSignal)=>Promise<string>}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const visualTypes=new Set(['registry:ui','registry:component','registry:block','registry:page']);
function closure(graph:RegistryGraph,item:ResolvedRegistryItem):RegistryGraph{
 const wanted=new Set<string>();const visit=(url:string)=>{if(wanted.has(url))return;wanted.add(url);graph.items.find(i=>i.url===url)?.dependencyUrls.forEach(visit);};visit(item.url);
 return{...graph,roots:[item.url],items:graph.items.filter(i=>wanted.has(i.url))};
}
/** No escribe documentos; cada error de compatibilidad queda visible junto a los elementos utilizables. */
export async function convertRegistryGraph(graph:RegistryGraph,options:RegistryConversionOptions):Promise<RegistryConvertedKit>{
 options.signal.throwIfAborted();if(graph.items.length>64||graph.roots.length>64)throw Error('Registry: demasiados elementos para convertir');
 const items:RegistryConversion[]=[];const variables:Record<string,Variable>={};const themes:ThemeAxis[]=[];const nodes:JavNode[]=[];
 let previewChars=0,nativeNodes=0;
 const job=AbortSignal.any([options.signal,AbortSignal.timeout(180000)]);
 for(const source of graph.items){
  if(!graph.roots.includes(source.url))continue;
  job.throwIfAborted();
  const out:RegistryConversion={url:source.url,name:source.item.name,hash:source.hash,dependencyHash:source.dependencyHash,compatibility:'unsupported',reasons:[],samples:[],nodes:[],variables:{},themes:[],coverage:{nativeNodes:0,nativeTexts:0,nativeVectors:0,missingAssets:0,omittedFeatures:[]}};
  items.push(out);
  if(!visualTypes.has(source.item.type)){out.reasons.push('Este tipo de elemento no declara un componente visual.');continue;}
  const files=(source.item.files??[]).filter(f=>/\.[jt]sx?$/.test(f.path)&&typeof f.content==='string');
  if(!files.length){out.reasons.push('No hay archivos React con contenido para convertir.');continue;}
  const prefix=`rg${hash(source.url).slice(0,12)}`;
  const tokenNames=[...new Set([...Object.keys(REGISTRY_SAMPLE_TOKENS.light),...graph.items.flatMap(i=>Object.keys(i.item.cssVars?.light??{}))])];
  try{
   for(const file of files){
    const inference=inferRegistrySamples(file.content!);out.reasons.push(...inference.warnings);
    if(!inference.exports.length)continue;
    const compiled=await compileRegistry(closure(graph,source),file.path,job);
    const resources=await prepareRegistryRuntimeResources(compiled.imports,job);
    try{
     for(const exportName of inference.exports){
      const components:JavNode[]=[];let darkValues:Record<string,string>|undefined;
      for(const [index,variant]of inference.samples.entries()){
       if(out.samples.length>=64)throw Error('Registry: máximo 64 muestras por elemento');
       const props:Record<string,unknown>={...Object.fromEntries(inference.props.map(p=>[p.id,p.default])),...variant};
       if(inference.children)props.children=source.item.title??source.item.name;
       const renderOptions:RegistryRenderOptions={signal:job,chromePath:options.chromePath,tmpRoot:options.tmpRoot,exportName,props,tokens:tokenNames,slotChildren:inference.children};
       let light=await renderRegistry(compiled,resources.trusted,renderOptions);
       const assets:Record<string,string>={};
       if(options.loadAsset){
        const urls=[...new Set(light.tree.images.filter(url=>/^https:\/\//.test(url)))];
        if(urls.length>16)throw Error('Registry: demasiados recursos en la muestra');
        let bytes=0;
        for(const url of urls){try{const data=await options.loadAsset(url,job);if(!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(data)||(bytes+=data.length)>8*1024*1024)throw Error('recurso');assets[url]=data;}catch{if(job.aborted)job.throwIfAborted();out.reasons.push('Un recurso externo no pudo incorporarse de forma segura.');}}
        if(Object.keys(assets).length)light=await renderRegistry(compiled,resources.trusted,{...renderOptions,assets});
       }
       if(!darkValues&&tokenNames.length)darkValues=(await renderRegistry(compiled,resources.trusted,{...renderOptions,theme:'dark',assets})).tokenValues;
       const id=`${prefix}-${hash(file.path+':'+exportName+':'+JSON.stringify(variant)).slice(0,12)}`;
       const native=convertRegistryTree(light.tree,{id,name:exportName==='default'?source.item.name:exportName,prefix,tokenUses:light.tokenUses,tokenValues:light.tokenValues,darkTokenValues:darkValues,props:inference.props,slots:light.slots});
       previewChars+=light.preview.length;nativeNodes+=native.coverage.nativeNodes;if(previewChars>8*1024*1024||nativeNodes>5000)throw Error('Registry: el kit excede el presupuesto de vistas previas o capas');
       const component=native.node;component.x=0;component.y=index*520;
       if(inference.axes.length){component.variant=variant;delete component.componentProps;}
       components.push(component);Object.assign(out.variables,native.variables);
       out.reasons.push(...native.warnings, ...light.fontWarnings);if(light.clipped)out.reasons.push('La vista previa original excede el viewport y se muestra recortada.');if(light.blocked)out.reasons.push('La muestra solicitó recursos de red bloqueados.');
       for(const key of ['nativeNodes','nativeTexts','nativeVectors','missingAssets']as const)out.coverage[key]+=native.coverage[key];
       let sampleId=id;
       if(native.slotContents.length){
        sampleId=id+'-sample';out.nodes.push({id:sampleId,type:'instance',name:component.name+' · Muestra',ref:id,x:720,y:index*520,width:component.width,height:component.height,children:native.slotContents});
       }else if(inference.children)out.reasons.push('children no produjo un slot verificable; se conserva la muestra editable.');
       out.samples.push({exportName,props,theme:'light',originalPreview:light.preview,componentId:sampleId});
      }
      if(inference.axes.length){out.nodes.push({id:`${prefix}-${hash(file.path+':'+exportName).slice(0,12)}-set`,type:'frame',name:exportName,width:680,height:components.length*520,variantSet:{axes:inference.axes},children:components});}
      else out.nodes.push(...components);

     }
    }finally{await resources.dispose();}
   }
   if(!out.nodes.length){out.reasons.push('No se encontró un export React renderizable.');continue;}
   if(Object.keys(out.variables).length){const theme:ThemeAxis={id:'registry-mode',name:'Registry · Modo',modes:[{id:'light',name:'Claro'},{id:'dark',name:'Oscuro'}]};out.themes=[theme];}
   if(source.item.tailwind)out.reasons.push('La configuración Tailwind JavaScript no se ejecuta; solo se compila CSS compatible con v4.');
   out.reasons=[...new Set(out.reasons)];out.coverage.omittedFeatures=out.reasons;out.compatibility=out.reasons.length?'partial':'compatible';
   nodes.push(...out.nodes);Object.assign(variables,out.variables);if(out.themes.length&&!themes.length)themes.push(...out.themes);
  }catch(error){
   if(job.aborted)throw error;
   // No devolver nodos parciales de un elemento fallido ni mensajes del proceso remoto.
   out.nodes=[];out.samples=[];out.variables={};out.themes=[];out.coverage={nativeNodes:0,nativeTexts:0,nativeVectors:0,missingAssets:0,omittedFeatures:[]};out.compatibility='unsupported';out.reasons=[...new Set([...out.reasons,error instanceof Error&&error.message.startsWith('Registry:')?error.message:'No se pudo convertir el elemento con el runtime compatible.'])];
  }
 }
 if(themes.length>4)throw Error('Registry: el kit excede los cuatro ejes de tema admitidos');
 let x=0,y=0,rowHeight=0;for(const node of nodes){const width=typeof node.width==='number'?node.width:640;const height=typeof node.height==='number'?node.height:480;if(x&&x+width>2200){x=0;y+=rowHeight+64;rowHeight=0;}node.x=x;node.y=y;x+=width+64;rowHeight=Math.max(rowHeight,height);}
 const now=new Date().toISOString();const stable=hash([...graph.roots].sort().join('\n')).slice(0,16);
 const document:JavDocument={format:'jav',version:2,name:options.name??'Registry importado',variables,pages:[{id:`registry-${stable}`,name:'Componentes',children:nodes}],...(themes.length?{themes}:{}),library:{id:`lib-${stable.slice(0,10)}`,name:options.name??'Registry importado',publishedAt:now},meta:{createdWith:'Jav Design',createdAt:now,updatedAt:now}};
 validateDocument(document);validateSynced(document);
 return{document,items,hash:hash(graph.hash+REGISTRY_CONVERTER_VERSION),converterVersion:REGISTRY_CONVERTER_VERSION};
}
