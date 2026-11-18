import { create } from 'zustand';
import type { ResponsiveProfile } from '../../core/model/responsiveProps.ts';
export interface ResponsivePreview { docId:string; rootId:string; profile:ResponsiveProfile; width:number }
export const useResponsive = create<{preview:ResponsivePreview|null;setPreview:(preview:ResponsivePreview|null)=>void}>(set=>({preview:null,setPreview:preview=>set({preview})}));
