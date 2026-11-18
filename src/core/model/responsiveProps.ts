import type { NodeProps, PaintProps } from './types.ts';
/** Visual properties only; structure, content and agent contracts never vary by viewport. */
export const RESPONSIVE_KEYS = ['x','y','width','height','absolute','minWidth','maxWidth','minHeight','maxHeight','visible','opacity','fill','stroke','radius','shadow','blur','backdropBlur','blendMode','rotation','flipX','flipY','clip','overflow','layout','gap','padding','align','justify','wrap','fontSize','fontWeight','fontFamily','color','lineHeight','letterSpacing','textAlign','fontStyle','textDecoration','textTransform','verticalAlign','maxLines','fit'] as const satisfies readonly (keyof NodeProps)[];
export type ResponsiveKey = typeof RESPONSIVE_KEYS[number];
export type ResponsivePatch = Partial<Pick<NodeProps,Exclude<ResponsiveKey,keyof PaintProps>> & PaintProps>;
export type ResponsiveProfile = 'desktop'|'tablet'|'mobile';
export type BreakpointPatches = Partial<Record<'tablet'|'mobile',ResponsivePatch>>;

export const RESPONSIVE_WIDTHS = {desktop:1440,tablet:768,mobile:390} as const;
export function profileAt(width:number):ResponsiveProfile { return width>=1024?'desktop':width>=768?'tablet':'mobile'; }
export function responsiveProps<T extends ResponsivePatch & {breakpoints?:BreakpointPatches}>(node:T,profile:ResponsiveProfile):T {
 return {...node,...(profile!=='desktop'?node.breakpoints?.tablet:{}),...(profile==='mobile'?node.breakpoints?.mobile:{})};
}
