// Slop Flight & War: the main loop. Everything lives in ECEF metres; each frame the camera becomes the floating
// origin and the scene is drawn relative to it, so precision holds from the deck of a carrier to orbit.

import * as THREE from 'three';
import { R, fromECEF, toECEF, enuFrame, atmosphere } from './geo.js';
import { Globe, IMAGERY, ELEVATION } from './globe.js';
import { Sky } from './sky.js';
import { Effects } from './effects.js';
import { World } from './world.js';
import { Aircraft, AIRCRAFT } from './flight.js';
import { AIRCRAFT_MODELS, animateAircraft } from './aircraft3d.js';
import { HUD } from './hud.js';
import { Audio } from './audio.js';
import { MISSIONS, LOCATIONS, MissionRunner } from './missions.js';
import { Manhattan } from './manhattan.js';

// --- Renderer, scene, camera
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.getElementById('view').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 4e7);
scene.add(camera);

// A sky-and-ground environment for reflections on paint, metal and glass
{
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#2f63b0'); grd.addColorStop(0.45, '#b9d2ec'); grd.addColorStop(0.5, '#e8eef2');
  grd.addColorStop(0.53, '#6f6a5e'); grd.addColorStop(1, '#2e3a2a');
  g.fillStyle = grd; g.fillRect(0, 0, 512, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromEquirectangular(tex).texture;
  scene.environmentIntensity = 0.7;
}
const globe = new Globe(scene, renderer);
const sky = new Sky(scene);
const fx = new Effects(scene);
const audio = new Audio();
const world = new World(scene, globe, fx, audio);
const runner = new MissionRunner(world);
const hud = new HUD(document.getElementById('hud'));
const manhattan = new Manhattan(scene, globe);
document.getElementById('credits').textContent = `Imagery: ${IMAGERY.credit}. Elevation: ${ELEVATION.credit}. Buildings: NYC Open Data. Space Shuttle and X-57 models: NASA 3D Resources (NASA does not endorse this game). Original game: Slop New York by Mr.doob.`;

// --- State
let player = null;
let model = null;
let weapon = 'gun';
let camMode = 'chase';
let timeWarp = 1;
let paused = false;
let target = null;
let lockT = 0;
let locked = false;
let firing = false;
let gunCool = 0;
let missileWarning = false;
let shake = 0;
let currentMission = null;
let currentOpts = {};
const camECEF = new THREE.Vector3();
const camSmooth = { pos: new THREE.Vector3(), init: false };
const orbit = { yaw: 0, pitch: 0.15, dist: 1, dragging: false, lastX: 0, lastY: 0, lookYaw: 0, lookPitch: 0 };
let utc = 15; // sun over the western Atlantic: afternoon in New York

function setAircraft(id) {
  if (model) scene.remove(model);
  player = new Aircraft(id);
  model = AIRCRAFT_MODELS[AIRCRAFT[id].model]();
  model.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  scene.add(model);
  weapon = player.ammo.gun > 0 ? 'gun' : player.ammo.missiles > 0 ? 'missile' : player.ammo.bombs > 0 ? 'bomb' : 'gun';
}

function startMission(def, opts = {}) {
  currentMission = def;
  currentOpts = opts;
  setAircraft(def.aircraft || opts.aircraft || 'kestrel');
  runner.start(def, player, opts);
  target = null; locked = false; lockT = 0; timeWarp = 1; camSmooth.init = false;
  orbit.lookYaw = orbit.lookPitch = 0;
  if (opts.utc !== undefined) utc = opts.utc;
  sky.setTime(utc);
  hud.messages = [];
  hud.say(def.free ? `${player.spec.name}: ${player.spec.role}` : def.title, 5, '#fff');
  if (def.brief && !def.free) hud.say(def.brief, 9, '#dfe');
  document.getElementById('menu').classList.add('hidden');
  audio.start();
}

// --- Ground under a point: the carrier deck if over one, else the terrain
function ground(p) {
  const deck = world.deckAt(p);
  if (deck) return deck;
  const g = fromECEF(p);
  return { height: globe.heightAt(g.lat, g.lon) };
}

// --- Input
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  keys.add(e.code);
  audio.start();
  if (!player) return;
  switch (e.code) {
    case 'KeyG': player.gearDown = !player.gearDown; hud.say(player.gearDown ? 'Gear down' : 'Gear up', 1.5); break;
    case 'KeyK': if (player.spec.flaps) { player.flaps = !player.flaps; hud.say(player.flaps ? 'Flaps down' : 'Flaps up', 1.5); } break;
    case 'KeyH': player.hook = !player.hook; hud.say(player.hook ? 'Hook down' : 'Hook up', 1.5); break;
    case 'KeyL': if (player.onGround) { player.controls.throttle = 1; player.catapult(); hud.say('Catapult!', 2); } break;
    case 'KeyC': camMode = { chase: 'cockpit', cockpit: 'orbit', orbit: 'chase' }[camMode]; orbit.lookYaw = orbit.lookPitch = 0; break;
    case 'KeyV': weapon = { gun: 'missile', missile: 'bomb', bomb: 'gun' }[weapon]; hud.say(`Weapon: ${weapon}`, 1.5); break;
    case 'KeyR': cycleTarget(); break;
    case 'KeyX': if (player.ammo.flares > 0 && !player.crashed) { player.ammo.flares--; world.dropFlares(player, player.pos, player.vel); } break;
    case 'KeyF': fireMissile(); break;
    case 'KeyB': dropBomb(); break;
    case 'KeyT': timeWarp = timeWarp >= 8 ? 1 : timeWarp * 2; hud.say(`Time x${timeWarp}`, 1.5); break;
    case 'KeyP': paused = !paused; break;
    case 'KeyN': utc = (utc + 1) % 24; sky.setTime(utc); hud.say(`${String(utc).padStart(2, '0')}:00 UTC`, 1.5); break;
    case 'KeyM': case 'Escape': toggleMenu(); break;
    case 'Enter': if (player.crashed || runner.result) startMission(currentMission, currentOpts); break;
  }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const view = renderer.domElement;
view.addEventListener('pointerdown', (e) => { orbit.dragging = true; orbit.lastX = e.clientX; orbit.lastY = e.clientY; view.setPointerCapture(e.pointerId); });
view.addEventListener('pointerup', () => { orbit.dragging = false; });
view.addEventListener('pointermove', (e) => {
  if (!orbit.dragging) return;
  const dx = e.clientX - orbit.lastX, dy = e.clientY - orbit.lastY;
  orbit.lastX = e.clientX; orbit.lastY = e.clientY;
  if (camMode === 'cockpit') { orbit.lookYaw -= dx * 0.004; orbit.lookPitch = Math.max(-1.2, Math.min(1.3, orbit.lookPitch - dy * 0.004)); }
  else { orbit.yaw -= dx * 0.005; orbit.pitch = Math.max(-1.3, Math.min(1.4, orbit.pitch + dy * 0.004)); }
});
view.addEventListener('wheel', (e) => { orbit.dist = Math.max(0.3, Math.min(25, orbit.dist * (e.deltaY > 0 ? 1.12 : 0.89))); e.preventDefault(); }, { passive: false });

function axis(neg, pos) {
  return (keys.has(pos[0]) || keys.has(pos[1]) ? 1 : 0) - (keys.has(neg[0]) || keys.has(neg[1]) ? 1 : 0);
}

// Gamepad (standard mapping): left stick pitch/roll, triggers throttle, bumpers rudder, A guns, B missile, X flares
function readGamepad(c) {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const p = pads && [...pads].find(Boolean);
  if (!p) return false;
  const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
  c.roll = dz(p.axes[0]);
  c.pitch = dz(p.axes[1]); // pull back to climb
  c.yaw = (p.buttons[5]?.pressed ? 1 : 0) - (p.buttons[4]?.pressed ? 1 : 0);
  const up = p.buttons[7]?.value || 0, down = p.buttons[6]?.value || 0;
  if (up || down) c.throttle = Math.max(0, Math.min(1, c.throttle + (up - down) * 0.01));
  firing = firing || !!p.buttons[0]?.pressed;
  if (p.buttons[1]?.pressed && !readGamepad.b) fireMissile();
  if (p.buttons[2]?.pressed && !readGamepad.x && player.ammo.flares > 0) { player.ammo.flares--; world.dropFlares(player, player.pos, player.vel); }
  readGamepad.b = p.buttons[1]?.pressed;
  readGamepad.x = p.buttons[2]?.pressed;
  return true;
}

function controls(dt) {
  const c = player.controls;
  // keyboard: W nose down / S nose up (like a stick), A/D roll, Q/E rudder, Shift/Ctrl throttle, Z brakes
  c.pitch = axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);
  c.roll = axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
  c.yaw = axis(['KeyQ', 'Comma'], ['KeyE', 'Period']);
  const thr = axis(['ControlLeft', 'Minus'], ['ShiftLeft', 'Equal']);
  c.throttle = Math.max(0, Math.min(1, c.throttle + thr * dt * 0.5));
  c.brakes = keys.has('KeyZ');
  firing = keys.has('Space') && weapon === 'gun';
  readGamepad(c);
}

