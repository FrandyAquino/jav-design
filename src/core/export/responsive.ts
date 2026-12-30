import { withSrcLayer } from "../render/srcMapper.ts";
import { resolveResponsiveTree, RESPONSIVE_WIDTHS } from '../model/responsive.ts';
import { locate, walk } from '../model/tree.ts';
import type { JavDocument, JavNode, ParentLayout, ThemeModes } from '../model/types.ts';
import { longhandStyle, nodeStyle, nodeLayers, parentLayoutOf, textClampStyle, cssText, type Css } from '../render/style.ts';
import { applyTheme, defaultModes } from '../render/theme.ts';
export const responsiveClass=(id:string)=>'jav-r-'+Array.from(id).map(c=>c.codePointAt(0)!.toString(16)).join('-');
export interface ResponsiveExport { doc:JavDocument; css:string; ids:Set<string>; classes:Map<string,string[]>; layerCounts:Map<string,number> }
/** One concrete DOM tree; complete style snapshots reset properties absent in another range. */
export function prepareResponsiveExport(doc:JavDocument, targets?:string[], dynamicStyle?: (node:JavNode,css:Css)=>Css):ResponsiveExport {
 const selectedRoots=new Set(targets);
 const styles=new Map<string,Css[]>(),ids=new Set<string>(),classes=new Map<string,string[]>(),layerCounts=new Map<string,number>();
 const pages=doc.pages.map(page=>({...page,children:page.children.map(root=>{
  if(!root.responsive?.enabled)return root;
  const trees=Object.values(RESPONSIVE_WIDTHS).map(width=>resolveResponsiveTree(doc,root,width));
  trees.forEach((tree,index)=>{
   const visit=(node:JavNode,parent:ParentLayout,modes:ThemeModes,isRoot=false,inSelected=false)=>{
    const selected=selectedRoots.has(node.id);
    const emitted=inSelected||selected;
    const placed=selected?{...node,x:undefined,y:undefined,absolute:undefined}:node;
    // Solo el CSS de lo seleccionado llega a la salida: solo eso cuenta como emisión para el colector del paquete (U1).
    const css=longhandStyle(emitted?withSrcLayer(node.id,()=>nodeStyle(doc,placed,selected?'vertical':parent,modes)):nodeStyle(doc,placed,selected?'vertical':parent,modes));if(isRoot){css.width='100%';css.maxWidth='100%';}
    if(node.type==='image'&&!node.crop)css.objectFit=node.fit==='stretch'?'fill':node.fit??'cover';
    const paint=(emitted?withSrcLayer(node.id,()=>nodeLayers(doc,node,parent,modes)):nodeLayers(doc,node,parent,modes))??[];layerCounts.set(node.id,Math.max(layerCounts.get(node.id)??0,paint.length));
    paint.forEach((layer,i)=>{const key=node.id+'#paint'+i;const all=styles.get(key)??[];all[index]=layer;styles.set(key,all);});
    if(node.type==='text'){const clamp=styles.get(node.id+'#text')??[];clamp[index]=textClampStyle(node)??{display:'inline',overflow:'visible'};styles.set(node.id+'#text',clamp);}
    const all=styles.get(node.id)??[];all[index]=dynamicStyle?dynamicStyle(node,css):css;styles.set(node.id,all);ids.add(node.id);
    const own=applyTheme(doc,modes,node.theme);node.children?.forEach(child=>visit(child,parentLayoutOf(node),own,false,emitted));
   };visit(tree,'vertical',defaultModes(doc),true);
  });
  return trees[0]!;
 })}));
 const projectedDoc=styles.size?{...doc,pages}:doc;
 if(targets){const selected=new Set<string>();for(const id of targets){const node=locate(projectedDoc,id)?.node;if(node)walk([node],n=>{selected.add(n.id);});}
  for(const id of ids)if(!selected.has(id))ids.delete(id);
  for(const id of styles.keys())if(!selected.has(id.split('#')[0]!))styles.delete(id);
 }
 for(const [id,all]of styles)if(id.includes('#paint'))for(const index of [0,1,2])all[index]??={display:'none'};
 const rules=[0,1,2].map(index=>[...styles].map(([id,all])=>{
  const keys=new Set(all.flatMap(s=>Object.keys(s)));const complete:Css={};for(const key of keys)complete[key]=all[index]?.[key]??(key==='display'?'block':'initial');
  // Export utilities and legacy inline paints must not defeat viewport styles.
  return `.${responsiveClass(id)}{${Object.entries(complete).map(([key,value])=>cssText({[key]:value})+'!important').join(';')}}`;
 }).join('\n'));
 for(const [id,all] of styles){
  const utilities:string[]=[];
  for(const key of ['display','flexDirection','flexWrap','gap','padding','fontSize','fontWeight','lineHeight','opacity','textAlign']){
   if(!all.some(style=>style[key]!==undefined))continue;
   all.forEach((style,index)=>{const value=String(style[key]??(key==='display'?'block':'initial'));if(!/^[a-zA-Z0-9.% -]+$/.test(value))return;
    const property=key.replace(/[A-Z]/g,m=>'-'+m.toLowerCase());utilities.push(`${index===0?'':index===1?'max-[1024px]:':'max-[768px]:'}[${property}:${value.replace(/ /g,'_')}]!`);
   });
  }classes.set(id,utilities);
 }
 const css=styles.size?`${rules[0]}\n@media (width < 1024px){${rules[1]}}\n@media (width < 768px){${rules[2]}}\n`:'';
 return {doc:projectedDoc,css,ids,classes,layerCounts};
}
export const responsiveStyleTag=(css:string)=>css?`<style>${css.replace(/<\/(style)/gi,'<\\/$1')}</style>\n`:'';
