// Slop Flight & War: the main loop. Everything lives in ECEF metres; each frame the camera becomes the floating
// origin and the scene is drawn relative to it, so precision holds from the deck of a carrier to orbit.

import * as THREE from 'three';
import { R, fromECEF, toECEF, enuFrame, atmosphere } from './geo.js';
import { Globe } from './globe.js';
import { Sky } from './sky.js';
import { Effects } from './effects.js';
import { World } from './world.js';
import { Aircraft } from './flight.js';
import { animateAircraft } from './aircraft3d.js';
import { HUD } from './hud.js';
import { Audio } from './audio.js';
import { MISSIONS, LOCATIONS, MissionRunner } from './missions.js';
import { Manhattan } from './manhattan.js';

import { Deck, $ } from './deck.js';
import { Hangar } from './hangar.js';
import { Course } from './gates.js';
import { Cockpit } from './cockpit.js';

// --- Renderer, scene, camera
const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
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
const cockpit = new Cockpit(scene);
const hangar = new Hangar(renderer.domElement, scene.environment);
const course = new Course(scene);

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

let records = null;
let prefs, showHUD = true;
let ratio = 1;
const touch = {pitch:0,roll:0};

function sizeRenderer(r) {
  ratio = r;
  renderer.setPixelRatio(r);
  renderer.setSize(innerWidth,innerHeight);
}
function volume() {
  audio.enabled = prefs.sound;
  if(audio.ctx) audio.master.gain.setTargetAtTime(prefs.sound && !paused && player ? .45 : 0,audio.ctx.currentTime,.045);
}
function applySettings(settings) {
  prefs=settings;
  volume();
  const cap = {eco:.7,auto:1.25,high:1.5,ultra:2}[prefs.quality];
  sizeRenderer(Math.min(cap,devicePixelRatio||1));
}
function captureFlight(status='Free flight',win=false) {
  if(!records || records.logged) return;
  records.logged=true;
  const row={...records,id:currentMission.id,name:currentMission.free ? currentOpts.location?.name || 'Free flight' : currentMission.title,ac:player.id,status,win};
  if(row.seconds>0)deck.record(row);
  return row;
}
function stopInput(){
  keys.clear(); firing=false; touch.pitch=touch.roll=0;
  orbit.dragging=false;
  $('stick').firstElementChild.style.transform='';
}
function pause() {
  if(!player)return;
  paused=true; stopInput(); volume();
  return player;
}
function resume() { paused=false; last=performance.now();volume(); }
function home() {
  captureFlight(currentMission.free?'Free flight':'Ended');
  stopInput();
  if (model) scene.remove(model);
  world.clear(); fx.parts.length=0;
  player=model=null;
  paused=false; volume();
  applySettings(prefs);
}
function changeCamera() {
  camMode = {chase:'cockpit',cockpit:'orbit',orbit:'chase'}[camMode];
  camSmooth.init=false;
  orbit.lookYaw=orbit.lookPitch=0;
  orbit.yaw=0;orbit.pitch=.15;orbit.dist=1;
  hud.say(camMode[0].toUpperCase()+camMode.slice(1)+' view',1.4,'#fff');
}
function instruments() {
  showHUD=!showHUD;
  $('hud').hidden=!showHUD;
  $('flightUI').classList.toggle('cinematic',!showHUD);
}

function setAircraft(id) {
  if (model) scene.remove(model);
  player = new Aircraft(id);
  model = hangar.aircraft(id);
  model.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  scene.add(model);
  weapon = player.ammo.gun > 0 ? 'gun' : player.ammo.missiles > 0 ? 'missile' : player.ammo.bombs > 0 ? 'bomb' : 'gun';
}

