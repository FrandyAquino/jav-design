export interface Point {x:number;y:number}
/** Convex polygon clipping preserves rotated outlines inside clipped ancestors. */
export function clipPolygon(subject:Point[],clip:Point[]):Point[] {
  const area=clip.reduce((sum,p,i)=>{const q=clip[(i+1)%clip.length];return sum+p.x*q.y-q.x*p.y;},0);
  const sign=area>=0?1:-1;
  let output=subject;
  for(let i=0;i<clip.length;i++) {
    const a=clip[i],b=clip[(i+1)%clip.length],input=output;output=[];
    const side=(p:Point)=>sign*((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x));
    for(let j=0;j<input.length;j++) {
      const p=input[j],q=input[(j+1)%input.length],sp=side(p),sq=side(q);
      if(sp>=0)output.push(p);
      if((sp>=0)!==(sq>=0)) {const t=sp/(sp-sq);output.push({x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)});}
    }
  }
  return output;
}