// --- Weapons
function enemies() {
  return world.units.filter((u) => u.alive && u.side === 'red');
}

function cycleTarget() {
  const fwd = player.axes().fwd.clone();
  const list = enemies().filter((u) => u.pos.distanceTo(player.pos) < 60000)
    .map((u) => ({ u, ang: fwd.angleTo(u.pos.clone().sub(player.pos)) }))
    .sort((a, b) => a.ang - b.ang);
  if (!list.length) { target = null; hud.say('No targets', 1.5); return; }
  const i = list.findIndex((l) => l.u === target);
  target = list[(i + 1) % list.length].u;
  locked = false; lockT = 0;
}

function fireMissile() {
  if (!player || player.crashed || player.ammo.missiles <= 0) return;
  if (!target || !target.air) { hud.say('Missiles need an air target (R)', 2, '#ffc040'); return; }
  if (!locked) { hud.say('No lock', 1.5, '#ffc040'); return; }
  player.ammo.missiles--;
  const ax = player.axes();
  const side = player.ammo.missiles % 2 ? 1 : -1;
  const from = player.pos.clone().addScaledVector(ax.up, -1.2).addScaledVector(ax.right, side * 2.5);
  world.fireMissile(player, from, player.vel.clone().addScaledVector(ax.fwd, 25), target, 'blue', { burn: 5, thrust: 300, maxG: 35 });
  hud.say('Fox two', 1.5);
}

