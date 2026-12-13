import type { StrategyState } from '../../domain/strategy.ts';

/** Sum complete observed intervals only; unfinished travel/service stays unknown. */
export function teamDriverMetrics(state:StrategyState,driverId:string){
  const driver=state.drivers.find(d=>d.driverId===driverId);if(!driver)throw Error('Unknown team driver');
  let entry:number|null=null,service:number|null=null,laneUs=0,serviceUs=0,waitUs=0;
  for(const e of state.strategyEvents.filter(e=>e.driverId===driverId)){
    if(e.type==='pit-phase'&&e.phase==='PIT_ENTRY')entry=e.atUs;
    if(e.type==='pit-phase'&&e.phase==='ON_TRACK'&&entry!==null){laneUs+=e.atUs-entry;entry=null;}
    if(e.type==='pit-box'&&e.action==='service-start')service=e.atUs;
    if(e.type==='pit-box'&&e.action==='service-complete'){if(service!==null){serviceUs+=e.atUs-service;service=null;}waitUs+=e.waitingUs;}
  }
  if(driver.pit.operation?.fitted===undefined)waitUs+=driver.pit.waitingUs??0;
  return {driverId,status:driver.status,completedLaps:driver.completedLaps,finishAtUs:driver.finishAtUs,waitUs,
    serviceUs:service===null?serviceUs:null,pitLaneUs:entry===null?laneUs:null,
    stops:state.strategyEvents.filter(e=>e.type==='tyre-fitted'&&e.driverId===driverId),
    overtakes:state.strategyEvents.filter(e=>e.type==='overtake-completed'&&e.driverId===driverId&&e.positionGained),
    positionChanges:state.strategyEvents.filter(e=>e.type==='position-change'&&e.driverId===driverId),
    cautions:state.raceControl?.history??[],incidents:state.dynamic?.events.filter(e=>e.driverId===driverId)??[]};
}
export function compareTeamOutcomes(a:StrategyState,b:StrategyState){
  const ids=a.scenario.entries.filter(d=>d.teamId===a.scenario.controlledTeamId).map(d=>d.driverId);
  const pairs=ids.map(id=>[teamDriverMetrics(a,id),teamDriverMetrics(b,id)] as const);
  const comparable=pairs.every(([x,y])=>x.status==='finished'&&y.status==='finished'&&x.completedLaps===y.completedLaps&&x.finishAtUs!==null&&y.finishAtUs!==null);
  return {combinedFinishDeltaUs:comparable?pairs.reduce((s,[x,y])=>s+y.finishAtUs!-x.finishAtUs!,0):null,
    measuredWaitDeltaUs:pairs.reduce((s,[x,y])=>s+y.waitUs-x.waitUs,0)};
}
