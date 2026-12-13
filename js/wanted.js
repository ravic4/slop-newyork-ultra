// ULTRA: the wanted level. Hit cars and people with the taxi and the city comes after you, a star at a time:
//   1-2 stars  NYPD cruisers chase you through the street grid and try to box you in (stop near one: BUSTED)
//   3 stars    a police helicopter joins, its searchlight on you
//   4 stars    more cruisers, and the helicopter's gunner opens fire
//   5 stars    the Army: tanks roll down the avenues, shoving traffic aside, and shell you
// Stay out of sight long enough and the stars fall away. Wreck the taxi and you're WASTED.
// Units follow the road network (A* over its intersections) and only drive straight at you up close.

import * as THREE from 'three/webgpu';
import { BODY_SPECS, buildCarGeometry, createLoftedCarMaterial, carStyleCode, buildLightbarGeometry, createLightbarMaterial } from './cars.js';
import {
  buildHelicopterBodyGeometry,
  buildHelicopterMainRotorGeometry,
  buildHelicopterTailRotorGeometry,
  createLoftedHelicopterMaterial
} from './helicopter.js';
import { vehicleContact, resolveVehicleContact, sweptVehicleContact } from './vehicle-physics.js';
import { addDent, dentDepth, emitSmoke, WRECK_DAMAGE } from './damage.js';

// Heat needed for each star, and what each star sends
const STAR_HEAT = [0, 2, 6, 12, 20, 32];
const MAX_HEAT = 45;
const COPS_AT = [0, 2, 3, 4, 6, 7];
const HELIS_AT = [0, 0, 0, 1, 1, 2];
const TANKS_AT = [0, 0, 0, 0, 0, 2];
const MAX_COPS = 8;
const LOSE_AFTER = 10; // s unseen before a star goes
const SEEN_COP = 55; // m: a cruiser this close sees you
const SEEN_HELI = 110; // m (horizontal): the helicopter's searchlight
const DESPAWN = 340; // m

const COP = { maxSpeed: 31, accel: 8, brake: 11, halfW: 0.88, halfL: 2.2, mass: 1800, hp: 1 };
const TANK = { maxSpeed: 13, accel: 3, brake: 6, halfW: 1.85, halfL: 4.6, mass: 60000, hp: 6 };

