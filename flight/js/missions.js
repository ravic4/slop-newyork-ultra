// Missions and free-flight locations. Each mission sets up its forces, places the player and lists objectives, which
// the runner checks every frame. Objective kinds: destroy (every unit with a tag), reach (a waypoint, optionally above
// an altitude), climb, distance (from a unit), land (on a carrier or near an airport), protect (fails if a tag is wiped
// out). Optional objectives don't hold up a win.

import * as THREE from 'three';
import { toECEF, fromECEF, destination, distance } from './geo.js';

export const LOCATIONS = [
  { id: 'nyc', name: 'New York Harbor', lat: 40.655, lon: -74.06, alt: 700, hdg: 25 },
  { id: 'canyon', name: 'Grand Canyon', lat: 36.07, lon: -112.35, alt: 2700, hdg: 80 },
  { id: 'alps', name: 'Swiss Alps (Matterhorn)', lat: 45.86, lon: 7.55, alt: 4900, hdg: 30 },
  { id: 'everest', name: 'Himalaya (Everest)', lat: 27.82, lon: 86.75, alt: 9500, hdg: 50 },
  { id: 'fuji', name: 'Mount Fuji', lat: 35.22, lon: 138.55, alt: 4300, hdg: 55 },
  { id: 'sf', name: 'San Francisco Bay', lat: 37.72, lon: -122.62, alt: 800, hdg: 65 },
  { id: 'dubai', name: 'Dubai coast', lat: 25.08, lon: 55.05, alt: 700, hdg: 45 },
  { id: 'fjords', name: 'Norwegian fjords', lat: 61.1, lon: 6.6, alt: 1600, hdg: 70 },
  { id: 'space', name: 'Edge of space (35 km, Pacific)', lat: 28, lon: -150, alt: 35000, hdg: 90 },
  { id: 'edwards', name: 'Edwards lakebed (Mojave)', lat: 34.8, lon: -118.0, alt: 3000, hdg: 45 },
  { id: 'deck', name: 'Atlantic carrier', lat: 36.6, lon: -70.5, alt: 20, hdg: 30, deck: true },
  { id: 'kitty', name: 'Kitty Hawk dunes', lat: 36.0, lon: -75.69, alt: 300, hdg: 0 }
];

// a cluster of units around (lat, lon): n of `type`, spread `r` m, facing `hdg`
function cluster(world, type, side, lat, lon, n, r, hdg, opts = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = destination(lat, lon, (360 / n) * i + Math.random() * 30, r * (0.3 + Math.random() * 0.7));
    out.push(world.spawnGround(type, side, p.lat, p.lon, hdg, opts));
  }
  return out;
}

function line(world, type, side, lat, lon, n, spacing, hdg, opts = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = destination(lat, lon, hdg + 90, (i - (n - 1) / 2) * spacing);
    const goal = opts.goalDist ? destination(p.lat, p.lon, hdg, opts.goalDist) : null;
    out.push(world.spawnGround(type, side, p.lat, p.lon, hdg, { ...opts, goal }));
  }
  return out;
}

// The player on a carrier's catapult
function onCatapult(world, carrier) {
  const local = new THREE.Vector3(6, 0, -30);
  return { carrier, local };
}

// Each leg is measured from the previous gate in metres and true degrees.
// Broad, forgiving first gates give new pilots time to learn the controls.
function circuit(id,title,aircraft,location,alt,speed,radius,legs,brief) {
  const start = LOCATIONS.find(l => l.id === location);
  return {
    id,title,aircraft,brief,circuit:true,
    time:Math.ceil(legs.reduce((total,[,length])=>total+length,0)/speed*2.3),
    setup(){
      let point=start;
      const waypoints=legs.map(([hdg,length,rise=0],k)=>{
        point=destination(point.lat,point.lon,hdg,length);
        return {...point,alt:alt+rise,hdg,radius,label:'Gate '+(k+1)};
      });
      return {spawn:{lat:start.lat,lon:start.lon,alt,hdg:legs[0][0],speed},waypoints};
    },
    objectives:legs.map((_,wp)=>({kind:'gate',wp,radius,label:'Fly through gate '+(wp+1)+' of '+legs.length}))
  };
}

