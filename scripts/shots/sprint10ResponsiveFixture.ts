import { starterDocument } from '../../src/core/library/starter.ts';
import type { JavDocument, JavNode } from '../../src/core/model/types.ts';
export function responsiveFixture():JavDocument {
 const asset='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#2563eb"/><circle cx="60" cy="20" r="16" fill="#93c5fd"/></svg>').toString('base64');
 const doc=starterDocument();doc.name='Responsive QA';doc.variables={ink:{type:'color',value:'#152338'},accent:{type:'color',value:'#2563eb'},space:{type:'number',value:24}};
 doc.themes=[{id:'modo',name:'Modo',modes:[{id:'claro',name:'Claro'},{id:'oscuro',name:'Oscuro'}]}];doc.variables.ink={type:'color',value:'#152338',axis:'modo',values:{oscuro:'#7c3aed'}};
 const card:JavNode={id:'r-card',type:'frame',name:'Tarjeta',reusable:true,x:1800,width:320,height:'hug',layout:'vertical',gap:12,padding:24,radius:16,fill:'#e2e8f0',breakpoints:{tablet:{padding:16},mobile:{padding:12}},children:[{id:'r-card-label',type:'text',text:'Componente responsive con texto que se ajusta',width:'fill',height:'hug',fontSize:24,color:'$ink',breakpoints:{tablet:{fontSize:20},mobile:{fontSize:18}}}]};
 const root:JavNode={id:'r-web',type:'frame',name:'Web responsive',responsive:{enabled:true},width:1440,height:'hug',layout:'vertical',gap:32,padding:48,fill:'#ffffff',breakpoints:{tablet:{padding:24,gap:24},mobile:{padding:16,gap:16}},children:[
 {id:'r-title',type:'text',name:'Título',text:'Un diseño que se adapta a cada pantalla',width:'fill',height:'hug',fontSize:64,fontWeight:700,color:'$ink',breakpoints:{tablet:{fontSize:40},mobile:{fontSize:28}}},
 {id:'r-row',type:'frame',name:'Contenido',width:'fill',height:'hug',layout:'horizontal',gap:24,wrap:true,breakpoints:{tablet:{layout:'vertical',wrap:false,gap:16},mobile:{gap:0}},children:[{id:'r-one',type:'instance',ref:'r-card',name:'Primera tarjeta',width:'fill'},{id:'r-two',type:'instance',ref:'r-card',name:'Segunda tarjeta',width:'fill',breakpoints:{mobile:{padding:0}},overrides:{'r-card-label':{color:'$accent'}}}]},
 {id:'r-icons',type:'frame',layout:'horizontal',width:'fill',height:32,gap:16,children:[{id:'r-lucide',type:'icon',icon:'arrow-right'},{id:'r-material',type:'icon',iconSet:'material',icon:'home'},{id:'r-phosphor',type:'icon',iconSet:'phosphor',icon:'house'}]},
 {id:'r-image',type:'image',name:'Asset responsive',src:asset,width:120,height:80,fit:'cover',breakpoints:{tablet:{fit:'contain'},mobile:{fit:'stretch'}}},
 {id:'r-paint',type:'frame',name:'Capas responsive',width:'fill',height:24,fill:'#dbeafe',breakpoints:{tablet:{fill:[{type:'image',src:asset,opacity:0.5}]},mobile:{fill:'#4ade80'}}},
 {id:'r-clamp',type:'text',name:'Truncado responsive',text:'Una misma capa con texto largo conserva el contenido y cambia su límite de líneas por perfil sin duplicar el árbol accesible.',width:'fill',height:'hug',fontSize:18,breakpoints:{mobile:{maxLines:1}}},
 {id:'r-visible',type:'text',text:'Solo Desktop',fontSize:16,breakpoints:{tablet:{visible:false},mobile:{visible:true,opacity:0.5}}},
 ]};
 doc.pages[0]!.children=[root,card];const visit=(node:JavNode)=>{if(node.type==='text')node.fontFamily='Arial';node.children?.forEach(visit);};doc.pages[0]!.children.forEach(visit);return doc;
}