function dropBomb() {
  if (!player || player.crashed || player.ammo.bombs <= 0) return;
  player.ammo.bombs--;
  const ax = player.axes();
  const guided = target && !target.air ? target : null;
  world.dropBomb(player.pos.clone().addScaledVector(ax.up, -2), player.vel.clone(), 'blue', guided);
  hud.say(guided ? 'Guided bomb away' : 'Bomb away', 1.5);
}

function updateWeapons(dt) {
  gunCool -= dt;
  if (firing && player.ammo.gun > 0 && gunCool <= 0 && !player.crashed) {
    gunCool = 0.05;
    player.ammo.gun--;
    const ax = player.axes();
    world.fireGun(player, player.pos.clone().addScaledVector(ax.fwd, 7).addScaledVector(ax.right, 0.8), ax.fwd.clone(), player.vel, 'blue');
  }
  // lock: an air target inside 25° of the nose and 15 km for 1.2 s
  if (target && target.alive && target.air) {
    const to = target.pos.clone().sub(player.pos);
    const ok = to.length() < 15000 && player.axes().fwd.angleTo(to) < 25 * Math.PI / 180;
    lockT = ok ? lockT + dt : 0;
    locked = lockT > 1.2;
  } else { locked = false; lockT = 0; }
  if (target && !target.alive) target = null;
  missileWarning = world.missiles.some((m) => m.target === player && m.pos.distanceTo(player.pos) < 20000);
}

world.on((type, d) => {
  if (type === 'playerHit' && player && !player.crashed) {
    player.health -= d.dmg;
    shake = Math.min(1, shake + d.dmg / 60);
    audio.play('thud');
    if (player.health <= 0) {
      fx.explosion(player.pos, 1.6);
      audio.play('boom');
      player.crash('Shot down');
    }
  } else if (type === 'destroyed' && d.unit.side === 'red' && (d.cause === player || d.cause === 'bomb')) {
    hud.say(d.unit.air ? 'Splash one!' : `${d.unit.kind} destroyed`, 2.5, '#7dff9e');
  } else if (type === 'carrierHit') {
    hud.say('The carrier is hit!', 3, '#ff5040');
  }
});