export const MISSIONS = [
  {
    id: 'free', title: 'Free flight', aircraft: null, free: true,
    brief: 'Fly anything, anywhere on Earth. Pick an aircraft and a place.'
  },
  circuit('alpine','Alpine Run','kestrel','alps',5250,225,430,
    [[30,4000],[31,4000],[39,4600,80],[47,4800,120],[50,4100,90],[48,3800]],
    'Follow six gates above the Matterhorn. Pull back with S to climb, press W to descend and bank with A or D. Keep the flight marker inside each ring.'),
  circuit('harbor','Hudson Crossing','x57','nyc',850,80,230,
    [[25,1450],[25,1550],[20,1550,25],[16,1800,40],[11,1800,70],[8,1800,100]],
    'An electric sightseeing run north from New York Harbor. Hold a shallow climb and follow the rings toward Manhattan.'),
  circuit('canyonRun','Canyon Express','kestrel','canyon',2930,205,385,
    [[80,3400],[74,3700,-80],[67,4100,-140],[68,4100,-160],[74,4700,-120],[74,4300,-100],[69,4700]],
    'Trace seven gates above the Grand Canyon. Follow the bearing and distance readout to find the next turn.'),
  {
    id: 'intercept', title: 'Atlantic Intercept', aircraft: 'kestrel',
    brief: 'Four hostile fighters are inbound toward the fleet. Shoot them all down, then land back aboard the carrier.',
    setup(w) {
      const s = { lat: 38.8, lon: -68.5 };
      const e = destination(s.lat, s.lon, 90, 32000);
      for (let i = 0; i < 4; i++) {
        const p = destination(e.lat, e.lon, 0, (i - 1.5) * 1500);
        w.spawnFighter('red', p.lat, p.lon, 7000 + i * 400, 270, { skill: 0.5 + i * 0.08, tag: 'bandits' });
      }
      const c = w.spawnGround('carrier', 'blue', 38.62, -68.95, 90, { tag: 'carrier', name: 'Carrier' });
      const d = destination(38.62, -68.95, 180, 2500);
      w.spawnGround('destroyer', 'blue', d.lat, d.lon, 90, { tag: 'escort' });
      return { spawn: { lat: s.lat, lon: s.lon, alt: 7000, hdg: 90, speed: 260 }, carrier: c };
    },
    objectives: [
      { kind: 'destroy', tag: 'bandits', label: 'Splash four bandits' },
      { kind: 'land', carrier: true, label: 'Trap aboard the carrier (hook down: H)', optional: true }
    ]
  },
  {
    id: 'quals', title: 'Carrier Qualification', aircraft: 'kestrel',
    brief: 'Catapult off the deck, fly a circuit, and catch a wire. Full throttle, then L to launch. G for gear, H for the hook.',
    setup(w) {
      const c = w.spawnGround('carrier', 'blue', 36.6, -70.5, 30, { tag: 'carrier', name: 'Carrier' });
      const d = destination(36.6, -70.5, 120, 3000);
      w.spawnGround('destroyer', 'blue', d.lat, d.lon, 30, { tag: 'escort' });
      return { spawn: { deck: onCatapult(w, c) }, carrier: c };
    },
    objectives: [
      { kind: 'climb', alt: 300, label: 'Launch and climb past 300 m' },
      { kind: 'distance', tag: 'carrier', dist: 8000, label: 'Fly out 8 km from the ship' },
      { kind: 'land', carrier: true, label: 'Trap: land on the deck with the hook down' }
    ]
  },
  {
    id: 'recon', title: 'Hypersonic Recon', aircraft: 'nightglass', time: 12 * 60,
    brief: 'Photograph three desert sites from above 15,000 m. Missile sites guard each one: keep your speed up and flares ready (X).',
    setup(w) {
      const sites = [[37.6, -116.8, 'Alpha'], [38.3, -115.2, 'Bravo'], [37.4, -113.9, 'Charlie']];
      for (const [la, lo] of sites) {
        cluster(w, 'sam', 'red', la, lo, 2, 1500, 0, { tag: 'sams' });
        cluster(w, 'truck', 'red', la, lo, 3, 600, 0, { tag: 'site', speed: 0 });
      }
      return {
        spawn: { lat: 36.0, lon: -119.4, alt: 22000, hdg: 70, speed: 770 },
        waypoints: sites.map(([lat, lon, name]) => ({ lat, lon, label: `Site ${name}` }))
      };
    },
    objectives: [
      { kind: 'reach', wp: 0, radius: 7000, minAlt: 15000, label: 'Overfly Site Alpha above 15,000 m' },
      { kind: 'reach', wp: 1, radius: 7000, minAlt: 15000, label: 'Overfly Site Bravo above 15,000 m' },
      { kind: 'reach', wp: 2, radius: 7000, minAlt: 15000, label: 'Overfly Site Charlie above 15,000 m' }
    ]
  },
  {
    id: 'strike', title: 'Desert Strike', aircraft: 'umbra',
    brief: 'Destroy an armoured column and its air defences. Lock a target (R) and release guided bombs (B). Two interceptors are up.',
    setup(w) {
      const T = { lat: 37.05, lon: -116.2 };
      line(w, 'tank', 'red', T.lat, T.lon, 4, 60, 200, { tag: 'targets', speed: 0 });
      cluster(w, 'truck', 'red', T.lat + 0.01, T.lon, 3, 300, 200, { tag: 'targets', speed: 0 });
      cluster(w, 'sam', 'red', T.lat, T.lon, 2, 2500, 0, { tag: 'targets' });
      cluster(w, 'aa', 'red', T.lat, T.lon, 2, 900, 0, { tag: 'targets' });
      const p = destination(T.lat, T.lon, 30, 15000);
      w.spawnFighter('red', p.lat, p.lon, 8000, 210, { tag: 'interceptors', skill: 0.5 });
      w.spawnFighter('red', p.lat + 0.05, p.lon, 8500, 210, { tag: 'interceptors', skill: 0.55 });
      return { spawn: { lat: 36.45, lon: -117.55, alt: 11000, hdg: 58, speed: 235 }, waypoints: [{ lat: T.lat, lon: T.lon, label: 'Target' }] };
    },
    objectives: [
      { kind: 'destroy', tag: 'targets', label: 'Destroy the column and its air defences' },
      { kind: 'destroy', tag: 'interceptors', label: 'Down the interceptors', optional: true }
    ]
  },
  {
    id: 'dash', title: 'Mach 6 Dash', aircraft: 'halcyon', time: 14 * 60,
    brief: 'From the edge of space, run 700 km inland at Mach 5+ and destroy a launch site before it can fire. Time warp with T.',
    setup(w) {
      const T = { lat: 37.2, lon: -115.9 };
      cluster(w, 'sam', 'red', T.lat, T.lon, 3, 2000, 0, { tag: 'site' });
      cluster(w, 'howitzer', 'red', T.lat, T.lon, 3, 600, 0, { tag: 'site' });
      cluster(w, 'truck', 'red', T.lat, T.lon, 2, 300, 0, { tag: 'site', speed: 0 });
      return { spawn: { lat: 33.6, lon: -122.0, alt: 27000, hdg: 52, speed: 1350 }, waypoints: [{ lat: T.lat, lon: T.lon, label: 'Launch site' }] };
    },
    objectives: [{ kind: 'destroy', tag: 'site', label: 'Destroy the launch site' }]
  },
  {
    id: 'clash', title: 'Armored Clash', aircraft: 'kestrel',
    brief: 'Two armoured forces meet in a desert valley. Support the blue tanks: destroy the red armour before blue is wiped out. Bombs (B) and gun (Space).',
    setup(w) {
      const C = { lat: 37.35, lon: -114.9 };
      const south = destination(C.lat, C.lon, 180, 3500), north = destination(C.lat, C.lon, 0, 3500);
      line(w, 'tank', 'blue', south.lat, south.lon, 10, 90, 0, { tag: 'blue-armor', goalDist: 5000 });
      line(w, 'tank', 'red', north.lat, north.lon, 12, 85, 180, { tag: 'red-armor', goalDist: 5000 });
      const bs = destination(C.lat, C.lon, 180, 9000), rs = destination(C.lat, C.lon, 0, 10000);
      line(w, 'howitzer', 'blue', bs.lat, bs.lon, 3, 150, 0, { tag: 'blue-arty' });
      line(w, 'howitzer', 'red', rs.lat, rs.lon, 3, 150, 180, { tag: 'red-arty' });
      cluster(w, 'aa', 'red', north.lat + 0.03, north.lon, 3, 1200, 180, { tag: 'red-ad' });
      cluster(w, 'sam', 'red', rs.lat, rs.lon, 2, 1500, 180, { tag: 'red-ad' });
      return { spawn: { lat: 36.95, lon: -114.9, alt: 2500, hdg: 0, speed: 230 }, waypoints: [{ lat: C.lat, lon: C.lon, label: 'Front line' }] };
    },
    objectives: [
      { kind: 'destroy', tag: 'red-armor', label: 'Destroy the red armour' },
      { kind: 'protect', tag: 'blue-armor', label: 'Keep the blue tanks in the fight' },
      { kind: 'destroy', tag: 'red-ad', label: 'Knock out the air defences', optional: true }
    ]
  },
  {
    id: 'fleet', title: 'Fleet Defense', aircraft: 'kestrel',
    brief: 'Strike fighters are coming for the carrier. Intercept every one before it gets within weapons range of the ship.',
    setup(w) {
      const c = w.spawnGround('carrier', 'blue', 35.0, -60.0, 0, { tag: 'carrier', name: 'Carrier' });
      const d = destination(35.0, -60.0, 90, 2500);
      w.spawnGround('destroyer', 'blue', d.lat, d.lon, 0, { tag: 'escort' });
      const waves = [[50, 45000, 3], [100, 60000, 4]];
      for (const [brg, dist, n] of waves) {
        const e = destination(35.0, -60.0, brg, dist);
        for (let i = 0; i < n; i++) {
          const p = destination(e.lat, e.lon, brg + 90, (i - n / 2) * 1500);
          const u = w.spawnFighter('red', p.lat, p.lon, 2000 + i * 300, brg + 180, { tag: 'strikers', skill: 0.5, speed: 230 });
          u.strikeTarget = c;
        }
      }
      const s = destination(35.0, -60.0, 70, 8000);
      return { spawn: { lat: s.lat, lon: s.lon, alt: 3000, hdg: 70, speed: 230 }, carrier: c };
    },
    objectives: [
      { kind: 'destroy', tag: 'strikers', label: 'Shoot down every striker' },
      { kind: 'protect', tag: 'carrier', label: 'Keep the carrier afloat' }
    ]
  },
  {
    id: 'glide', title: 'Shuttle Glide Home', aircraft: 'shuttle', noThrust: true,
    brief: 'Coming home from orbit with no engines: 25 km up at Mach 2.5, 110 km out. Bleed off energy with S-turns and land on the Edwards lakebed (gear G, brakes Z). Keep the nose up and the speed above 300 kt until the flare.',
    setup() {
      const LAKE = { lat: 34.93, lon: -117.86 };
      const start = destination(LAKE.lat, LAKE.lon, 225, 110000);
      return { spawn: { lat: start.lat, lon: start.lon, alt: 25000, hdg: 45, speed: 740 }, waypoints: [{ lat: LAKE.lat, lon: LAKE.lon, label: 'Edwards lakebed' }] };
    },
    objectives: [
      { kind: 'reach', wp: 0, radius: 20000, label: 'Reach the Edwards area' },
      { kind: 'land', wp: 0, radius: 9000, label: 'Land on the lakebed and stop' }
    ]
  },
  {
    id: 'shuttle', title: 'Heavy Shuttle: New York to Boston', aircraft: 'atlas',
    brief: 'Climbing out of JFK in the Atlas Heavy. Climb through 3,000 m, then fly to Boston Logan and land (gear G, flaps K, brakes Z). Time warp with T.',
    setup() {
      return {
        spawn: { lat: 40.67, lon: -73.70, alt: 900, hdg: 45, speed: 125 },
        waypoints: [{ lat: 42.3656, lon: -71.0096, label: 'Boston Logan' }]
      };
    },
    objectives: [
      { kind: 'climb', alt: 3000, label: 'Climb through 3,000 m' },
      { kind: 'reach', wp: 0, radius: 25000, label: 'Fly to the Boston area' },
      { kind: 'land', wp: 0, radius: 4500, label: 'Land at Logan and stop' }
    ]
  }
];

