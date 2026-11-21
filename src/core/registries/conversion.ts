import { webTreeToNode, isWebImageSrc, type WebImageRef } from '../web/webImport.ts';
import { cssColorToHex, type WebTree } from '../web/webTree.ts';
import type { JavNode, Variable, ComponentPropDef } from '../model/types.ts';
import type { NodeInput } from '../model/schema.ts';

export interface NativeRegistryTokenUse {token:string;property:'fill'|'color';text:string;x:number;y:number;w:number;h:number;value:string}
export interface NativeRegistryOptions {id:string;name:string;prefix:string;tokenUses?:NativeRegistryTokenUse[];tokenValues?:Record<string,string>;darkTokenValues?:Record<string,string>;props?:ComponentPropDef[]; slots?:{x:number;y:number;w:number;h:number;text:string}[]}
export function convertRegistryTree(tree:WebTree,options:NativeRegistryOptions){
 const images=new Map<number,WebImageRef>();tree.images.forEach((src,i)=>{if(isWebImageSrc(src))images.set(i,{src,width:1,height:1});});
 const converted=webTreeToNode(tree,{name:options.name,images,element:true});
 const assign=(n:NodeInput,path:string):JavNode=>{const {children,...rest}=n;return{...rest,id:path,...(children?{children:children.map((c,i)=>assign(c,`${path}-${i}`))}: {})} as JavNode;};
 const node=assign(converted.node,options.id);node.reusable=true;node.fill=undefined;node.clip=false;
 const variables:Record<string,Variable>={};const warnings=[...converted.warnings];
 const usedTokens=new Set((options.tokenUses??[]).map(u=>u.token));
 for(const [name,value] of Object.entries(options.tokenValues??{})){
  if(!usedTokens.has(name))continue;
  const light=cssColorToHex(value),dark=cssColorToHex(options.darkTokenValues?.[name]??value);if(!light||!dark)continue;
  variables[`${options.prefix}.${name}`]={type:'color',value:light,axis:'registry-mode',values:{dark},description:`Token CSS --${name}`};
 }
 const uses=options.tokenUses??[];const textCounts=new Map<string,number>();const countText=(n:JavNode)=>{if(n.type==='text')textCounts.set(n.text??'',(textCounts.get(n.text??'')??0)+1);n.children?.forEach(countText);};countText(node);
 const visit=(n:JavNode,x:number,y:number)=>{
  const nx=x+(typeof n.x==='number'?n.x:0),ny=y+(typeof n.y==='number'?n.y:0);
  for(const use of uses){
   if(!Object.hasOwn(variables,`${options.prefix}.${use.token}`))continue;
   const sameText=n.type==='text'&&use.property==='color'&&n.text===use.text&&!!use.text&&textCounts.get(use.text)===1;
   const sameBox=use.property==='fill'&&n.type!=='text'&&Math.abs(nx-use.x)<1&&Math.abs(ny-use.y)<1&&typeof n.width==='number'&&Math.abs(n.width-use.w)<1&&typeof n.height==='number'&&Math.abs(n.height-use.h)<1;
   if((sameText||sameBox)&&cssColorToHex(String(n.fill??n.color??''))===cssColorToHex(use.value)){
    if(sameText)n.color=`$${options.prefix}.${use.token}`;else n.fill=`$${options.prefix}.${use.token}`;
   }
  }
  n.children?.forEach(c=>visit(c,nx,ny));
 };visit(node,0,0);
 const bound:ComponentPropDef[]=[];
 for(const prop of options.props??[]){
  if(prop.type!=='text'){warnings.push(`La propiedad ${prop.name} no tiene un vínculo visual inferido y conserva su estado de muestra.`);continue;}
  let matches=0;
  const bind=(n:JavNode)=>{if(n.type==='text'&&n.text===prop.default){n.bind={...n.bind,text:prop.id};matches++;}n.children?.forEach(bind);};bind(node);
  if(matches===1)bound.push(prop);else{
   const clear=(n:JavNode)=>{if(n.bind?.text===prop.id)delete n.bind;n.children?.forEach(clear);};clear(node);
   warnings.push(`La propiedad ${prop.name} no se pudo vincular de forma inequívoca.`);
  }
 }
 if(bound.length)node.componentProps=bound;
 const slotContents:JavNode[]=[];
 if(options.slots?.length===1){
  const slot=options.slots[0];let matches=0;const childrenBefore=JSON.parse(JSON.stringify(node.children??[])) as JavNode[];
  const replace=(parent:JavNode)=>{
   parent.children=parent.children?.map(child=>{
    if(child.type==='text'&&child.text===slot.text){
     matches++;const id=child.id+'-slot';slotContents.push({...child,id:child.id+'-content',x:0,y:0,slotOf:id});
     return {id,type:'frame',name:'Contenido',x:child.x,y:child.y,width:slot.w,height:slot.h,slot:{},children:[]} satisfies JavNode;
    }
    replace(child);return child;
   });
  };replace(node);
  if(matches!==1){node.children=childrenBefore;slotContents.length=0;warnings.push('El contenido children no produjo un único slot verificable.');}
 }

 const omitted=[...warnings];
 if(Object.values(tree.counts.cut).some(Boolean)||tree.counts.invalid)omitted.push('La extracción contiene recortes o elementos inválidos.');
 return {node,slotContents,variables,warnings:omitted,coverage:{nativeNodes:converted.stats.nodes,nativeTexts:converted.stats.texts,nativeVectors:converted.stats.svgs,missingAssets:tree.images.length-images.size,omittedFeatures:omitted}};
}
