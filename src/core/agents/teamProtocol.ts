import type { TeamLaunchInput,TeamState,TeamTarget,TeamAction,TeamPresence } from './team.ts';
import type { Conflict } from '../operations/revert.ts';
/** Solicitud pública: el servidor puede inferir el destino; el motor siempre recibe uno fijado. */
export type TeamLaunchRequest=Omit<TeamLaunchInput,'target'> & {target?:TeamTarget};
export interface TeamWsRequest {type:'team:request';ref:string;action:TeamAction;spec?:TeamLaunchRequest;teamId?:string;objective?:string;expectedGeneration?:number;}
export interface TeamRevertResult {state:TeamState;reverted:string[];conflicts:Conflict[];}
export type TeamResponse={type:'team:result';ref:string|null;ok:true;result:TeamState|{teams:TeamState[]}|{archived:string}|TeamRevertResult}|{type:'team:result';ref:string|null;ok:false;error:string};
export interface TeamStateEvent {type:'team:state';state:TeamState;presence:TeamPresence[];}