export class MissionRunner {
  constructor(world) {
    this.world = world;
    this.mission = null;
    this.objectives = [];
    this.result = null;
    this.timeLeft = null;
    this.waypoints = [];
    world.on((type, d) => this.onEvent(type, d));
  }

  start(def, player, opts = {}) {
    const w = this.world;
    w.clear();
    this.mission = def;
    this.result = null;
    this.kills = 0;
    let setup = {};
    if (def.free) {
      const loc = opts.location || LOCATIONS[0];
      setup = { spawn: { lat: loc.lat, lon: loc.lon, alt: loc.alt, hdg: loc.hdg, speed: { atlas: 140, x57: 65, shuttle: 160 }[player.id] ?? (player.id === 'halcyon' && loc.alt > 20000 ? 1200 : 220) } };
      if (opts.carrierStart) {
        const c = w.spawnGround('carrier', 'blue', loc.lat, loc.lon, loc.hdg, { tag: 'carrier' });
        setup = { spawn: { deck: onCatapult(w, c) }, carrier: c };
      }
    } else setup = def.setup(w);
    this.setup = setup;
    this.waypoints = (setup.waypoints || []).map((wp) => ({ ...wp, pos: toECEF(wp.lat, wp.lon, wp.alt || 0) }));
    this.objectives = (def.objectives || []).map((o) => ({ ...o, done: false, failed: false }));
    this.timeLeft = def.time ?? null;
    this.spawnPlayer(player);
  }

