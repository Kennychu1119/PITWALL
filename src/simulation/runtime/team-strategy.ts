import type { PaceMode, TyreCompound } from '../../domain/simulation.ts';
import type { StrategyScenario } from '../../domain/strategy.ts';
import type { RaceRuntime } from './race-runtime.ts';
import { recordPlayerSubmission } from './race-runtime.ts';
import { stableJson } from '../strategy-lab/comparison-config.ts';

export interface TeamAction {
  readonly id: string; readonly driverId: string; readonly type: 'SET_PACE' | 'REQUEST_PIT';
  readonly fromLap: number; readonly toLap: number;
  readonly pace?: PaceMode; readonly compound?: TyreCompound;
}
export interface TeamSchedulePlan { readonly schemaVersion: 1; readonly label: string; readonly actions: readonly TeamAction[] }
export interface ScheduledAction extends TeamAction { readonly status: 'planned' | 'submitted' | 'canceled' | 'missed' | 'retired'; readonly commandId?: string }
export interface TeamRevision { readonly afterTick: number; readonly reason: string; readonly active: boolean; readonly plan: TeamSchedulePlan; readonly actions: readonly ScheduledAction[] }
export interface TeamStrategyHistory { readonly schemaVersion: 1; readonly revisions: readonly TeamRevision[] }