// --- Camera
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m4 = new THREE.Matrix4();
function placeCamera(dt) {
  const ax = player.axes();
  const geo = fromECEF(player.pos);
  const { up } = enuFrame(geo.lat, geo.lon);
  if (camMode === 'cockpit') {
    const off = new THREE.Vector3(...player.spec.cockpit).applyQuaternion(player.quat);
    camECEF.copy(player.pos).add(off);
    _q.copy(player.quat).multiply(new THREE.Quaternion().setFromEuler(_e.set(orbit.lookPitch, orbit.lookYaw, 0, 'YXZ')));
    camera.quaternion.copy(_q);
    model.visible = false;
  } else {
    model.visible = true;
    const dist = player.spec.camDist * orbit.dist;
    let want;
    if (camMode === 'chase') {
      // behind along the flight path, a little above, horizon-stable
      const dir = player.vel.lengthSq() > 25 ? player.vel.clone().normalize().lerp(ax.fwd, 0.5).normalize() : ax.fwd.clone();
      want = player.pos.clone().addScaledVector(dir, -dist).addScaledVector(up, dist * 0.22);
      if (orbit.yaw || orbit.pitch !== 0.15) {
        const rel = want.clone().sub(player.pos).applyAxisAngle(up, orbit.yaw);
        want = player.pos.clone().add(rel);
      }
    } else {
      // free orbit round the aircraft
      const { east, north } = enuFrame(geo.lat, geo.lon);
      const v = north.clone().multiplyScalar(Math.cos(orbit.yaw) * Math.cos(orbit.pitch))
        .addScaledVector(east, Math.sin(orbit.yaw) * Math.cos(orbit.pitch))
        .addScaledVector(up, Math.sin(orbit.pitch));
      want = player.pos.clone().addScaledVector(v, dist * 1.4);
    }
    if (!camSmooth.init) { camSmooth.pos.copy(want); camSmooth.init = true; }
    // a spring that keeps up at any speed: track the aircraft's motion, then ease the offset
    camSmooth.pos.addScaledVector(player.vel, dt);
    camSmooth.pos.lerp(want, 1 - Math.exp(-dt * (camMode === 'chase' ? 6 : 10)));
    camECEF.copy(camSmooth.pos);
    // keep the camera above the ground
    const cg = fromECEF(camECEF);
    const floor = ground(camECEF).height + 2;
    if (cg.h < floor) camECEF.copy(toECEF(cg.lat, cg.lon, floor));
    const look = player.pos.clone().sub(camECEF);
    const camUp = up.clone().lerp(ax.up, camMode === 'chase' ? 0.35 : 0).normalize();
    _m4.lookAt(new THREE.Vector3(), look, camUp);
    camera.quaternion.setFromRotationMatrix(_m4);
  }
  if (shake > 0) {
    camera.quaternion.multiply(new THREE.Quaternion().setFromEuler(_e.set((Math.random() - 0.5) * shake * 0.03, (Math.random() - 0.5) * shake * 0.03, 0)));
    shake = Math.max(0, shake - dt * 1.5);
  }
  // buffet near the stall and at high G
  const i = player.info;
  const buffet = Math.max(0, i.alpha / 57.3 - player.spec.alphaStall * 0.85) * 2 + Math.max(0, i.g - 7) * 0.02;
  if (buffet > 0 && !player.onGround) camera.quaternion.multiply(new THREE.Quaternion().setFromEuler(_e.set((Math.random() - 0.5) * buffet * 0.02, 0, (Math.random() - 0.5) * buffet * 0.02)));
  camera.position.set(0, 0, 0);
  // near plane: tight in the cockpit, looser out in the world
  camera.near = camMode === 'cockpit' ? 0.1 : 0.5;
  camera.updateProjectionMatrix();
}

// --- Menu
const menu = document.getElementById('menu');
function toggleMenu() {
  menu.classList.toggle('hidden');
  paused = !menu.classList.contains('hidden') && !!player;
}
function buildMenu() {
  const list = document.getElementById('missions');
  list.innerHTML = '';
  for (const m of MISSIONS) {
    const b = document.createElement('button');
    b.className = 'mission';
    const h = document.createElement('strong');
    h.textContent = m.title;
    const p = document.createElement('span');
    p.textContent = m.free ? m.brief : `${AIRCRAFT[m.aircraft].name} · ${m.brief}`;
    b.append(h, p);
    b.addEventListener('click', () => {
      if (m.free) {
        const loc = LOCATIONS.find((l) => l.id === document.getElementById('loc').value);
        const ac = document.getElementById('ac').value;
        startMission(m, { aircraft: ac, location: loc, carrierStart: document.getElementById('deck').checked, utc: Number(document.getElementById('utc').value) });
      } else startMission(m, { utc: Number(document.getElementById('utc').value) });
      paused = false;
    });
    list.appendChild(b);
  }
  const ac = document.getElementById('ac');
  for (const [id, a] of Object.entries(AIRCRAFT)) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = `${a.name}: ${a.role}`;
    ac.appendChild(o);
  }
  const loc = document.getElementById('loc');
  for (const l of LOCATIONS) {
    const o = document.createElement('option');
    o.value = l.id;
    o.textContent = l.name;
    loc.appendChild(o);
  }
}
buildMenu();
document.getElementById('menuBtn').addEventListener('click', () => toggleMenu());