const heading = (dx, dz) => Math.atan2(dx, dz);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createWantedSystem({ scene, trafficSystem, controllerManager, audioSystem, camera }) {
  const group = new THREE.Group();
  group.name = 'WantedUnits';
  scene.add(group);
  const network = trafficSystem.network;

  // -------------------------------------------------------------------------------------------------------------
  // Road graph for routing: live edges both ways (the police ignore one-way streets)
  const adj = new Map();
  const graphNodes = [];
  for (const e of network.edges) {
    if (e.live === false) continue;
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
      if (!adj.has(a)) { adj.set(a, []); graphNodes.push(a); }
      adj.get(a).push(b);
    }
  }
  const cellSize = 60;
  const cells = new Map();
  for (const n of graphNodes) {
    const k = Math.floor(n.x / cellSize) + ',' + Math.floor(n.z / cellSize);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(n);
  }
  function nearestNode(x, z) {
    const cx = Math.floor(x / cellSize), cz = Math.floor(z / cellSize);
    let best = null, bd = Infinity;
    for (let r = 0; r < 4 && !best; r++) {
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const list = cells.get((cx + i) + ',' + (cz + j));
        if (!list) continue;
        for (const n of list) {
          const d = (n.x - x) ** 2 + (n.z - z) ** 2;
          if (d < bd) { bd = d; best = n; }
        }
      }
    }
    return best;
  }
  // A* from node a to node b (at most `limit` expansions); returns the list of nodes after a, or null
  function route(a, b, limit = 4000) {
    if (!a || !b) return null;
    if (a === b) return [b];
    const g = new Map([[a, 0]]);
    const from = new Map();
    const open = [[Math.hypot(a.x - b.x, a.z - b.z), a]];
    const closed = new Set();
    let n = 0;
    while (open.length && n++ < limit) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
      const [, cur] = open[bi];
      open[bi] = open[open.length - 1]; open.pop();
      if (cur === b) {
        const path = [];
        for (let c = b; c !== a; c = from.get(c)) path.push(c);
        return path.reverse();
      }
      if (closed.has(cur)) continue;
      closed.add(cur);
      const gc = g.get(cur);
      for (const nb of adj.get(cur) || []) {
        if (closed.has(nb)) continue;
        const ng = gc + Math.hypot(nb.x - cur.x, nb.z - cur.z);
        if (ng < (g.get(nb) ?? Infinity)) {
          g.set(nb, ng);
          from.set(nb, cur);
          open.push([ng + Math.hypot(nb.x - b.x, nb.z - b.z), nb]);
        }
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Meshes. Cruisers: the traffic's own lofted NYPD sedan (livery 1) and its flashing light bar, instanced.
  const sedan = BODY_SPECS.sedan;
  const copGeo = buildCarGeometry(sedan, true);
  copGeo.setAttribute('paintColor', new THREE.InstancedBufferAttribute(new Float32Array(MAX_COPS * 3), 3));
  copGeo.setAttribute('carState', new THREE.InstancedBufferAttribute(new Float32Array(MAX_COPS * 4), 4));
  copGeo.setAttribute('carDentA', new THREE.InstancedBufferAttribute(new Float32Array(MAX_COPS * 4), 4));
  copGeo.setAttribute('carDentB', new THREE.InstancedBufferAttribute(new Float32Array(MAX_COPS * 4), 4));
  const copMesh = new THREE.InstancedMesh(copGeo, createLoftedCarMaterial(sedan), MAX_COPS);
  copMesh.count = 0;
  copMesh.frustumCulled = false;
  copMesh.castShadow = true;
  copMesh.receiveShadow = true;
  const style = carStyleCode({ livery: 1, metallic: 0, trim: 2, wheel: 3 });
  const paint = copGeo.attributes.paintColor.array, state = copGeo.attributes.carState.array;
  const white = new THREE.Color(0xf6f9fc);
  for (let i = 0; i < MAX_COPS; i++) {
    paint.set([white.r, white.g, white.b], i * 3);
    state.set([0, 0, 0, style], i * 4);
  }
  const barMesh = new THREE.InstancedMesh(buildLightbarGeometry(sedan), createLightbarMaterial(), MAX_COPS);
  barMesh.count = 0;
  barMesh.frustumCulled = false;
  group.add(copMesh, barMesh);
  const copLights = [0xff1828, 0x2a5bff].map((c) => {
    const l = new THREE.PointLight(c, 0, 16, 1.4);
    group.add(l);
    return l;
  });

  // Helicopters: the city's lofted helicopter, and a searchlight
  const heliMat = createLoftedHelicopterMaterial();
  const heliBodyGeo = buildHelicopterBodyGeometry();
  const heliRotorGeo = buildHelicopterMainRotorGeometry();
  const heliTailGeo = buildHelicopterTailRotorGeometry();
  function makeHeli() {
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    root.add(tilt);
    const body = new THREE.Mesh(heliBodyGeo, heliMat);
    body.castShadow = true;
    tilt.add(body);
    const rotor = new THREE.Group();
    rotor.position.set(0, 2.66, -0.35);
    rotor.add(new THREE.Mesh(heliRotorGeo, heliMat));
    tilt.add(rotor);
    const tail = new THREE.Group();
    tail.position.set(0.18, 2.02, -5.62);
    tail.add(new THREE.Mesh(heliTailGeo, heliMat));
    tilt.add(tail);
    const spot = new THREE.SpotLight(0xf2f6ff, 0, 260, 0.16, 0.5, 1.1);
    spot.position.set(0, -0.4, 2.2);
    tilt.add(spot, spot.target);
    const beam = new THREE.Mesh(
      new THREE.ConeGeometry(1, 1, 24, 1, true).translate(0, -0.5, 0).rotateX(Math.PI),
      new THREE.MeshBasicNodeMaterial({ color: 0xdfe8ff, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })
    );
    beam.frustumCulled = false;
    group.add(beam);
    group.add(root);
    return { root, tilt, rotor, tail, spot, beam };
  }

  // Tanks: an olive main battle tank, made here (hull, skirts, tracks, road wheels, turret, gun)
  const olive = new THREE.MeshStandardNodeMaterial({ color: 0x4b5232, roughness: 0.82, metalness: 0.15 });
  const dark = new THREE.MeshStandardNodeMaterial({ color: 0x1d1e1a, roughness: 0.9, metalness: 0.2 });
  const steel = new THREE.MeshStandardNodeMaterial({ color: 0x3a3d33, roughness: 0.6, metalness: 0.5 });
  function profile(points, depth) {
    const sh = new THREE.Shape();
    points.forEach(([z, y], i) => (i ? sh.lineTo(z, y) : sh.moveTo(z, y)));
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 1 });
    g.translate(0, 0, -depth / 2);
    g.rotateY(-Math.PI / 2); // shape z -> world z, extrusion -> x
    return g;
  }
  const hullGeo = profile([[-4.3, 0.55], [3.6, 0.55], [4.6, 1.15], [4.0, 1.75], [-4.2, 1.75], [-4.5, 1.2]], 3.1);
  const skirtGeo = new THREE.BoxGeometry(0.08, 0.75, 8.4);
  const trackGeo = new THREE.BoxGeometry(0.62, 0.95, 8.8);
  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.5, 18).rotateZ(Math.PI / 2);
  const turretGeo = profile([[-2.6, 0], [1.4, 0], [2.5, 0.35], [1.9, 0.9], [-2.4, 0.9], [-2.9, 0.4]], 2.9);
  const barrelGeo = new THREE.CylinderGeometry(0.09, 0.12, 5.6, 14).rotateX(Math.PI / 2).translate(0, 0, 2.8);
  const sleeveGeo = new THREE.CylinderGeometry(0.2, 0.2, 1.0, 14).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const brakeGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.4, 12).rotateX(Math.PI / 2).translate(0, 0, 5.5);
  const hatchGeo = new THREE.CylinderGeometry(0.42, 0.45, 0.22, 16);
  function makeTank() {
    const root = new THREE.Group();
    const hull = new THREE.Mesh(hullGeo, olive);
    hull.castShadow = hull.receiveShadow = true;
    root.add(hull);
    for (const s of [-1, 1]) {
      const track = new THREE.Mesh(trackGeo, dark);
      track.position.set(s * 1.55, 0.5, 0);
      track.castShadow = true;
      root.add(track);
      const skirt = new THREE.Mesh(skirtGeo, olive);
      skirt.position.set(s * 1.9, 1.15, 0.1);
      root.add(skirt);
      for (let k = 0; k < 7; k++) {
        const w = new THREE.Mesh(wheelGeo, steel);
        w.position.set(s * 1.55, 0.42, -3.3 + k * 1.1);
        root.add(w);
      }
    }
    const turret = new THREE.Group();
    turret.position.set(0, 1.75, -0.4);
    const tb = new THREE.Mesh(turretGeo, olive);
    tb.castShadow = true;
    turret.add(tb);
    const hatch = new THREE.Mesh(hatchGeo, olive);
    hatch.position.set(0.6, 1.0, -0.9);
    turret.add(hatch);
    const gun = new THREE.Group();
    gun.position.set(0, 0.45, 2.3);
    gun.add(new THREE.Mesh(sleeveGeo, olive), new THREE.Mesh(barrelGeo, steel), new THREE.Mesh(brakeGeo, steel));
    turret.add(gun);
    root.add(turret);
    group.add(root);
    return { root, turret, gun };
  }

  // Tracers, shells and blasts
  const glowMat = new THREE.MeshBasicNodeMaterial({ color: 0xffd27a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const tracerGeo = new THREE.BoxGeometry(0.06, 0.06, 3.2);
  const shellGeo = new THREE.SphereGeometry(0.22, 8, 6).scale(1, 1, 3);
  const blastGeo = new THREE.SphereGeometry(1, 20, 12);
  const projectiles = [];
  const blasts = [];
  function boom(x, y, z, size) {
    const mat = new THREE.MeshBasicNodeMaterial({ color: 0xffb04a, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const m = new THREE.Mesh(blastGeo, mat);
    m.position.set(x, y, z);
    m.frustumCulled = false;
    group.add(m);
    const light = new THREE.PointLight(0xff9a3c, 40 * size, 30 * size, 1.6);
    light.position.set(x, y + 1, z);
    group.add(light);
    blasts.push({ m, mat, light, age: 0, life: 0.7, size });
    for (let i = 0; i < 18 * size; i++) emitSmoke(x + (Math.random() - 0.5) * 3 * size, y + Math.random() * 2, z + (Math.random() - 0.5) * 3 * size, 0.9);
    trafficSystem.sparks?.(x, y, z, 0, 1, 18 * size);
    sound(x, y, z, Math.min(1, 0.7 + size * 0.3));
  }
  function sound(x, y, z, severity) {
    const a = audioSystem;
    if (!a || !a.ready || !a.enabled || a.context?.state !== 'running') return;
    try { a.emit('crash', { id: group, x, y, z, seed: Math.floor(Math.random() * 1e6) }, { severity, intensity: severity, priority: true }); } catch { /* audio is best-effort */ }
  }

  // -------------------------------------------------------------------------------------------------------------
  // State
  let heat = 0;
  let stars = 0;
  let unseen = 0;
  let clock = 0;
  let cooldown = 0; // after BUSTED / WASTED, a moment of peace
  let bustTimer = 0;
  let outcome = null; // { text, time }
  const units = []; // cruisers and tanks
  const helis = [];
  const audioList = trafficSystem.audioExtra || [];
  const contactA = {}, contactB = {}, hit = {};

  // HUD
  const hud = document.createElement('div');
  hud.id = 'wanted-hud';
  Object.assign(hud.style, {
    position: 'fixed', top: '64px', right: '18px', zIndex: 30, font: '700 30px/1 system-ui, sans-serif',
    letterSpacing: '3px', textShadow: '0 2px 6px rgba(0,0,0,.8)', pointerEvents: 'none', userSelect: 'none'
  });
  document.body.appendChild(hud);
  const banner = document.createElement('div');
  Object.assign(banner.style, {
    position: 'fixed', left: 0, right: 0, top: '38%', textAlign: 'center', zIndex: 31, pointerEvents: 'none',
    font: '900 84px/1 system-ui, sans-serif', letterSpacing: '6px', color: '#e8e8e8', textShadow: '0 4px 18px #000',
    opacity: 0, transition: 'opacity .4s'
  });
  document.body.appendChild(banner);
  function drawHud() {
    const flash = unseen > 1.5 && Math.floor(clock * 3) % 2 === 0;
    let h = '';
    for (let i = 1; i <= 5; i++) {
      const on = i <= stars;
      h += `<span style="color:${on ? (flash ? '#7a6a2a' : '#ffd23f') : 'rgba(255,255,255,.18)'}">★</span>`;
    }
    hud.innerHTML = stars || heat > 0 ? h : '';
  }
  function show(text, color) {
    banner.textContent = text;
    banner.style.color = color;
    banner.style.opacity = 1;
    outcome = { time: clock };
  }

  // -------------------------------------------------------------------------------------------------------------
  // Crimes
  function crime(e) {
    if (cooldown > 0) return;
    const pe = controllerManager.getActiveEntity();
    if (!pe || pe.type === 'helicopter') return;
    const mine = e.a === pe || e.b === pe;
    const other = e.a === pe ? e.b : e.a;
    if (!mine || e.speed < 3) return;
    if (units.includes(other)) {
      heat += 2.5; // ramming the police
    } else if (e.kind === 'pedestrian') {
      heat += 3;
    } else {
      heat += other && other.isPolice ? 4 : 1 + Math.min(1.5, (e.speed - 3) / 10);
    }
    heat = Math.min(MAX_HEAT, heat);
    unseen = 0;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Spawning
  function spawnPoint(px, pz, min, max) {
    const fx = -Math.sin(camera.rotation.y), fz = -Math.cos(camera.rotation.y);
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    let best = null, bestScore = -Infinity;
    for (let tries = 0; tries < 60; tries++) {
      const a = Math.random() * Math.PI * 2, r = min + Math.random() * (max - min);
      const n = nearestNode(px + Math.sin(a) * r, pz + Math.cos(a) * r);
      if (!n) continue;
      const d = Math.hypot(n.x - px, n.z - pz);
      if (d < min * 0.8 || d > max * 1.3) continue;
      const behind = -((n.x - px) * dir.x + (n.z - pz) * dir.z) / d; // 1 = right behind the camera
      const score = behind + Math.random() * 0.3;
      if (score > bestScore) { bestScore = score; best = n; }
      void fx; void fz;
    }
    return best;
  }
  function spawnGround(kind, px, pz) {
    const n = spawnPoint(px, pz, kind === 'tank' ? 160 : 110, kind === 'tank' ? 260 : 190);
    if (!n) return;
    const spec = kind === 'tank' ? TANK : COP;
    const u = {
      kind, spec, active: true, x: n.x, z: n.z, y: 0, prevX: n.x, prevZ: n.z,
      heading: heading(px - n.x, pz - n.z), speed: 0, sx: 0, sz: 0, vx: 0, vz: 0, angularVel: 0,
      halfW: spec.halfW, halfL: spec.halfL, mass: spec.mass, crush: kind === 'tank' ? 3 : 1, hp: spec.hp,
      path: null, wp: 0, repath: 0, stuck: 0, reverse: 0, wrecked: 0, fire: 3 + Math.random() * 2,
      moverKind: kind === 'tank' ? 'bus' : 'sedan', engine: kind === 'tank' ? 'bus' : 'sedan', siren: kind === 'cop',
      gain: kind === 'tank' ? 1.4 : 1, slot: -1, mesh: kind === 'tank' ? makeTank() : null
    };
    units.push(u);
    audioList.push(u);
  }
  function spawnHeli(px, pz) {
    const a = Math.random() * Math.PI * 2;
    const h = {
      kind: 'heli', active: true, x: px + Math.sin(a) * 260, z: pz + Math.cos(a) * 260, y: 120, heading: 0, speed: 0,
      vx: 0, vz: 0, orbit: Math.random() * Math.PI * 2, gun: 4, burst: 0, mesh: makeHeli(),
      engine: 'helicopter', siren: false, gain: 0.6
    };
    helis.push(h);
    audioList.push(h);
  }
  function removeUnit(list, u) {
    const i = list.indexOf(u);
    if (i >= 0) list.splice(i, 1);
    const j = audioList.indexOf(u);
    if (j >= 0) audioList.splice(j, 1);
    if (u.mesh) {
      group.remove(u.mesh.root);
      if (u.mesh.beam) group.remove(u.mesh.beam);
    }
  }
  function clearAll() {
    while (units.length) removeUnit(units, units[0]);
    while (helis.length) removeUnit(helis, helis[0]);
    for (const p of projectiles) group.remove(p.m);
    projectiles.length = 0;
    heat = 0; stars = 0; unseen = 0; bustTimer = 0;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Driving: follow the A* route node to node; straight at the player once close
  function drive(u, dt, pe, pv) {
    const s = u.spec;
    const px = pe.position.x, pz = pe.position.z;
    const dist = Math.hypot(px - u.x, pz - u.z);
    let tx, tz, target;
    if (u.wrecked > 0) {
      target = 0; tx = u.x + Math.sin(u.heading); tz = u.z + Math.cos(u.heading);
    } else if (dist < (u.kind === 'tank' ? 25 : 38)) {
      // close in: lead the player a little, aim to ram (tanks keep a little distance and shoot)
      const ps = Math.hypot(pv.x, pv.z);
      const lead = u.kind === 'tank' ? 0 : Math.min(stars >= 3 ? 1.2 : 1.8, dist / 25);
      tx = px + pv.x * lead; tz = pz + pv.z * lead;
      if (u.kind === 'tank') target = dist > 18 ? 6 : 0;
      else if (ps < 4) target = Math.max(0, (dist - 5.5) * 0.7); // you've stopped: pull up alongside and arrest
      else target = Math.min(s.maxSpeed, ps + (stars >= 3 ? 4 + dist * 0.4 : Math.min(6, 1 + dist * 0.3))); // 1-2 stars: cut you off; 3+: ram
      u.path = null;
    } else {
      u.repath -= dt;
      if (!u.path || u.repath <= 0 || u.wp >= u.path.length) {
        u.path = route(nearestNode(u.x, u.z), nearestNode(px, pz));
        u.wp = 0;
        u.repath = 1.2 + Math.random() * 0.6;
        // skip a first node that's behind us
        if (u.path && u.path.length > 1) {
          const n0 = u.path[0], n1 = u.path[1];
          if ((n0.x - u.x) * (n1.x - n0.x) + (n0.z - u.z) * (n1.z - n0.z) < 0 && Math.hypot(n0.x - u.x, n0.z - u.z) < 25) u.wp = 1;
        }
      }
      const path = u.path;
      if (!path || !path.length) {
        tx = px; tz = pz; target = s.maxSpeed * 0.5;
      } else {
        let n = path[u.wp];
        while (u.wp < path.length - 1 && Math.hypot(n.x - u.x, n.z - u.z) < 9) n = path[++u.wp];
        tx = n.x; tz = n.z;
        const d = Math.hypot(n.x - u.x, n.z - u.z);
        const next = path[u.wp + 1];
        let corner = s.maxSpeed;
        if (next) {
          const a1 = heading(n.x - u.x, n.z - u.z), a2 = heading(next.x - n.x, next.z - n.z);
          const turn = Math.abs(wrap(a2 - a1));
          corner = turn > 1.0 ? 9 : turn > 0.4 ? 15 : s.maxSpeed;
        }
        target = Math.min(s.maxSpeed, Math.sqrt(corner * corner + 2 * s.brake * 0.6 * Math.max(0, d - 6)));
      }
    }
    // a cruiser coming up on a stopped taxi brakes in time to pull up beside it, not plough into it
    if (u.kind === 'cop' && stars < 3 && Math.hypot(pv.x, pv.z) < 4) target = Math.min(target, Math.sqrt(2 * s.brake * 0.7 * Math.max(0, dist - 6)));
    // steer (kinematic: the turn rate a car can hold at this speed)
    const want = heading(tx - u.x, tz - u.z);
    let err = wrap(want - u.heading);
    if (u.reverse > 0) {
      u.reverse -= dt;
      target = -6;
      err = -err;
    }
    const maxTurn = Math.min(u.kind === 'tank' ? 0.9 : 2.4, (u.kind === 'tank' ? 4 : 9.5) / Math.max(3, Math.abs(u.speed)));
    const turn = Math.max(-maxTurn, Math.min(maxTurn, err * 3)) * Math.sign(u.speed || 1);
    if (u.kind === 'tank' || Math.abs(u.speed) > 0.5) u.heading = wrap(u.heading + turn * dt);
    if (Math.abs(err) > 1.4 && u.kind !== 'tank') target = Math.min(target, 8);
    const dv = target - u.speed;
    u.speed += Math.max(-s.brake * dt, Math.min(s.accel * dt, dv));
    // stuck? back up a moment
    if (u.wrecked <= 0 && target > 4 && Math.abs(u.speed) < 1.2) {
      u.stuck += dt;
      if (u.stuck > 2.5) { u.reverse = 1.4; u.stuck = 0; }
    } else u.stuck = 0;
    // integrate, with sideways slip from knocks decaying
    const sn = Math.sin(u.heading), cs = Math.cos(u.heading);
    const k = Math.exp(-3.5 * dt);
    u.sx *= k; u.sz *= k;
    u.angularVel *= Math.exp(-4 * dt);
    u.heading = wrap(u.heading + u.angularVel * dt);
    u.vx = sn * u.speed + u.sx;
    u.vz = cs * u.speed + u.sz;
    u.prevX = u.x; u.prevZ = u.z;
    u.x += u.vx * dt;
    u.z += u.vz * dt;
  }
  function settle(u) {
    // after contacts changed vx, vz: split back into speed along the heading and slip
    const sn = Math.sin(u.heading), cs = Math.cos(u.heading);
    u.speed = u.vx * sn + u.vz * cs;
    u.sx = u.vx - sn * u.speed;
    u.sz = u.vz - cs * u.speed;
  }
  function body(o, x, z, px, pz, hd, hw, hl, mass, vx, vz, av) {
    o.x = x; o.z = z; o.prevX = px; o.prevZ = pz;
    o.sin = Math.sin(hd); o.cos = Math.cos(hd);
    o.halfW = hw; o.halfL = hl; o.mass = mass; o.vx = vx; o.vz = vz; o.angularVel = av;
    return o;
  }

  // Player vs unit (cars only: on foot, they stop short and arrest you)
  function hitPlayer(u, pe) {
    if (pe.type !== 'car' && pe.type !== 'cyclist') return 0;
    const hd = pe.heading || 0;
    const sn = Math.sin(hd), cs = Math.cos(hd);
    const pm = pe.type === 'car' ? 1700 : 95;
    const a = body(contactA, pe.position.x, pe.position.z, pe.prevX ?? pe.position.x, pe.prevZ ?? pe.position.z, hd,
      pe.type === 'car' ? 0.86 : 0.35, pe.type === 'car' ? 2.18 : 0.9, pm,
      sn * (pe.speed || 0) + (pe.vx || 0), cs * (pe.speed || 0) + (pe.vz || 0), pe.angularVel || 0);
    const b = body(contactB, u.x, u.z, u.prevX, u.prevZ, u.heading, u.halfW, u.halfL, u.mass, u.vx, u.vz, u.angularVel);
    if (!sweptVehicleContact(a, b, hit) && !vehicleContact(a, b, hit)) return -1;
    const speed = resolveVehicleContact(a, b, hit);
    const share = b.mass / (a.mass + b.mass);
    pe.position.x = hit.ax + hit.nx * hit.depth * share;
    pe.position.z = hit.az + hit.nz * hit.depth * share;
    u.x = hit.bx - hit.nx * hit.depth * (1 - share);
    u.z = hit.bz - hit.nz * hit.depth * (1 - share);
    if (pe.mesh) pe.mesh.position.copy(pe.position);
    if (speed <= 0) return 0;
    pe.speed = a.vx * sn + a.vz * cs;
    if (pe.type === 'car') {
      pe.vx = a.vx - sn * pe.speed;
      pe.vz = a.vz - cs * pe.speed;
      pe.angularVel = a.angularVel;
      const kick = Math.min(12, hit.impulse / a.mass);
      pe.pitchVel = (pe.pitchVel || 0) + (hit.nx * sn + hit.nz * cs) * kick * 0.16;
      pe.rollVel = (pe.rollVel || 0) - (hit.nx * cs - hit.nz * sn) * kick * 0.2;
      pe.heaveVel = (pe.heaveVel || 0) + Math.min(0.7, kick * 0.06);
      if (pe.dmg && clock - (u.lastDent ?? -9) > 1.2) u.lastDent = clock, addDent(pe.dmg, hit.x, 0.62, hit.z, pe.position.x, pe.position.z, hd, dentDepth(speed, pm, u.mass) * (u.kind === 'tank' ? 2 : 0.35), 0.86, 2.2);
    }
    u.vx = b.vx; u.vz = b.vz; u.angularVel = b.angularVel;
    settle(u);
    if (u.kind === 'cop' && speed > 6) {
      u.hp -= (speed - 6) / 14;
      if (u.hp <= 0 && u.wrecked <= 0) { u.wrecked = 25; heat = Math.min(MAX_HEAT, heat + 2); }
    }
    if (speed > 2.2) trafficSystem.sparks?.(hit.x, 0.58, hit.z, hit.nx, hit.nz, speed);
    sound(hit.x, 0.6, hit.z, Math.min(1, speed / 20));
    return speed;
  }

  // Damage the taxi from a blast at (x, y, z) or a bullet
  function hurt(pe, x, z, depth) {
    if (!pe || pe.type !== 'car' || !pe.dmg) return;
    addDent(pe.dmg, x, 0.7, z, pe.position.x, pe.position.z, pe.heading || 0, depth, 0.86, 2.2);
  }

  // -------------------------------------------------------------------------------------------------------------
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const lastPlayer = { x: 0, z: 0 };

  function update(dt, elapsed) {
    clock += dt;
    const pe = controllerManager.getActiveEntity();
    if (!pe) return;
    const ground = (x, z) => controllerManager.getGroundHeight(x, z, 'car');
    const px = pe.position.x, pz = pe.position.z;
    const pv = { x: (px - lastPlayer.x) / Math.max(dt, 1e-3), z: (pz - lastPlayer.z) / Math.max(dt, 1e-3) };
    if (Math.hypot(pv.x, pv.z) > 80) pv.x = pv.z = 0; // teleports
    lastPlayer.x = px; lastPlayer.z = pz;
    const playerSpeed = Math.hypot(pv.x, pv.z);

    if (cooldown > 0) cooldown -= dt;
    if (outcome && clock - outcome.time > 2.6) { banner.style.opacity = 0; outcome = null; }

    // stars from heat; heat falls away while unseen
    stars = 0;
    for (let i = 5; i >= 1; i--) if (heat >= STAR_HEAT[i]) { stars = i; break; }
    let seen = false;
    for (const u of units) if (u.wrecked <= 0 && Math.hypot(u.x - px, u.z - pz) < SEEN_COP) seen = true;
    for (const h of helis) if (Math.hypot(h.x - px, h.z - pz) < SEEN_HELI) seen = true;
    if (stars > 0) {
      unseen = seen ? 0 : unseen + dt;
      if (unseen > LOSE_AFTER) {
        heat = stars > 1 ? STAR_HEAT[stars - 1] : 0;
        unseen = 0;
      }
    } else if (heat > 0) heat = Math.max(0, heat - dt * 0.15);

    // send / recall units
    const cops = units.filter((u) => u.kind === 'cop');
    const tanks = units.filter((u) => u.kind === 'tank');
    if (cops.length < COPS_AT[stars] && Math.random() < dt * 1.5) spawnGround('cop', px, pz);
    if (tanks.length < TANKS_AT[stars] && Math.random() < dt * 0.5) spawnGround('tank', px, pz);
    if (helis.length < HELIS_AT[stars] && Math.random() < dt * 0.5) spawnHeli(px, pz);
    for (const u of [...units]) {
      const d = Math.hypot(u.x - px, u.z - pz);
      const surplus = (u.kind === 'cop' ? cops.length > COPS_AT[stars] : tanks.length > TANKS_AT[stars]);
      if (d > DESPAWN || (surplus && d > 120) || (u.wrecked > 0 && (u.wrecked -= dt) <= 0 && d > 60)) {
        removeUnit(units, u);
        if (u.kind === 'cop') cops.splice(cops.indexOf(u), 1); else tanks.splice(tanks.indexOf(u), 1);
      }
    }
    for (const h of [...helis]) if (helis.length > HELIS_AT[stars] || Math.hypot(h.x - px, h.z - pz) > 900) {
      if (helis.length > HELIS_AT[stars]) { h.leaving = true; }
      if (Math.hypot(h.x - px, h.z - pz) > 500) removeUnit(helis, h);
    }

    // drive
    for (const u of units) {
      drive(u, dt, pe, pv);
      if (trafficSystem.collideExternal(u)) settle(u);
    }
    // units against each other
    for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
      const a = units[i], b = units[j];
      const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz), min = a.halfL + b.halfL - 0.6;
      if (d < min && d > 1e-3) {
        const push = (min - d) / d, wa = b.mass / (a.mass + b.mass);
        a.x += dx * push * wa; a.z += dz * push * wa;
        b.x -= dx * push * (1 - wa); b.z -= dz * push * (1 - wa);
      }
    }
    // against the player
    let near = false;
    for (const u of units) {
      if (pe.type === 'car' || pe.type === 'cyclist') hitPlayer(u, pe);
      else {
        const dx = u.x - px, dz = u.z - pz, d = Math.hypot(dx, dz);
        if (d < 3.2 && d > 1e-3) { u.x = px + dx / d * 3.2; u.z = pz + dz / d * 3.2; u.speed = 0; }
      }
      if (u.kind === 'cop' && u.wrecked <= 0 && Math.hypot(u.x - px, u.z - pz) < 7.5) near = true;
    }

    // BUSTED: stopped with a cruiser alongside
    if (stars > 0 && near && playerSpeed < 2 && pe.type !== 'helicopter') {
      bustTimer += dt;
      if (bustTimer > 2.2) {
        show('BUSTED', '#5aa8ff');
        clearAll();
        cooldown = 6;
      }
    } else bustTimer = Math.max(0, bustTimer - dt * 2);

    // tanks shoot
    for (const u of units) {
      if (u.kind !== 'tank' || u.wrecked > 0) continue;
      const d = Math.hypot(px - u.x, pz - u.z);
      const aim = heading(px - u.x, pz - u.z) - u.heading;
      const tur = u.mesh.turret;
      tur.rotation.y += Math.max(-1.2 * dt, Math.min(1.2 * dt, wrap(aim - tur.rotation.y)));
      u.fire -= dt;
      if (u.fire <= 0 && d < 240 && d > 12 && Math.abs(wrap(aim - tur.rotation.y)) < 0.08 && pe.type !== 'helicopter') {
        u.fire = 4.5 + Math.random() * 2;
        tur.updateWorldMatrix(true, true);
        const muzzle = new THREE.Vector3(0, 0, 5.8).applyMatrix4(u.mesh.gun.matrixWorld);
        const spread = 0.9 + d * 0.02;
        const tx = px + pv.x * (d / 160) + (Math.random() - 0.5) * spread;
        const tz = pz + pv.z * (d / 160) + (Math.random() - 0.5) * spread;
        const ty = ground(tx, tz) + 0.6;
        const dir = new THREE.Vector3(tx - muzzle.x, ty - muzzle.y, tz - muzzle.z).normalize();
        const m = new THREE.Mesh(shellGeo, glowMat);
        m.position.copy(muzzle);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
        m.frustumCulled = false;
        group.add(m);
        projectiles.push({ kind: 'shell', m, vel: dir.multiplyScalar(160), life: 3 });
        boom(muzzle.x, muzzle.y, muzzle.z, 0.35);
        u.speed -= 1.5;
      }
    }

    // helicopters: circle above, searchlight on the player; the gunner fires in bursts from 4 stars
    for (const h of helis) {
      const orbitR = 55;
      h.orbit += dt * 0.35;
      const goalX = h.leaving ? h.x + Math.sin(h.heading) * 100 : px + Math.cos(h.orbit) * orbitR;
      const goalZ = h.leaving ? h.z + Math.cos(h.heading) * 100 : pz + Math.sin(h.orbit) * orbitR;
      const goalY = ground(px, pz) + 70;
      const dx = goalX - h.x, dz = goalZ - h.z, d = Math.hypot(dx, dz);
      const want = Math.min(34, d * 0.6);
      const ax = (dx / (d || 1)) * want - h.vx, az = (dz / (d || 1)) * want - h.vz;
      const amax = 9 * dt, am = Math.hypot(ax, az);
      h.vx += am > amax ? ax / am * amax : ax;
      h.vz += am > amax ? az / am * amax : az;
      h.x += h.vx * dt; h.z += h.vz * dt;
      h.y += (goalY - h.y) * Math.min(1, dt * 0.6);
      h.speed = Math.hypot(h.vx, h.vz);
      const face = heading(px - h.x, pz - h.z);
      h.heading = wrap(h.heading + wrap(face - h.heading) * Math.min(1, dt * 1.5));
      const m = h.mesh;
      m.root.position.set(h.x, h.y, h.z);
      m.root.rotation.set(0, h.heading, 0);
      // lean into the motion
      const fwd = h.vx * Math.sin(h.heading) + h.vz * Math.cos(h.heading);
      const side = h.vx * Math.cos(h.heading) - h.vz * Math.sin(h.heading);
      m.tilt.rotation.set(Math.min(0.3, fwd * 0.012), 0, Math.max(-0.3, Math.min(0.3, side * 0.012)));
      m.rotor.rotation.y += dt * 40;
      m.tail.rotation.x += dt * 70;
      // searchlight
      const lit = Math.hypot(px - h.x, pz - h.z) < SEEN_HELI;
      m.spot.intensity = lit ? 900 : 0;
      m.spot.target.position.set(0, 0, 0);
      m.root.updateWorldMatrix(true, true);
      m.spot.target.position.copy(m.tilt.worldToLocal(new THREE.Vector3(px, pe.position.y, pz)));
      const src = m.spot.getWorldPosition(new THREE.Vector3());
      const to = new THREE.Vector3(px, pe.position.y, pz).sub(src);
      const len = to.length();
      m.beam.visible = lit;
      m.beam.position.copy(src);
      m.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().normalize());
      m.beam.scale.set(len * 0.12, len, len * 0.12);
      // gunner
      if (stars >= 4 && lit && pe.type !== 'helicopter' && !h.leaving) {
        h.gun -= dt;
        if (h.gun <= 0) { h.burst = 1.4; h.gun = 4 + Math.random() * 2; }
        if (h.burst > 0) {
          h.burst -= dt;
          h.nextShot = (h.nextShot || 0) - dt;
          if (h.nextShot <= 0) {
            h.nextShot = 0.09;
            const from = new THREE.Vector3(0, 0.2, 1.6).applyMatrix4(m.tilt.matrixWorld);
            const tx = px + (Math.random() - 0.5) * 6, tz = pz + (Math.random() - 0.5) * 6;
            const dir = new THREE.Vector3(tx - from.x, pe.position.y + 0.8 - from.y, tz - from.z).normalize();
            const t = new THREE.Mesh(tracerGeo, glowMat);
            t.position.copy(from);
            t.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
            t.frustumCulled = false;
            group.add(t);
            projectiles.push({ kind: 'bullet', m: t, vel: dir.multiplyScalar(420), life: 0.6 });
          }
        }
      }
    }

    // projectiles
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.life -= dt;
      if (p.kind === 'shell') p.vel.y -= 3 * dt;
      _p.copy(p.vel).multiplyScalar(dt);
      const from = p.m.position.clone();
      p.m.position.add(_p);
      const pos = p.m.position;
      const gy = ground(pos.x, pos.z);
      // closest approach to the player along this step
      const seg = _p.clone();
      const toP = new THREE.Vector3(px, pe.position.y + 0.7, pz).sub(from);
      const t = Math.max(0, Math.min(1, toP.dot(seg) / Math.max(1e-6, seg.lengthSq())));
      const closest = from.clone().addScaledVector(seg, t);
      const miss = closest.distanceTo(new THREE.Vector3(px, pe.position.y + 0.7, pz));
      let done = p.life <= 0 || pos.y < gy;
      if (p.kind === 'bullet') {
        if (miss < 1.4) { hurt(pe, closest.x, closest.z, 0.012); trafficSystem.sparks?.(closest.x, closest.y, closest.z, 0, 1, 8); done = true; }
        else if (pos.y < gy) trafficSystem.sparks?.(pos.x, gy + 0.05, pos.z, 0, 1, 5);
      } else if (miss < 2.5 || pos.y < gy) {
        const bx = miss < 2.5 ? closest.x : pos.x, bz = miss < 2.5 ? closest.z : pos.z;
        boom(bx, Math.max(gy, miss < 2.5 ? closest.y : gy), bz, 1.4);
        const d = Math.hypot(px - bx, pz - bz);
        if (d < 9) {
          hurt(pe, bx, bz, 0.16 * (1 - d / 9) + 0.04);
          if (pe.type === 'car') {
            pe.heaveVel = (pe.heaveVel || 0) + 1.2 * (1 - d / 9);
            const k = 10 * (1 - d / 9) / Math.max(d, 1);
            pe.vx = (pe.vx || 0) + (px - bx) * k;
            pe.vz = (pe.vz || 0) + (pz - bz) * k;
          }
        }
        done = true;
      }
      if (done) { group.remove(p.m); projectiles.splice(i, 1); }
    }
    for (let i = blasts.length - 1; i >= 0; i--) {
      const b = blasts[i];
      b.age += dt;
      const t = b.age / b.life;
      b.m.scale.setScalar(b.size * (1 + t * 5));
      b.mat.opacity = Math.max(0, 1 - t);
      b.light.intensity = 40 * b.size * Math.max(0, 1 - t * 1.5);
      if (t >= 1) { group.remove(b.m, b.light); b.mat.dispose(); blasts.splice(i, 1); }
    }

    // WASTED
    if (pe.type === 'car' && pe.dmg && pe.dmg.damage >= WRECK_DAMAGE && stars > 0 && cooldown <= 0) {
      boom(px, ground(px, pz) + 0.8, pz, 2);
      show('WASTED', '#d23a2a');
      clearAll();
      cooldown = 6;
      setTimeout(() => controllerManager.repairCar(), 2500);
    }

    // draw the cruisers (instanced), tanks follow their groups
    let n = 0;
    const night = 0;
    void night;
    let lit = 0;
    const flash = Math.floor(clock * 6) % 2;
    for (const u of units) {
      const y = ground(u.x, u.z);
      if (u.kind === 'tank') {
        u.mesh.root.position.set(u.x, y, u.z);
        u.mesh.root.rotation.set(0, u.heading, 0);
        continue;
      }
      if (n >= MAX_COPS) continue;
      _q.setFromAxisAngle(_up, u.heading);
      _m.compose(_p.set(u.x, y, u.z), _q, _s);
      copMesh.setMatrixAt(n, _m);
      barMesh.setMatrixAt(n, _m);
      state[n * 4] = u.speed < -0.5 || u.wrecked > 0 ? 1 : 0;
      if (u.wrecked > 0) emitSmoke(u.x + Math.sin(u.heading) * 1.6, y + 1.1, u.z + Math.cos(u.heading) * 1.6, 0.8);
      if (lit < 2 && u.wrecked <= 0 && Math.hypot(u.x - px, u.z - pz) < 70) {
        const l = copLights[lit++];
        l.position.set(u.x, y + 1.9, u.z);
        l.intensity = (lit === 1) === !!flash ? 30 : 0;
      }
      n++;
    }
    for (let i = lit; i < 2; i++) copLights[i].intensity = 0;
    copMesh.count = barMesh.count = n;
    if (n) {
      copMesh.instanceMatrix.needsUpdate = true;
      barMesh.instanceMatrix.needsUpdate = true;
      copGeo.attributes.carState.needsUpdate = true;
    }
    trafficSystem.setExternalBodies(units);
    drawHud();
    void elapsed;
  }

  return {
    group,
    update,
    crime,
    clear: clearAll,
    get stars() { return stars; },
    get heat() { return heat; },
    set heat(v) { heat = Math.max(0, Math.min(MAX_HEAT, v)); },
    units,
    helis,
    // for tests
    __px: () => controllerManager.getActiveEntity().position.x,
    __pz: () => controllerManager.getActiveEntity().position.z,
    __dmg: () => controllerManager.getActiveEntity().dmg?.damage ?? 0,
    __pe: () => controllerManager.getActiveEntity()
  };
}
