import type { JavDocument, JavNode } from './types.ts';
import type { BreakpointPatches, ResponsiveKey, ResponsivePatch, ResponsiveProfile } from './responsiveProps.ts';
import { RESPONSIVE_KEYS } from './responsiveProps.ts';
import { locate, walk } from './tree.ts';
import { expandInstance, findResolved } from '../render/resolve.ts';
import { groupPropProblem } from './group.ts';
import { vectorPropProblem, isVectorType } from './vector.ts';
import type { Op } from '../operations/ops.ts';
export { RESPONSIVE_KEYS } from './responsiveProps.ts';
export type { BreakpointPatches, ResponsiveKey, ResponsivePatch, ResponsiveProfile } from './responsiveProps.ts';
export { RESPONSIVE_WIDTHS, profileAt, responsiveProps } from "./responsiveProps.ts";
import { profileAt, responsiveProps } from "./responsiveProps.ts";
export function responsiveRoot(doc:JavDocument,id:string):JavNode|null {
 const direct=id.split('/')[0]!;
 for(const page of doc.pages)for(const root of page.children){if(!root.responsive?.enabled)continue;let hit=false;walk([root],n=>{if(n.id===direct)hit=true;});if(hit)return root;}
 return null;
}
/** Patches outside an enabled web tree remain stored, but inert. Expansion uses the same precedence as static instances. */
export function resolveResponsiveTree(doc:JavDocument,root:JavNode,width:number,active=root.responsive?.enabled===true):JavNode {
 const profile=profileAt(width);
 const visit=(node:JavNode):JavNode=>{
  if(node.type==='instance') {
   const expanded=expandInstance(doc,node,0,active?{profile}:undefined);
   return expanded?visitConcrete(expanded):node;
  }
  return visitConcrete(active?responsiveProps(node,profile):node);
 };
 const visitConcrete=(node:JavNode):JavNode=>({...node,children:node.children?.map(visit)});
 const result=visit(root);
 return active?{...result,width}:result;
}
/** Snapshot includes base + patches so an inherited value cannot change beneath a draft. */
export function responsiveEditable(doc:JavDocument,id:string):JavNode|null {return locate(doc,id)?.node??findResolved(doc,id);}
export function responsiveExpected(node:JavNode):string { return JSON.stringify({base:Object.fromEntries(RESPONSIVE_KEYS.filter(key=>node[key]!==undefined).map(key=>[key,node[key]])),responsive:node.responsive,breakpoints:node.breakpoints,ref:node.ref,propValues:node.propValues,overrides:node.overrides}); }
export function responsiveEdit(doc:JavDocument,id:string,profile:ResponsiveProfile,changes:Partial<Record<ResponsiveKey,unknown>>,resetProfile=false):Extract<Op,{op:"update"}> {
 const node=responsiveEditable(doc,id);if(!node)throw new Error('La capa ya no existe');
 for(const key of Object.keys(changes))if(!(RESPONSIVE_KEYS as readonly string[]).includes(key))throw new Error(`Propiedad responsive no admitida: ${key}`);
 if(profile==='desktop')return {op:'update',id,expectedResponsive:responsiveExpected(node),props:changes};
 const [instanceId,...path]=id.split('/');
 const inherited=path.length?locate(doc,instanceId!)?.node.overrides?.[path.join('/')]?.breakpoints:node.breakpoints;
 const breakpoints:BreakpointPatches={...inherited};
 const patch:Record<string,unknown>=resetProfile?{}:{...breakpoints[profile]};
 for(const [key,value]of Object.entries(changes)){if(value===null)delete patch[key];else patch[key]=value;}
 if(Object.keys(patch).length)breakpoints[profile]=patch;else delete breakpoints[profile];
 return {op:'update',id,expectedResponsive:responsiveExpected(node),props:{breakpoints:Object.keys(breakpoints).length?breakpoints:null}};
}
function responsivePatchProblem(type:string,patch:object):string|null {
 const error=(type==='group'?groupPropProblem(patch):null)??vectorPropProblem(type,patch);if(error)return error;
 if(isVectorType(type))for(const key of ['width','height','fill','stroke','radius','shadow','backdropBlur'])if(Object.hasOwn(patch,key))return `${key}: un vector conserva su geometría y pintura base; edita su frame contenedor responsive`;
 return null;
}
export function responsiveProblem(doc:JavDocument):string|null {
 const roots=new Set(doc.pages.flatMap(p=>p.children.filter(n=>n.type==='frame'&&!n.note).map(n=>n.id)));
 let problem:string|null=null;for(const p of doc.pages)walk(p.children,n=>{
 for(const patch of Object.values(n.breakpoints??{})){const error=responsivePatchProblem(n.type,patch);if(error)problem=`${n.id}.breakpoints: ${error}`;}
 for(const [key,override] of Object.entries(n.overrides??{}))if(override.breakpoints){const target=findResolved(doc,n.id+'/'+key);if(target)for(const patch of Object.values(override.breakpoints)){const error=responsivePatchProblem(target.type,patch);if(error)problem=`${n.id}/${key}.breakpoints: ${error}`;}}
 if(n.responsive&&!roots.has(n.id))problem=`${n.id}: responsive solo se configura en un frame raíz web`;});return problem;
}
/** Repair semantic placement/type errors after the shared property schemas have removed malformed values. */
export function repairResponsive(doc:JavDocument,pages=doc.pages):string[] {
 const dropped:string[]=[],roots=new Set(pages.flatMap(page=>page.children.filter(node=>node.type==='frame'&&!node.note).map(node=>node.id)));
 const repair=(owner:{breakpoints?:BreakpointPatches},type:string,label:string)=>{
  for(const profile of ['tablet','mobile'] as const){const patch=owner.breakpoints?.[profile];if(patch&&responsivePatchProblem(type,patch)){delete owner.breakpoints![profile];dropped.push(`${label}.breakpoints.${profile}`);}}
  if(owner.breakpoints&&!Object.keys(owner.breakpoints).length)delete owner.breakpoints;
 };
 for(const page of pages)walk(page.children,node=>{
  if(node.responsive&&!roots.has(node.id)){delete node.responsive;dropped.push(`${node.id}.responsive`);}
  repair(node,node.type,node.id);
  for(const [key,override]of Object.entries(node.overrides??{})){const target=findResolved(doc,node.id+'/'+key);if(target)repair(override,target.type,node.id+'/'+key);}
 });return dropped;
}