  spawnPlayer(player) {
    const sp = this.setup.spawn;
    player.noThrust = !!this.mission.noThrust;
    if (sp.deck) {
      const c = sp.deck.carrier;
      this.world.placeGround(c, 0);
      const pos = sp.deck.local.clone().add(new THREE.Vector3(0, 20 + player.spec.gearHeight + 0.05, 0)).applyQuaternion(c.obj.quaternion).add(c.pos);
      const g = fromECEF(pos);
      player.place(g.lat, g.lon, g.h, c.hdg, c.speed);
      player.vel.copy(c.vel);
      player.gearDown = true;
      player.controls.throttle = 0; // idle on the catapult until launch (L)
      player.hook = false;
    } else {
      player.place(sp.lat, sp.lon, sp.alt, sp.hdg, sp.speed);
      player.gearDown = false;
      player.controls.throttle = player.id === 'atlas' ? 0.75 : 0.7;
      player.flaps = false;
    }
  }

  onEvent(type, d) {
    if (type === 'destroyed' && d.unit.side === 'red') this.kills++;
  }

  current() {
    return this.objectives.find((o) => !o.done && !o.optional && !o.failed) || null;
  }

  update(dt, player, surf) {
    if (!this.mission || this.mission.free || this.result || player.crashed) return;
    const w = this.world;
    if (this.timeLeft !== null && !this.result) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) { this.timeLeft = 0; this.result = { win: false, text: 'Out of time' }; }
    }
    const cur = this.current();
    for (const o of this.objectives) o.current = o === cur;
    for (const o of this.objectives) {
      if (o.done || o.failed) continue;
      const tagged = w.units.filter((u) => u.tag === o.tag);
      if (o.kind === 'destroy') {
        const alive = tagged.filter((u) => u.alive).length;
        o.progress = `${tagged.length - alive}/${tagged.length}`;
        if (tagged.length && alive === 0) o.done = true;
      } else if (o.kind === 'protect') {
        const alive = tagged.filter((u) => u.alive).length;
        o.progress = `${alive} left`;
        if (alive === 0) o.failed = true;
      } else if (o.kind === 'climb' && o === cur) {
        if (player.info.agl > o.alt || player.info.alt > o.alt) o.done = true;
      } else if (o.kind === 'distance' && o === cur) {
        const t = tagged[0];
        if (t && t.pos.distanceTo(player.pos) > o.dist) o.done = true;
      } else if (o.kind === 'gate' && o === cur) {
        const wp=this.waypoints[o.wp];
        const dist=player.pos.distanceTo(wp.pos);
        o.progress=(dist/1000).toFixed(1)+' km';
        // Cross the gate plane within the disc, even if a time-warp step straddles it.
        const delta=player.pos.clone().sub(wp.pos);
        const next=destination(wp.lat, wp.lon, wp.hdg, 100);
        const normal=toECEF(next.lat,next.lon,wp.alt).sub(wp.pos).normalize();
        const along=delta.dot(normal);
        if (o.last && o.last.dot(normal)*along <= 0) {
          const f=o.last.dot(normal)/(o.last.dot(normal)-along || 1);
          if (o.last.lerp(delta,f).length() <= o.radius) o.done=true;
        } else if (dist < o.radius && Math.abs(along)<1) o.done=true;
        o.last=delta;
      } else if (o.kind === 'reach' && (o === cur || o.optional)) {
        const wp = this.waypoints[o.wp];
        const d = distance(player.info.lat, player.info.lon, wp.lat, wp.lon);
        o.progress = `${(d / 1000).toFixed(0)} km`;
        if (d < o.radius && (!o.minAlt || player.info.alt > o.minAlt)) o.done = true;
      } else if (o.kind === 'land' && (o === cur || o.optional)) {
        const rel = player.vel.clone();
        if (surf && surf.vel) rel.sub(surf.vel);
        if (player.onGround && rel.length() < 6) {
          if (o.carrier && surf && surf.carrier) o.done = true;
          if (o.wp !== undefined) {
            const wp = this.waypoints[o.wp];
            if (distance(player.info.lat, player.info.lon, wp.lat, wp.lon) < o.radius) o.done = true;
          }
        }
      }
    }
    if (!this.result) {
      // A protection objective stays live until the active objectives finish.
      const active=this.objectives.filter(o=>!o.optional && o.kind!=='protect');
      if (active.length && active.every(o=>o.done)) {
        for (const o of this.objectives) if (o.kind==='protect' && !o.failed) o.done=true;
      }
      const failed = this.objectives.find((o) => o.failed && !o.optional);
      if (failed) this.result = { win: false, text: `${failed.label}: failed` };
      else if (this.objectives.filter((o) => !o.optional).every((o) => o.done)) {
        this.result = { win: true, text: this.mission.circuit ? 'All gates cleared.' : 'All required objectives complete.' };
      }
    }
  }

  // the waypoint for the HUD: the current reach/land objective's, else the first
  waypoint() {
    const cur = this.current();
    if (cur && cur.wp !== undefined) return this.waypoints[cur.wp];
    return this.waypoints.find((w, i) => !this.objectives.some((o) => o.wp === i && o.done)) || null;
  }
}