function startMission(def, opts = {}) {
  captureFlight(currentMission?.free?'Free flight':'Restarted');
  records={seconds:0,km:0,peak:0,logged:false};
  stopInput();
  hangar.active=false;
  camMode='chase';orbit.dist=1;orbit.yaw=0;orbit.pitch=.15;
  showHUD=true;
  $('flightUI').classList.remove('cinematic');
  $('flightUI').hidden=$('hud').hidden=false;
  $('status').textContent='';
  document.activeElement?.blur();
  currentMission = def;
  currentOpts = opts;
  setAircraft(def.aircraft || opts.aircraft || 'kestrel');
  runner.start(def, player, opts);
  fx.parts.length=0;
  if (def.free && !opts.carrierStart) {
    const loc = opts.location || LOCATIONS[0];
    const minAlt = globe.heightAt(loc.lat, loc.lon) + 250;
    if(minAlt>loc.alt)player.pos.setLength(R+minAlt);
  }
  player.updateInfo(ground);
  sky.setWeather(opts.weather || 'scattered');
  missileWarning=false;shake=gunCool=0;
  paused=false;
  last=performance.now();
  target = null; locked = false; lockT = 0; timeWarp = 1; camSmooth.init = false;
  orbit.lookYaw = orbit.lookPitch = 0;
  if (opts.utc !== undefined) utc = opts.utc;
  sky.setTime(utc);
  hud.messages = [];
  if(def.free || def.id==='quals')hud.say(opts.carrierStart || def.id==='quals' ? 'Press L to launch' : opts.location?.name || 'Free flight', 3, '#fff');
  $('menu').hidden=true;
  audio.start(); volume();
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
  if (!player || e.metaKey || e.altKey) return;
  if ($('sheet').open) {
    if (!e.repeat && ['KeyP','KeyM','Tab'].includes(e.code) && !deck.final &&
        !['INPUT','SELECT'].includes(e.target.tagName) && (e.code!=='Tab'||$('atlasMap'))) {
      e.preventDefault(); deck.close();
    }
    return;
  }
  if(e.code === 'Tab' || e.code==='Space' || e.code.startsWith('Arrow'))e.preventDefault();
  if(e.target.tagName==='BUTTON' && e.code==='Enter')return;
  if(e.repeat)return;
  if(['KeyP','KeyM','Escape'].includes(e.code)){e.preventDefault();deck.pause();return;}
  if(e.code==='Tab'){deck.mapSheet();return;}
  if(paused)return;
  keys.add(e.code);
  audio.start();
  switch (e.code) {
    case 'KeyG': player.gearDown = !player.gearDown; hud.say(player.gearDown ? 'Gear down' : 'Gear up', 1.5); break;
    case 'KeyK': if (player.spec.flaps) { player.flaps = !player.flaps; hud.say(player.flaps ? 'Flaps down' : 'Flaps up', 1.5); } break;
    case 'KeyH': player.hook = !player.hook; hud.say(player.hook ? 'Hook down' : 'Hook up', 1.5); break;
    case 'KeyL': if (player.onGround) { player.controls.throttle = 1; player.catapult(); hud.say('Catapult!', 2); } break;
    case 'KeyC': changeCamera(); break;
    case 'KeyI': instruments(); break;
    case 'KeyV': weapon = { gun: 'missile', missile: 'bomb', bomb: 'gun' }[weapon]; hud.say(`Weapon: ${weapon}`, 1.5); break;
    case 'KeyR': cycleTarget(); break;
    case 'KeyX': if (player.ammo.flares > 0 && !player.crashed) { player.ammo.flares--; world.dropFlares(player, player.pos, player.vel); } break;
    case 'KeyF': fireMissile(); break;
    case 'KeyB': dropBomb(); break;
    case 'KeyT': timeWarp = timeWarp >= 8 ? 1 : timeWarp * 2; hud.say(`Time x${timeWarp}`, 1.5); break;

    case 'KeyN': {
      utc = (utc + 1) % 24;
      sky.setTime(utc);
      const minutes=Math.round(utc*60)%1440;
      hud.say(String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0')+' UTC', 1.5);
      break;
    }

    case 'Enter': if (player.crashed || runner.result) startMission(currentMission, currentOpts); break;
  }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur',stopInput);
document.addEventListener('visibilitychange',()=>{if(document.hidden && player && !paused)deck.pause();});
const view = renderer.domElement;
view.addEventListener('pointerdown', (e) => { if(!player || paused)return; orbit.dragging = true; orbit.lastX = e.clientX; orbit.lastY = e.clientY; view.setPointerCapture(e.pointerId); });
view.addEventListener('lostpointercapture',()=>{orbit.dragging=false;});
view.addEventListener('pointerup', () => { orbit.dragging = false; });
view.addEventListener('pointermove', (e) => {
  if (!orbit.dragging) return;
  const dx = e.clientX - orbit.lastX, dy = e.clientY - orbit.lastY;
  orbit.lastX = e.clientX; orbit.lastY = e.clientY;
  if (camMode === 'cockpit') { orbit.lookYaw -= dx * 0.004; orbit.lookPitch = Math.max(-1.2, Math.min(1.3, orbit.lookPitch - dy * 0.004)); }
  else { orbit.yaw -= dx * 0.005; orbit.pitch = Math.max(-1.3, Math.min(1.4, orbit.pitch + dy * 0.004)); }
});
view.addEventListener('wheel', (e) => { if(!player||paused)return; orbit.dist = Math.max(0.65, Math.min(25, orbit.dist * (e.deltaY > 0 ? 1.12 : 0.89))); e.preventDefault(); }, { passive: false });

function axis(neg, pos) {
  return (keys.has(pos[0]) || keys.has(pos[1]) ? 1 : 0) - (keys.has(neg[0]) || keys.has(neg[1]) ? 1 : 0);
}

// Gamepad (standard mapping): left stick pitch/roll, triggers throttle, bumpers rudder, A guns, B missile, X flares
function readGamepad(c) {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const p = pads && [...pads].find(Boolean);
  if (!p) return false;
  const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
  c.roll = dz(p.axes[0] || 0) || c.roll;
  c.pitch = dz(p.axes[1] || 0) || c.pitch; // pull back to climb
  c.yaw = (p.buttons[5]?.pressed ? 1 : 0) - (p.buttons[4]?.pressed ? 1 : 0) || c.yaw;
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
  if(touch.roll || touch.pitch){c.roll=touch.roll;c.pitch=touch.pitch;}
  if(prefs.invert)c.pitch*=-1;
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
    const dist = player.spec.camDist * orbit.dist * Math.max(.81,.68/camera.aspect);
    let want;
    if (camMode === 'chase') {
      // behind along the flight path, a little above, horizon-stable
      const dir = player.vel.lengthSq() > 25 ? player.vel.clone().normalize().lerp(ax.fwd, 0.5).normalize() : ax.fwd.clone();
      want = player.pos.clone().addScaledVector(dir, -dist).addScaledVector(up, dist * 0.255);
      if (orbit.yaw || orbit.pitch !== 0.15) {
        const rel = want.clone().sub(player.pos).applyAxisAngle(up, orbit.yaw);
        rel.applyAxisAngle(rel.clone().cross(up).normalize(),orbit.pitch-.15);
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
    // Smooth the offset in the player's frame. World translation can be
    // hundreds of metres per tick at high time warp, even on the first frame.
    want.sub(player.pos);
    if (!camSmooth.init) { camSmooth.pos.copy(want); camSmooth.init = true; }
    camSmooth.pos.lerp(want, 1 - Math.exp(-dt * (camMode === 'chase' ? 6 : 10)));
    camECEF.copy(camSmooth.pos).add(player.pos);
    // keep the camera above the ground
    const cg = fromECEF(camECEF);
    const floor = ground(camECEF).height + 2;
    if (cg.h < floor) camECEF.copy(toECEF(cg.lat, cg.lon, floor));
    const look = player.pos.clone().sub(camECEF);
    if(camMode==='chase') look.addScaledVector(up,dist*.08);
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
  camera.near = camMode === 'cockpit' ? .03 : .35;
  camera.fov = camMode === 'cockpit' ? 62 : 53;
  camera.updateProjectionMatrix();
}

// Touch controls combine with the keyboard and gamepad.
const stick=$('stick');
function moveStick(e) {
  const r=stick.getBoundingClientRect(), x=e.clientX-r.left-r.width/2, y=e.clientY-r.top-r.height/2;
  const scale=Math.max(40,Math.hypot(x,y));
  touch.pitch=y/scale;touch.roll=x/scale;
  stick.firstElementChild.style.transform=`translate(${touch.roll*40}px,${touch.pitch*40}px)`;
}
stick.onpointerdown=e=>{stick.setPointerCapture(e.pointerId);moveStick(e);};
stick.onpointermove=e=>{if(stick.hasPointerCapture(e.pointerId))moveStick(e);};
stick.onlostpointercapture=()=>{touch.pitch=touch.roll=0;stick.firstElementChild.style.transform='';};
for(const el of document.querySelectorAll('[data-key]')){
  el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);keys.add(el.dataset.key);};
  el.onlostpointercapture=()=>keys.delete(el.dataset.key);
}
const deck=new Deck(hangar,{launch:startMission,home,pause,resume,apply:applySettings,camera:changeCamera,
  instruments,restart:()=>startMission(currentMission,currentOpts),height:(lat,lon)=>globe.heightAt(lat,lon),waypoint:()=>runner.waypoint()});

// --- Loop
let last = performance.now();
let fpsT = 0, fpsN = 0, fps = 60, nextScale = 0;
const statusEl = document.getElementById('status');
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.max(0,(now-last)/1000);
  last=now;
  if(hangar.active) {
    // Cap the hangar at 30 fps. A stationary dialog needs no extra frames.
    if (!deck.sheet.open && (hangar.drag || now - (hangar.drawn || 0) >= 31)) {
      hangar.render(renderer,now/1000);hangar.drawn=now;
    }
    return;
  }
  if(paused)return;
  const dt=Math.min(.08,elapsed);
  fpsT+=elapsed;fpsN++;
  if(fpsT>=1) {
    fps=Math.round(fpsN/fpsT);fpsT=fpsN=0;
    if(prefs.quality==='auto' && now>nextScale){
      const desired=THREE.MathUtils.clamp(ratio+(fps<38?-.125:fps>56?.0625:0),.625,Math.min(devicePixelRatio||1,1.25));
      if(desired!==ratio){sizeRenderer(desired);nextScale=now+2500;}
    }
  }

  if (player && !paused) {
    controls(dt);
    // time warp: more physics, same frames (the world sims in chunks of at most 50 ms)
    let remaining = dt * timeWarp;
    while (remaining > 1e-6) {
      const step = Math.min(0.05, remaining);
      remaining -= step;
      player.step(step, ground);
      world.update(step, player);
      const prev=runner.current();
      runner.update(step, player, ground(player.pos));
      records.seconds+=step;records.km+=player.vel.length()*step/1000;
      records.peak=Math.max(records.peak,player.info.alt);
      if(prev?.done && runner.mission.circuit) hud.say('Gate '+(prev.wp+1)+' cleared',1.5,'#86ffb9');
      if(player.crashed||runner.result) break;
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
  }

  globe.update(camECEF, camera.fov * Math.PI / 180);
  sky.update(camECEF, camera);
  world.place(camECEF);
  for (const u of world.units) if (u.air && u.alive) animateAircraft(u.obj, { throttle: 0.8, roll: u.rollCmd || 0 }, now / 1000);
  fx.update(paused ? 0 : dt, camECEF, camera);
  const night = 1 - THREE.MathUtils.smoothstep(sky.sunDir.dot(camECEF.clone().normalize()), -0.12, 0.08);
  manhattan.update(camECEF, night, dt);


  cockpit.update(player,camera,camMode==='cockpit',dt,1-night);
  course.update(runner,camECEF);
  renderer.render(scene, camera);

  if (player) {
    const air = atmosphere(Math.max(0, player.info.alt));
    audio.listener = camECEF;
    audio.update(player.crashed ? 0 : player.controls.throttle, player.afterburner && !player.crashed, player.info.tas, air.rho / 1.225,
      firing && player.ammo.gun > 0 && !player.crashed, missileWarning ? 'warn' : locked ? 'lock' : target && target.air && lockT > 0 ? 'seek' : null, camMode === 'cockpit');
    const contacts = world.units.filter((u) => u.alive && u.pos.distanceTo(player.pos) < 40000);
    hud.draw(dt, {
      camMode, utc, seconds:records.seconds,
      aircraft: player, camera, origin: camECEF, weapon, target, locked, contacts, missiles: world.missiles,
      missileWarning, timeWarp, mission: runner.mission && !runner.mission.free ? runner.mission : null,
      objectives: runner.objectives, result: runner.result, timeLeft: runner.timeLeft, waypoint: runner.waypoint()
    });
  }
  statusEl.textContent = prefs.stats ? `${fps} fps · ${globe.drawnCount || 0} tiles · ${globe.imageryOK?'Satellite':'Base map'}` : '';
  if(player.crashed || runner.result) {
    pause();
    const win=!!runner.result?.win && !player.crashed;
    const row=captureFlight(player.crashed?'Flight ended':win?'Completed':'Mission failed',win);
    deck.end(row,player.crashReason || runner.result?.text || 'Flight ended');
  }
}
requestAnimationFrame(frame);

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

// expose for debugging
window.__sim = { get player() { return player; }, world, globe, runner, startMission, MISSIONS, get view(){return camMode;}, get paused(){return paused;} };