// --- Loop
let last = performance.now();
let fpsT = 0, fpsN = 0, fps = 60;
const statusEl = document.getElementById('status');
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fpsT += dt; fpsN++;
  if (fpsT > 0.5) { fps = Math.round(fpsN / fpsT); fpsT = 0; fpsN = 0; }

  if (player && !paused) {
    controls(dt);
    // time warp: more physics, same frames (the world sims in chunks of at most 50 ms)
    let remaining = dt * timeWarp;
    while (remaining > 1e-6) {
      const step = Math.min(0.05, remaining);
      remaining -= step;
      player.step(step, ground);
      world.update(step, player);
      runner.update(step, player, ground(player.pos));
    }
    if (player.crashed && !player._boomed) { player._boomed = true; fx.explosion(player.pos, 1.8); audio.play('boom'); hud.say(player.crashReason, 4, '#ff5040'); }
    if (!player.crashed) player._boomed = false;
    updateWeapons(dt);
    // contrails above 8 km, wingtip vapour at high G, afterburner glow
    const ax = player.axes();
    if (!player.crashed) {
      if (player.info.alt > 8000 && player.info.alt < 14000 && Math.random() < 0.9) {
        fx.add(player.pos.clone().addScaledVector(ax.fwd, -player.spec.bodyRadius * 0.6), null, { kind: 'smoke', rgb: [1, 1, 1], alpha: 0.35, s0: 2, s1: 14, life: 14, drag: 0 });
      }
      if (player.info.g > 5.5 && player.info.alt < 6000) {
        for (const s of [-1, 1]) fx.add(player.pos.clone().addScaledVector(ax.right, s * player.spec.bodyRadius * 0.8), null, { kind: 'smoke', rgb: [1, 1, 1], alpha: 0.25, s0: 1, s1: 3, life: 0.6 });
      }
    }
  }

  if (player) {
    placeCamera(dt);
    // the floating origin
    model.position.copy(player.pos).sub(camECEF);
    model.quaternion.copy(player.quat);
    model.visible = model.visible && !player.crashed;
    if (model.userData.gear) model.userData.gear.visible = player.gearDown;
    const c = player.controls;
    animateAircraft(model, { pitch: c.pitch, roll: c.roll, yaw: c.yaw, throttle: c.throttle, afterburner: player.afterburner && !player.crashed, flaps: player.flaps, alt: player.info.alt }, now / 1000);
  } else {
    // menu backdrop: a slow orbit of the Earth
    const t = now * 0.00002;
    camECEF.copy(toECEF(25, -60 + t * 57.3, 9000000));
    _m4.lookAt(new THREE.Vector3(), camECEF.clone().negate(), new THREE.Vector3(0, 1, 0));
    camera.quaternion.setFromRotationMatrix(_m4);
    camera.position.set(0, 0, 0);
  }

  globe.update(camECEF, camera.fov * Math.PI / 180);
  sky.update(camECEF, camera);
  world.place(camECEF);
  for (const u of world.units) if (u.air && u.alive) animateAircraft(u.obj, { throttle: 0.8, roll: u.rollCmd || 0 }, now / 1000);
  fx.update(paused ? 0 : dt, camECEF, camera);
  const night = 1 - THREE.MathUtils.smoothstep(sky.sunDir.dot(camECEF.clone().normalize()), -0.12, 0.08);
  manhattan.update(camECEF, night, dt);
  scene.environmentIntensity = 0.15 + 0.55 * (1 - night);

  renderer.render(scene, camera);

  if (player) {
    const air = atmosphere(Math.max(0, player.info.alt));
    audio.listener = camECEF;
    audio.update(player.crashed ? 0 : player.controls.throttle, player.afterburner && !player.crashed, player.info.tas, air.rho / 1.225,
      firing && player.ammo.gun > 0 && !player.crashed, missileWarning ? 'warn' : locked ? 'lock' : target && target.air && lockT > 0 ? 'seek' : null, camMode === 'cockpit');
    const contacts = world.units.filter((u) => u.alive && u.pos.distanceTo(player.pos) < 40000);
    hud.draw(dt, {
      aircraft: player, camera, origin: camECEF, weapon, target, locked, contacts, missiles: world.missiles,
      missileWarning, timeWarp, mission: runner.mission && !runner.mission.free ? runner.mission : null,
      objectives: runner.objectives, result: runner.result, timeLeft: runner.timeLeft, waypoint: runner.waypoint()
    });
  }
  statusEl.textContent = `${fps} fps · ${globe.drawnCount || 0} tiles${globe.imageryFailed > 6 && globe.imageryOK === 0 ? ' · imagery unavailable (height colours)' : ''}${manhattan.state === 'building' ? ' · building Manhattan…' : ''}`;
}
requestAnimationFrame(frame);

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

// expose for debugging
window.__sim = { get player() { return player; }, world, globe, runner, startMission, MISSIONS };
