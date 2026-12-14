// Node 22+ with three available locally. These tests do not require a GPU or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft } from '../js/flight.js';
import { MISSIONS, MissionRunner } from '../js/missions.js';
import { distance, bearing } from '../js/geo.js';

function setup(mission) {
  const world={ on(){},clear(){},units:[] };
  const plane=new Aircraft(mission.aircraft);
  const runner=new MissionRunner(world);
  runner.start(mission,plane);
  return { world, plane, runner };
}

const clamp=(value,limit)=>Math.max(-limit,Math.min(limit,value));
const ground=()=>({height:0});
for(const mission of MISSIONS.filter(m=>m.circuit)) {
  test(mission.title+' can be flown through all gates',()=>{
    const {plane,runner}=setup(mission);
    plane.updateInfo(ground);
    // Bank toward the current ring, then level off on approach. Use the real
    // dynamics and default power without altering position or skipping gates.
    const dt=1/40;
    for(let k=0;k<mission.time/dt && !runner.result;k++) {
      const i=plane.info, wp=runner.waypoint();
      const d=distance(i.lat,i.lon,wp.lat,wp.lon);
      const turn=((bearing(i.lat,i.lon,wp.lat,wp.lon)-i.heading+540)%360)-180;
      const bank=clamp(turn*2.8,28)*Math.min(1,Math.max(0,(d-700)/1250));
      plane.controls.roll=clamp((bank-i.roll)/42,1);
      plane.step(dt,ground);
      runner.update(dt,plane,ground());
      assert.ok(!plane.crashed);
    }
    assert.ok(runner.result?.win);
    assert.ok(runner.objectives.every(o=>o.done));
    assert.ok(runner.timeLeft>0);
  });
}

test('Time limit and restart clear the previous run',()=>{
  const def=MISSIONS.find(m=>m.id==='alpine');
  const {runner,plane}=setup(def);
  runner.update(def.time+1,plane,ground());
  assert.equal(runner.result.win,false);
  runner.start(def,plane);
  assert.equal(runner.timeLeft,def.time);
  assert.equal(runner.result,null);
  assert.equal(runner.current().wp,0);
  assert.ok(!runner.current().last);
});

test('A missed gate does not advance the course',()=>{
  const {runner,plane}=setup(MISSIONS.find(m=>m.id==='alpine'));
  const wp=runner.waypoints[0];
  for(const offset of [-.001,.001]){
    plane.place(wp.lat+offset,wp.lon,wp.alt+wp.radius*2,wp.hdg,200);
    runner.update(.05,plane,ground());
  }
  assert.equal(runner.current().wp,0);
});

for(const alive of [true,false]){
  test('Protection objective ends in '+(alive?'success':'failure'),()=>{
    const {plane,runner,world}=setup({aircraft:'x57',setup:()=>({spawn:{lat:0,lon:0,alt:800,hdg:0,speed:70}}),
      objectives:[{kind:'climb',alt:900},{kind:'protect',tag:'escort',label:'Escort'}]});
    world.units=[{tag:'escort',alive:true}];
    plane.updateInfo(ground);
    runner.update(.1,plane,ground());
    assert.equal(runner.result,null);
    assert.equal(runner.objectives[1].done,false);
    world.units[0].alive=alive;
    plane.place(0,0,950,0,70);plane.updateInfo(ground);
    runner.update(.1,plane,ground());
    assert.equal(runner.result.win,alive);
  });
}