export function validateTeamSchedule(plan: TeamSchedulePlan, scenario: StrategyScenario) {
  const keys=(value:object,allowed:string[])=>Object.keys(value).every(k=>allowed.includes(k));
  if(!plan || plan.schemaVersion!==1 || typeof plan.label!=='string' || plan.label.length>80 || !Array.isArray(plan.actions) || plan.actions.length>20) throw Error('Invalid team plan');
  if(!keys(plan,['schemaVersion','label','actions']))throw Error('Unexpected plan property');
  const ids=new Set<string>();
  for(const a of plan.actions){
    if(!a || typeof a.id!=='string'||!a.id||a.id.length>80||ids.has(a.id))throw Error('Action IDs must be unique');ids.add(a.id);
    if(!keys(a,['id','driverId','type','fromLap','toLap',a.type==='SET_PACE'?'pace':'compound']))throw Error('Unexpected action property');
    if(!scenario.entries.some(d=>d.driverId===a.driverId&&d.teamId===scenario.controlledTeamId))throw Error('Plan target is not managed');
    if(!['SET_PACE','REQUEST_PIT'].includes(a.type)||!Number.isSafeInteger(a.fromLap)||!Number.isSafeInteger(a.toLap)||a.fromLap<1||a.toLap<a.fromLap||a.toLap>scenario.raceLaps-(a.type==='REQUEST_PIT'?1:0))throw Error('Invalid legal lap window');
    if(a.type==='SET_PACE'?!['PUSH','BALANCED','MANAGE'].includes(a.pace!):!['soft','medium','hard'].includes(a.compound!))throw Error('Invalid planned payload');
  }
  for(const d of scenario.entries.filter(d=>d.teamId===scenario.controlledTeamId)){
    const stops=plan.actions.filter(a=>a.driverId===d.driverId&&a.type==='REQUEST_PIT');
    if(stops.length>2||stops.some((a,i)=>i>0&&a.fromLap<=stops[i-1].toLap))throw Error('At most two ordered, nonoverlapping pit windows per driver');
    const pace=plan.actions.filter(a=>a.driverId===d.driverId&&a.type==='SET_PACE');
    if(pace.some((a,i)=>pace.some((b,j)=>j!==i&&a.fromLap===b.fromLap)))throw Error('Duplicate planned pace boundary');
  }
}
export function strategyAtTick(history: TeamStrategyHistory|undefined,tick:number): TeamStrategyHistory|undefined {
  if(!history)return undefined;return {...history,revisions:history.revisions.filter(r=>r.afterTick<=tick)};
}
export function reviseTeamStrategy(runtime:RaceRuntime,plan:TeamSchedulePlan,active:boolean,reason='Plan saved'):RaceRuntime{
  validateTeamSchedule(plan,runtime.state.scenario);
  if(runtime.state.status!=='running')throw Error('Race is not accepting plans');
  const old=runtime.teamStrategy?.revisions??[];
  if(old.length>=200)throw Error('Plan revision limit reached');
  const actions=plan.actions.map(a=>{
    const submitted=old.flatMap(r=>r.actions).find(x=>x.id===a.id&&x.status==='submitted');
    if(submitted){const {status:_,commandId:__,...payload}=submitted;void _;void __;if(stableJson(payload)!==stableJson(a))throw Error('Submitted action cannot be edited; add a new future action');return submitted;}
    return {...a,status:'planned' as const};
  });
  return {...runtime,teamStrategy:{schemaVersion:1,revisions:[...old,{afterTick:runtime.state.tick,reason,active,plan:structuredClone(plan),actions}]}};
}
export function cancelTeamActions(runtime:RaceRuntime,driverId?:string,type?:TeamAction['type']):RaceRuntime{
  const history=runtime.teamStrategy,last=history?.revisions.at(-1);if(!history||!last)return runtime;
  const actions=last.actions.map(a=>a.status==='planned'&&(!driverId||a.driverId===driverId)&&(!type||a.type===type)?{...a,status:'canceled' as const}:a);
  if(JSON.stringify(actions)===JSON.stringify(last.actions))return runtime;
  if(history.revisions.length>=256)throw Error('Plan revision limit reached');
  return {...runtime,teamStrategy:{...history,revisions:[...history.revisions,{...last,actions,afterTick:runtime.state.tick,reason:driverId?'Manual override':'Plan canceled',active:driverId?last.active:false}]}};
}
/** Called before a fixed tick; every submission uses the existing validated command path. */
export function scheduleTeamStrategy(input:RaceRuntime):RaceRuntime{
  const history=input.teamStrategy,last=history?.revisions.at(-1);if(!history||!last?.active)return input;
  let runtime=input;let changed=false;
  const actions=last.actions.map(action=>{
    if(action.status!=='planned')return action;
    const driver=runtime.state.drivers.find(d=>d.driverId===action.driverId)!;
    const terminal=driver.status==='retired'?'retired':driver.status!=='running'||runtime.state.status!=='running'?'missed':null;
    if(terminal){changed=true;return {...action,status:terminal as 'retired'|'missed'};}
    const lap=driver.completedLaps+1;
    const pastEntry=driver.lapProgressUnits>=runtime.state.scenario.pitModel.decisionUnits;
    if(lap>action.toLap||(lap===action.toLap&&action.type==='REQUEST_PIT'&&pastEntry)){changed=true;return {...action,status:'missed' as const};}
    if(lap<action.fromLap||(action.type==='REQUEST_PIT'&&(pastEntry||driver.pit.phase!=='ON_TRACK')))return action;
    const id=`player-${runtime.state.submittedCommands.filter(c=>c.source==='player').length+1}`;
    const common={id,targetDriverId:action.driverId,source:'player' as const,issuedTick:runtime.state.tick,effectiveTick:runtime.state.tick+1};
    runtime=recordPlayerSubmission(runtime,action.type==='SET_PACE'?{...common,type:'SET_PACE',pace:action.pace!}:{...common,type:'REQUEST_PIT',compound:action.compound!});
    changed=true;return {...action,status:'submitted' as const,commandId:id};
  });
  if(!changed)return runtime;
  return {...runtime,teamStrategy:{...history,revisions:[...history.revisions,{...last,afterTick:input.state.tick,reason:'Scheduled actions evaluated',actions}]}};
}
export function teamConflict(runtime:RaceRuntime):{kind:'CONFIRMED'|'PREDICTED'|'UNKNOWN';text:string}{
  const box=runtime.state.pitBoxes?.[runtime.state.scenario.controlledTeamId];
  if(box?.occupantId||box?.queue.length)return {kind:'CONFIRMED',text:`Box ${box.occupantId??'clearing'} · queue ${box.queue.join(', ')||'none'}`};
  const stops=runtime.teamStrategy?.revisions.at(-1)?.actions.filter(a=>a.type==='REQUEST_PIT'&&a.status==='planned')??[];
  if(stops.some(a=>stops.some(b=>a.driverId!==b.driverId&&a.fromLap<=b.toLap&&b.fromLap<=a.toLap)))return {kind:'PREDICTED',text:'Overlapping pit windows: possible double-stack. Arrival and waiting are unknown.'};
  return {kind:'UNKNOWN',text:'No confirmed queue. Future arrival timing is not calculated.'};
}
