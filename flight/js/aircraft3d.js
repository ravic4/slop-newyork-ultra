// The aircraft, rebuilt from aerospace geometry (aerogeo.js): lofted fuselages through cross-section stations, NACA
// airfoil wings and fins, hinged control surfaces that follow the stick, framed canopies, intakes, nozzles with hot
// cores, fan nacelles on pylons, landing gear with oleo struts and doors, and navigation lights and strobes.
// All are original designs. Nose toward -z, up +y, metres.

import * as THREE from 'three';
import { loft, wing, mergeAll, mirrorX, revolve, skin, glass, navLight } from './aerogeo.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';


const M4 = new THREE.Matrix4();

function mesh(geo, material, parent) {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

// Adds a control surface on a hinge pivot. role: aileron | elevator | elevon | canard | flap | rudder | ruddervator
function addSurface(group, sf, material, role) {
  const [a, b] = sf.hinge;
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const pivot = new THREE.Group();
  pivot.position.copy(mid);
  const geo = sf.geo.clone();
  geo.translate(-mid.x, -mid.y, -mid.z);
  mesh(geo, material, pivot);
  group.add(pivot);
  group.userData.surfaces.push({ pivot, axis: b.clone().sub(a).normalize(), role, side: sf.side });
}

// A wing built along +x, stood up as a fin at `cant` from vertical (leaning to +x), moved to `offset`
function fin(sections, { cant = 0, offset = [0, 0, 0], controls = [], mirror = false }) {
  const w = wing(sections, { mirror: false, controls });
  M4.makeTranslation(...offset).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2 - cant));
  const geo = w.geo.clone().applyMatrix4(M4);
  const surfaces = w.surfaces.map((s) => ({ geo: s.geo.clone().applyMatrix4(M4), hinge: s.hinge.map((p) => p.clone().applyMatrix4(M4)), side: 1 }));
  if (!mirror) return { geo, surfaces };
  const out = { geo: mergeAll([geo, mirrorX(geo)]), surfaces: surfaces.slice() };
  for (const s of surfaces) out.surfaces.push({ geo: mirrorX(s.geo), hinge: s.hinge.map((p) => new THREE.Vector3(-p.x, p.y, p.z)), side: -1 });
  return out;
}

// Landing gear: oleo struts, tyres with hubs, and doors; points [x, z, wheelRadius, bogie?]
function gear(group, points, height, metal = 0x8f9296) {
  const g = new THREE.Group();
  const strut = new THREE.MeshStandardMaterial({ color: metal, roughness: 0.3, metalness: 0.9 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe3e6, roughness: 0.12, metalness: 1 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.92 });
  const hub = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.35, metalness: 0.8 });
  const door = new THREE.MeshStandardMaterial({ color: 0x7c8086, roughness: 0.5, metalness: 0.3 });
  for (const [x, z, r, bogie] of points) {
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.22, r * 0.22, height * 0.55, 10), strut);
    upper.position.set(x, -height * 0.275, z);
    const oleo = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.15, r * 0.15, height * 0.45, 10), chrome);
    oleo.position.set(x, -height * 0.72, z);
    g.add(upper, oleo);
    const axles = bogie ? [-r * 1.15, r * 1.15] : [0];
    for (const dz of axles) {
      for (const dx of bogie || points.length > 3 ? [-r * 0.55, r * 0.55] : [0]) {
        const t = new THREE.Mesh(new THREE.TorusGeometry(r * 0.72, r * 0.3, 10, 22), tyre);
        t.rotation.y = Math.PI / 2;
        t.position.set(x + dx, -height + r, z + dz);
        const h = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, r * 0.5, 16), hub);
        h.rotation.z = Math.PI / 2;
        h.position.copy(t.position);
        g.add(t, h);
      }
    }
    if (bogie) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(r * 0.25, r * 0.25, r * 3), strut);
      beam.position.set(x, -height + r, z);
      g.add(beam);
    }
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.04, height * 0.5, r * 2.2), door);
    d.position.set(x + (x >= 0 ? r * 0.6 : -r * 0.6), -height * 0.25, z);
    g.add(d);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  group.add(g);
  group.userData.gear = g;
}

// An afterburning nozzle: outer petals, a dark inner duct and a hot ring that glows with throttle
function nozzle(group, x, y, z, r, len, colorOuter = 0x3c3f44) {
  const petals = [];
  const n = 24;
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    petals.push([z + t * len, r * (1.05 - 0.18 * t)]);
  }
  const outer = revolve(petals, n);
  // serrate the trailing edge into petals
  const p = outer.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(p.getZ(i) - (z + len)) < 1e-3) {
      const a = Math.atan2(p.getY(i), p.getX(i));
      const k = 1 + 0.04 * Math.cos(a * 12);
      p.setX(i, p.getX(i) * k); p.setY(i, p.getY(i) * k);
    }
  }
  outer.computeVertexNormals();
  outer.translate(x, y, 0);
  const metal = new THREE.MeshStandardMaterial({ color: colorOuter, roughness: 0.35, metalness: 0.9, side: THREE.DoubleSide });
  mesh(outer, metal, group);
  const inner = revolve([[z + len * 0.1, r * 0.8], [z + len * 0.9, r * 0.75]], n);
  inner.translate(x, y, 0);
  mesh(inner, new THREE.MeshStandardMaterial({ color: 0x0c0c0c, roughness: 0.9, side: THREE.BackSide }), group);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x220a00, emissive: 0xff5a10, emissiveIntensity: 0.2, roughness: 0.6 });
  const ring = new THREE.Mesh(new THREE.CircleGeometry(r * 0.74, 24), ringMat);
  ring.position.set(x, y, z + len * 0.35);
  ring.rotation.y = Math.PI;
  group.add(ring);
  group.userData.hot.push(ringMat);
  // afterburner plume: a core and shock diamonds
  const plume = new THREE.Group();
  plume.position.set(x, y, z + len);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const core = new THREE.Mesh(new THREE.ConeGeometry(r * 0.72, r * 9, 20, 1, true).rotateX(-Math.PI / 2).translate(0, 0, r * 4.5), coreMat);
  plume.add(core);
  const diamonds = [];
  for (let k = 1; k <= 4; k++) {
    const dm = new THREE.MeshBasicMaterial({ color: 0xffe0b0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const d = new THREE.Mesh(new THREE.SphereGeometry(r * 0.32, 12, 8), dm);
    d.scale.set(1, 1, 1.8);
    d.position.z = r * 1.7 * k;
    plume.add(d);
    diamonds.push(dm);
  }
  plume.userData = { core: coreMat, diamonds };
  plume.traverse((o) => { o.frustumCulled = false; });
  group.add(plume);
  group.userData.plumes.push(plume);
}

function lights(group, { left, right, tail, strobes = [], beacons = [] }) {
  const L = { nav: [], strobes: [], beacons: [] };
  const add = (pos, color, size, list) => { const s = navLight(color, size); s.position.set(...pos); group.add(s); list.push(s); };
  add(left, 0xff2a20, 1.4, L.nav);
  add(right, 0x20ff60, 1.4, L.nav);
  if (tail) add(tail, 0xffffff, 1.2, L.nav);
  for (const p of strobes) add(p, 0xffffff, 3.2, L.strobes);
  for (const p of beacons) add(p, 0xff2010, 2.2, L.beacons);
  group.userData.lights = L;
}

function base() {
  const g = new THREE.Group();
  g.userData = { surfaces: [], hot: [], plumes: [], flames: [] };
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Kestrel: single-engine stealth multirole fighter. Chined forebody, caret intakes, cropped delta with canards,
// V-tail. 15.4 m long, 10.2 m span.
export function kestrel(paint = 0x6b7177) {
  const g = base();
  const sk = skin(paint, { rough: 0.62, metal: 0.18, bump: 0.5 });
  const dark = skin(0x34373b, { rough: 0.7, metal: 0.3 });
  mesh(loft([
    { z: -7.7, w: 0.02, ht: 0.02, hb: 0.02, y: -0.05, n: 1.6 },
    { z: -7.0, w: 0.26, ht: 0.22, hb: 0.18, y: -0.03, n: 1.5 },
    { z: -6.0, w: 0.52, ht: 0.42, hb: 0.36, y: 0, n: 1.6, nb: 1.9 },
    { z: -4.6, w: 0.78, ht: 0.62, hb: 0.5, n: 1.9, nb: 2.4 },
    { z: -3.0, w: 1.25, ht: 0.66, hb: 0.58, n: 2.6, nb: 3.2 },
    { z: -1.0, w: 1.58, ht: 0.64, hb: 0.62, n: 3.2, nb: 3.4 },
    { z: 2.0, w: 1.62, ht: 0.6, hb: 0.6, n: 3.2, nb: 3.2 },
    { z: 4.6, w: 1.25, ht: 0.56, hb: 0.54, n: 2.8 },
    { z: 6.6, w: 0.72, ht: 0.58, hb: 0.58, n: 2.2 },
    { z: 7.0, w: 0.6, ht: 0.58, hb: 0.58, n: 2 }
  ], { radial: 48, samples: 110, uRepeat: 8, vRepeat: 3 }), sk, g);
  // canopy and its frame
  mesh(loft([
    { z: -5.9, w: 0.02, ht: 0.02, hb: 0.02, y: 0.4 },
    { z: -5.2, w: 0.3, ht: 0.32, hb: 0.05, y: 0.5, n: 2.1 },
    { z: -4.0, w: 0.4, ht: 0.48, hb: 0.05, y: 0.55, n: 2.2 },
    { z: -2.6, w: 0.36, ht: 0.38, hb: 0.05, y: 0.56, n: 2.2 },
    { z: -1.4, w: 0.05, ht: 0.05, hb: 0.05, y: 0.58 }
  ], { radial: 32, samples: 40 }), glass(), g);
  mesh(loft([
    { z: -4.26, w: 0.405, ht: 0.485, hb: 0.06, y: 0.55, n: 2.2 },
    { z: -4.14, w: 0.405, ht: 0.485, hb: 0.06, y: 0.55, n: 2.2 }
  ], { radial: 32, samples: 2 }), dark, g);
  // caret intakes either side of the cockpit
  for (const s of [-1, 1]) {
    const intake = loft([
      { z: -3.6, w: 0.34, ht: 0.38, hb: 0.36, y: -0.12, n: 5 },
      { z: -1.0, w: 0.4, ht: 0.42, hb: 0.4, y: -0.1, n: 5 },
      { z: 0.6, w: 0.2, ht: 0.3, hb: 0.3, y: -0.05, n: 4 }
    ], { radial: 24, samples: 20 });
    intake.translate(s * 1.08, 0, 0);
    mesh(intake, sk, g);
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.66), new THREE.MeshBasicMaterial({ color: 0x050505 }));
    mouth.position.set(s * 1.08, -0.11, -3.61);
    mouth.rotation.y = Math.PI;
    g.add(mouth);
  }
  // wing with flaperons
  const w = wing([
    { x: 1.0, y: -0.12, z: -0.9, c: 5.4, t: 0.05 },
    { x: 3.2, y: -0.1, z: 1.0, c: 3.3, t: 0.045 },
    { x: 5.1, y: -0.08, z: 2.5, c: 1.7, t: 0.04 }
  ], { controls: [{ from: 0, to: 2, hinge: 0.76, name: 'aileron' }] });
  mesh(w.geo, sk, g);
  for (const s of w.surfaces) addSurface(g, s, sk, 'aileron');
  // all-moving canards
  const c = wing([{ x: 0.85, y: 0.12, z: -4.5, c: 1.9, t: 0.04 }, { x: 2.6, y: 0.14, z: -3.3, c: 0.72, t: 0.035 }], { controls: [{ from: 0, to: 1, hinge: 0.18 }] });
  mesh(c.geo, sk, g);
  for (const s of c.surfaces) addSurface(g, s, sk, 'canard');
  // V-tail with ruddervators
  const v = fin([{ x: 0, y: 0, z: 4.2, c: 2.7, t: 0.045 }, { x: 2.7, y: 0, z: 6.3, c: 1.1, t: 0.04 }],
    { cant: 0.72, offset: [0.62, 0.42, 0], controls: [{ from: 0, to: 1, hinge: 0.68 }], mirror: true });
  mesh(v.geo, sk, g);
  for (const s of v.surfaces) addSurface(g, s, sk, 'ruddervator');
  nozzle(g, 0, -0.02, 6.7, 0.56, 1.1);
  gear(g, [[0, -4.6, 0.33], [-1.55, 1.2, 0.42], [1.55, 1.2, 0.42]], 1.75);
  lights(g, { left: [-5.1, -0.06, 3.3], right: [5.1, -0.06, 3.3], tail: [0, 0.5, 7.4], strobes: [[0, -0.7, 0.5]] });
  return g;
}

// Red Viper: the opposing force's twin-engine, twin-tail air-superiority fighter. 19 m.
export function redViper() {
  const g = base();
  const sk = skin(0x8b9087, { rough: 0.58, metal: 0.2 });
  mesh(loft([
    { z: -9.5, w: 0.02, ht: 0.02, hb: 0.02, y: -0.1 },
    { z: -8.0, w: 0.42, ht: 0.4, hb: 0.36, y: -0.05 },
    { z: -6.0, w: 0.72, ht: 0.62, hb: 0.5, n: 2.2 },
    { z: -3.5, w: 1.5, ht: 0.55, hb: 0.6, n: 3.4 },
    { z: 0, w: 2.0, ht: 0.55, hb: 0.62, n: 3.8 },
    { z: 5, w: 1.9, ht: 0.5, hb: 0.6, n: 3.6 },
    { z: 8.6, w: 1.5, ht: 0.48, hb: 0.5, n: 3 },
    { z: 9.2, w: 1.4, ht: 0.46, hb: 0.48, n: 3 }
  ], { radial: 44, samples: 100, uRepeat: 9, vRepeat: 3 }), sk, g);
  mesh(loft([
    { z: -7.4, w: 0.02, ht: 0.02, hb: 0.02, y: 0.4 },
    { z: -6.4, w: 0.36, ht: 0.44, hb: 0.05, y: 0.5 },
    { z: -4.6, w: 0.38, ht: 0.42, hb: 0.05, y: 0.52 },
    { z: -3.4, w: 0.05, ht: 0.05, hb: 0.05, y: 0.55 }
  ], { radial: 28, samples: 36 }), glass(0x1c2833), g);
  // leading-edge root extensions blending into the wing
  const lerx = wing([{ x: 0.9, y: 0.05, z: -5.5, c: 6.5, t: 0.03 }, { x: 2.2, y: 0.02, z: -1.2, c: 3.0, t: 0.035 }]);
  mesh(lerx.geo, sk, g);
  const w = wing([
    { x: 1.6, y: 0, z: -1.6, c: 5.6, t: 0.05 },
    { x: 7.2, y: -0.2, z: 3.4, c: 1.9, t: 0.04 }
  ], { controls: [{ from: 0, to: 1, hinge: 0.75 }] });
  mesh(w.geo, sk, g);
  for (const s of w.surfaces) addSurface(g, s, sk, 'aileron');
  const st = wing([{ x: 1.5, y: 0, z: 6.4, c: 3.0, t: 0.04 }, { x: 4.4, y: -0.1, z: 8.2, c: 1.3, t: 0.035 }], { controls: [{ from: 0, to: 1, hinge: 0.15 }] });
  mesh(st.geo, sk, g);
  for (const s of st.surfaces) addSurface(g, s, sk, 'elevator');
  const f = fin([{ x: 0, y: 0, z: 5.2, c: 3.6, t: 0.045 }, { x: 3.2, y: 0, z: 7.8, c: 1.4, t: 0.04 }],
    { cant: 0.22, offset: [1.45, 0.45, 0], controls: [{ from: 0, to: 1, hinge: 0.7 }], mirror: true });
  mesh(f.geo, sk, g);
  for (const s of f.surfaces) addSurface(g, s, sk, 'rudder');
  for (const x of [-0.75, 0.75]) nozzle(g, x, 0, 8.8, 0.5, 1.0);
  const star = new THREE.Mesh(new THREE.CircleGeometry(0.55, 5), new THREE.MeshStandardMaterial({ color: 0xb01818, roughness: 0.5 }));
  star.rotation.x = -Math.PI / 2;
  star.position.set(4.6, 0.08, 3.2);
  g.add(star);
  lights(g, { left: [-7.2, -0.2, 4.4], right: [7.2, -0.2, 4.4], strobes: [[0, -0.7, 1]] });
  return g;
}

// Nightglass: Mach 3.3 reconnaissance jet. A slender body, a big ventral engine, an aft cranked delta with
// wingtip fins. 30 m, 15 m span.
export function nightglass() {
  const g = base();
  const sk = skin(0x15171b, { rough: 0.55, metal: 0.35, bump: 0.35 });
  const ti = skin(0x4a4b4e, { rough: 0.35, metal: 0.85 });
  mesh(loft([
    { z: -15.5, w: 0.02, ht: 0.02, hb: 0.02 },
    { z: -14.5, w: 0.18, ht: 0.16, hb: 0.16 },
    { z: -12, w: 0.55, ht: 0.52, hb: 0.48 },
    { z: -8, w: 0.95, ht: 0.85, hb: 0.8 },
    { z: -2, w: 1.15, ht: 0.92, hb: 0.92, n: 2.3 },
    { z: 6, w: 1.1, ht: 0.85, hb: 0.9, n: 2.4 },
    { z: 12, w: 0.85, ht: 0.65, hb: 0.7 },
    { z: 15, w: 0.5, ht: 0.45, hb: 0.45 }
  ], { radial: 40, samples: 120, uRepeat: 14, vRepeat: 3 }), sk, g);
  mesh(loft([
    { z: -11.2, w: 0.02, ht: 0.02, hb: 0.02, y: 0.6 },
    { z: -10.2, w: 0.32, ht: 0.28, hb: 0.04, y: 0.72 },
    { z: -8.6, w: 0.36, ht: 0.3, hb: 0.04, y: 0.76 },
    { z: -7.2, w: 0.04, ht: 0.04, hb: 0.04, y: 0.8 }
  ], { radial: 28, samples: 30 }), glass(0x1d2228), g);
  // the ventral engine with its inlet spike
  const pod = loft([
    { z: -3.2, w: 0.35, ht: 0.35, hb: 0.35, y: -1.6 },
    { z: -2.2, w: 1.0, ht: 0.9, hb: 0.95, y: -1.6 },
    { z: 4, w: 1.2, ht: 1.0, hb: 1.15, y: -1.6 },
    { z: 11, w: 1.15, ht: 0.95, hb: 1.1, y: -1.55 },
    { z: 13.4, w: 1.05, ht: 0.95, hb: 1.0, y: -1.55 }
  ], { radial: 36, samples: 60, uRepeat: 6 });
  mesh(pod, ti, g);
  const spike = revolve([[-4.6, 0.01], [-3.6, 0.32], [-2.6, 0.5]], 24);
  spike.translate(0, -1.6, 0);
  mesh(spike, ti, g);
  const w = wing([
    { x: 0.9, y: -0.55, z: -3.5, c: 15, t: 0.035 },
    { x: 4.4, y: -0.6, z: 4.6, c: 7.6, t: 0.032 },
    { x: 7.5, y: -0.55, z: 9.6, c: 3.0, t: 0.03 }
  ], { controls: [{ from: 0, to: 2, hinge: 0.84 }], chordSamples: 26 });
  mesh(w.geo, sk, g);
  for (const s of w.surfaces) addSurface(g, s, sk, 'elevon');
  const f = fin([{ x: 0, y: 0, z: 9.3, c: 3.2, t: 0.04 }, { x: 2.5, y: 0, z: 11.3, c: 1.3, t: 0.035 }],
    { cant: 0.12, offset: [7.3, -0.5, 0], controls: [{ from: 0, to: 1, hinge: 0.7 }], mirror: true });
  mesh(f.geo, sk, g);
  for (const s of f.surfaces) addSurface(g, s, sk, 'rudder');
  nozzle(g, 0, -1.55, 13.3, 1.0, 1.4, 0x55575a);
  gear(g, [[0, -9, 0.42], [-2.3, 3.8, 0.55], [2.3, 3.8, 0.55]], 2.6);
  lights(g, { left: [-7.6, -0.5, 11], right: [7.6, -0.5, 11], strobes: [[0, -2.7, 2]] });
  return g;
}

// Halcyon: Mach 6 strike demonstrator, a waverider. Flat compression belly, peaked spine, integrated scramjet
// inlet, canted fins, trailing-edge elevons. 24 m.
export function halcyon() {
  const g = base();
  const sk = skin(0x2c2f34, { rough: 0.48, metal: 0.4, bump: 0.35 });
  const belly = skin(0x17181b, { rough: 0.75, metal: 0.2 });
  mesh(loft([
    { z: -12.2, w: 0.04, ht: 0.03, hb: 0.03, n: 1.4, nb: 6 },
    { z: -9, w: 1.1, ht: 0.38, hb: 0.12, n: 1.3, nb: 6 },
    { z: -4, w: 2.8, ht: 0.95, hb: 0.22, n: 1.35, nb: 7 },
    { z: 2, w: 4.6, ht: 1.35, hb: 0.3, n: 1.45, nb: 7 },
    { z: 7, w: 5.8, ht: 1.2, hb: 0.32, n: 1.4, nb: 7 },
    { z: 10.5, w: 6.1, ht: 0.75, hb: 0.3, n: 1.35, nb: 7 },
    { z: 11.2, w: 6.1, ht: 0.55, hb: 0.28, n: 1.3, nb: 7 }
  ], { radial: 56, samples: 110, uRepeat: 10, vRepeat: 4 }), sk, g);
  const inlet = loft([
    { z: -3.5, w: 0.6, ht: 0.05, hb: 0.12, y: -0.25, n: 6 },
    { z: -2, w: 1.15, ht: 0.05, hb: 0.5, y: -0.25, n: 6 },
    { z: 8, w: 1.2, ht: 0.05, hb: 0.55, y: -0.25, n: 6 },
    { z: 10.6, w: 1.1, ht: 0.05, hb: 0.45, y: -0.25, n: 5 }
  ], { radial: 28, samples: 50 });
  mesh(inlet, belly, g);
  mesh(loft([
    { z: -7.6, w: 0.02, ht: 0.02, hb: 0.02, y: 0.3 },
    { z: -6.6, w: 0.3, ht: 0.22, hb: 0.03, y: 0.42 },
    { z: -5.2, w: 0.32, ht: 0.22, hb: 0.03, y: 0.5 },
    { z: -4.2, w: 0.03, ht: 0.03, hb: 0.03, y: 0.55 }
  ], { radial: 24, samples: 24 }), glass(0x262012), g);
  const f = fin([{ x: 0, y: 0, z: 6.6, c: 4.2, t: 0.035 }, { x: 2.6, y: 0, z: 9.8, c: 1.3, t: 0.03 }],
    { cant: 0.5, offset: [3.3, 0.7, 0], controls: [{ from: 0, to: 1, hinge: 0.72 }], mirror: true });
  mesh(f.geo, sk, g);
  for (const s of f.surfaces) addSurface(g, s, sk, 'rudder');
  const e = wing([{ x: 1.4, y: -0.02, z: 10.9, c: 1.1, t: 0.03 }, { x: 5.7, y: -0.02, z: 10.9, c: 1.0, t: 0.03 }], { controls: [{ from: 0, to: 1, hinge: 0.04 }] });
  mesh(e.geo, sk, g);
  for (const s of e.surfaces) addSurface(g, s, sk, 'elevon');
  nozzle(g, 0, -0.5, 10.6, 0.85, 0.9, 0x404246);
  gear(g, [[0, -6, 0.4], [-1.8, 5, 0.5], [1.8, 5, 0.5]], 1.9);
  lights(g, { left: [-6.0, 0, 11], right: [6.0, 0, 11], strobes: [[0, -0.8, 2]] });
  return g;
}

// Umbra: stealth flying-wing bomber. A lambda planform with thick blended centre sections, buried engines with
// dorsal intakes and trailing-edge exhaust slots, split elevons. 52 m span.
export function umbra() {
  const g = base();
  const sk = skin(0x3b3e44, { rough: 0.8, metal: 0.12, bump: 0.4 });
  const dark = skin(0x23262b, { rough: 0.85, metal: 0.1 });
  const w = wing([
    { x: 0, y: 0, z: -10.5, c: 17, t: 0.16, m: 0.01 },
    { x: 3.2, y: 0.02, z: -8.2, c: 14.4, t: 0.15, m: 0.01 },
    { x: 9, y: 0.1, z: -3.6, c: 9.6, t: 0.11, m: 0.01 },
    { x: 16, y: 0.22, z: 1.4, c: 4.8, t: 0.09 },
    { x: 26, y: 0.45, z: 8.6, c: 2.0, t: 0.08 }
  ], { controls: [{ from: 2, to: 4, hinge: 0.74 }], chordSamples: 28, spanSamples: 6, panelTex: 0.6 });
  mesh(w.geo, sk, g);
  for (const s of w.surfaces) addSurface(g, s, sk, 'elevon');
  // cockpit hump and engine nacelles blended into the upper surface
  mesh(loft([
    { z: -10.2, w: 0.1, ht: 0.05, hb: 0.05, y: 1.1 },
    { z: -8.4, w: 1.5, ht: 0.75, hb: 0.1, y: 1.15, n: 2.4 },
    { z: -5.5, w: 1.9, ht: 0.85, hb: 0.1, y: 1.2, n: 2.6 },
    { z: -2.5, w: 1.6, ht: 0.55, hb: 0.1, y: 1.15, n: 2.6 },
    { z: 1, w: 0.2, ht: 0.05, hb: 0.05, y: 1.0 }
  ], { radial: 32, samples: 40 }), sk, g);
  const windows = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.28, 0.9), glass(0x0c0d10));
  windows.position.set(0, 1.85, -8.4);
  windows.rotation.x = -0.45;
  g.add(windows);
  for (const s of [-1, 1]) {
    const hump = loft([
      { z: -6.5, w: 0.2, ht: 0.05, hb: 0.05, y: 0.9 },
      { z: -4.8, w: 1.25, ht: 0.75, hb: 0.1, y: 0.9, n: 2.6 },
      { z: 1.5, w: 1.3, ht: 0.7, hb: 0.1, y: 0.85, n: 2.6 },
      { z: 5, w: 0.6, ht: 0.15, hb: 0.05, y: 0.75 }
    ], { radial: 28, samples: 36 });
    hump.translate(s * 3.4, 0, 0);
    mesh(hump, sk, g);
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.55), new THREE.MeshBasicMaterial({ color: 0x050505 }));
    mouth.position.set(s * 3.4, 1.25, -4.85);
    mouth.rotation.set(-0.35, Math.PI, 0);
    g.add(mouth);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 1.0), dark);
    slot.position.set(s * 3.4, 0.55, 5.6);
    g.add(slot);
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x220a00, emissive: 0xff5a10, emissiveIntensity: 0.15 });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.12), glowMat);
    glow.position.set(s * 3.4, 0.55, 6.11);
    g.add(glow);
    g.userData.hot.push(glowMat);
  }
  gear(g, [[0, -6.5, 0.55], [-4.2, 1, 0.65, true], [4.2, 1, 0.65, true]], 2.9);
  lights(g, { left: [-26, 0.45, 9.6], right: [26, 0.45, 9.6], strobes: [[0, -0.9, 0]] });
  return g;
}

// Atlas Heavy: a four-engine wide-body airliner in Slop Air colours. 72 m long, 78 m span.
function liveryTexture() {
  const c = document.createElement('canvas');
  c.width = 4096; c.height = 512;
  const g = c.getContext('2d');
  // v (rows) runs round the fuselage from the right side (0) over the top (0.25) to the left (0.5) and under
  g.fillStyle = '#f4f6f8';
  g.fillRect(0, 0, 4096, 512);
  g.fillStyle = '#9ea4aa';
  g.fillRect(0, 300, 4096, 170); // belly
  const stripe = (v, h, col) => { g.fillStyle = col; g.fillRect(0, v * 512 - h / 2, 4096, h); };
  for (const side of [0.04, 0.46]) {
    stripe(side - 0.035, 14, '#1d4c8f');
    stripe(side - 0.055, 6, '#e8a21c');
    // cabin windows from door 1 to the tail
    g.fillStyle = '#1c2026';
    for (let x = 420; x < 3300; x += 26) {
      if ((x > 1260 && x < 1310) || (x > 2200 && x < 2250)) continue; // doors
      g.beginPath();
      g.ellipse(x, side * 512 + 2, 6, 9, 0, 0, Math.PI * 2);
      g.fill();
    }
    // doors
    g.strokeStyle = 'rgba(40,40,40,0.6)';
    g.lineWidth = 3;
    for (const x of [300, 1285, 2225, 3360]) g.strokeRect(x - 16, side * 512 - 30, 32, 60);
  }
  // titles on both sides (the left side drawn mirrored so it reads correctly)
  g.font = '700 64px system-ui, sans-serif';
  g.fillStyle = '#1d4c8f';
  g.fillText('SLOP AIR', 900, 0.11 * 512 + 22);
  g.save();
  g.scale(-1, 1);
  g.fillText('SLOP AIR', -900 - g.measureText('SLOP AIR').width, 0.39 * 512 + 22);
  g.restore();
  // cockpit windows near the nose, both sides
  g.fillStyle = '#14171c';
  for (const v of [0.07, 0.43]) g.fillRect(70, v * 512 - 14, 90, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function atlasHeavy() {
  const g = base();
  const paint = new THREE.MeshPhysicalMaterial({ map: liveryTexture(), roughness: 0.32, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  const white = skin(0xf2f4f6, { rough: 0.35, metal: 0.08, clearcoat: 0.6, bump: 0.25 });
  const grey = skin(0xb4b9be, { rough: 0.4, metal: 0.55 });
  const blue = skin(0x1d4c8f, { rough: 0.35, metal: 0.1, clearcoat: 0.6, bump: 0.2 });
  mesh(loft([
    { z: -36, w: 0.05, ht: 0.05, hb: 0.05, y: -0.6 },
    { z: -35.2, w: 1.2, ht: 1.0, hb: 1.2, y: -0.5 },
    { z: -33.5, w: 2.3, ht: 2.2, hb: 2.4, y: -0.25 },
    { z: -30, w: 3.1, ht: 3.2, hb: 3.3, y: 0 },
    { z: -26, w: 3.3, ht: 3.55, hb: 3.45, y: 0 },
    { z: 18, w: 3.3, ht: 3.55, hb: 3.45, y: 0 },
    { z: 26, w: 2.7, ht: 2.8, hb: 2.2, y: 0.8 },
    { z: 32, w: 1.6, ht: 1.7, hb: 1.0, y: 1.8 },
    { z: 36, w: 0.5, ht: 0.5, hb: 0.4, y: 2.4 }
  ], { radial: 56, samples: 140 }), paint, g);
  // wing-body fairing
  mesh(loft([
    { z: -10, w: 0.5, ht: 0.3, hb: 0.3, y: -2.8 },
    { z: -6, w: 3.6, ht: 1.0, hb: 1.1, y: -2.6, n: 2.6 },
    { z: 8, w: 3.7, ht: 1.0, hb: 1.2, y: -2.6, n: 2.6 },
    { z: 14, w: 0.6, ht: 0.3, hb: 0.3, y: -2.4 }
  ], { radial: 36, samples: 40 }), grey, g);
  const w = wing([
    { x: 3.0, y: -2.6, z: -8.5, c: 15.5, t: 0.14, m: 0.02 },
    { x: 14, y: -1.75, z: 1.8, c: 8.2, t: 0.115, m: 0.02 },
    { x: 38.6, y: 0.4, z: 15, c: 3.3, t: 0.09, m: 0.015 }
  ], { controls: [{ from: 0, to: 1, hinge: 0.72, name: 'flap' }, { from: 1, to: 2, hinge: 0.75, name: 'aileron' }], chordSamples: 26, panelTex: 0.4 });
  mesh(w.geo, white, g);
  for (const s of w.surfaces) addSurface(g, s, white, s.name === 'flap' ? 'flap' : 'aileron');
  // winglets
  const wl = fin([{ x: 0, y: 0, z: 14.6, c: 3.2, t: 0.09 }, { x: 3.6, y: 0, z: 17.2, c: 1.3, t: 0.08 }], { cant: 0.1, offset: [38.6, 0.4, 0], mirror: true });
  mesh(wl.geo, blue, g);
  const hs = wing([{ x: 0.8, y: 1.4, z: 25.5, c: 7.2, t: 0.1 }, { x: 12.5, y: 2.2, z: 31.5, c: 2.6, t: 0.09 }], { controls: [{ from: 0, to: 1, hinge: 0.7 }], panelTex: 0.5 });
  mesh(hs.geo, white, g);
  for (const s of hs.surfaces) addSurface(g, s, white, 'elevator');
  const vf = fin([{ x: 0, y: 0, z: 23.5, c: 10.5, t: 0.11 }, { x: 13.5, y: 0, z: 32, c: 3.8, t: 0.1 }], { offset: [0, 2.6, 0], controls: [{ from: 0, to: 1, hinge: 0.7 }] });
  mesh(vf.geo, blue, g);
  for (const s of vf.surfaces) addSurface(g, s, blue, 'rudder');
  // four high-bypass nacelles on pylons
  const fanMat = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.4, metalness: 0.8 });
  for (const x of [-22, -12, 12, 22]) {
    const ax = Math.abs(x);
    const leZ = -8.5 + (ax - 3) * (ax < 14 ? 10.3 / 11 : 0) + (ax >= 14 ? 10.3 + (ax - 14) * (13.2 / 24.6) : 0);
    const wy = ax < 14 ? -2.6 + (ax - 3) * (0.85 / 11) : -1.75 + (ax - 14) * (2.15 / 24.6);
    const z0 = leZ - 4.2, y0 = wy - 2.2;
    const nac = revolve([[0, 1.32], [0.25, 1.52], [1.0, 1.6], [4.6, 1.5], [6.0, 1.1], [6.8, 0.85], [7.8, 0.4]], 36, 3);
    nac.translate(x, y0, z0);
    mesh(nac, white, g);
    const lip = revolve([[0, 1.3], [0.12, 1.38]], 36);
    lip.translate(x, y0, z0 - 0.02);
    mesh(lip, grey, g);
    const fan = new THREE.Mesh(new THREE.CircleGeometry(1.3, 36), fanMat);
    fan.position.set(x, y0, z0 + 0.5);
    fan.rotation.y = Math.PI;
    g.add(fan);
    const spinner = revolve([[0, 0.02], [0.5, 0.35], [0.9, 0.42]], 20);
    spinner.translate(x, y0, z0 + 0.1);
    mesh(spinner, grey, g);
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.8, 6.5), white);
    pylon.position.set(x, y0 + 1.6, z0 + 3.8);
    g.add(pylon);
  }
  gear(g, [[0, -28.5, 0.6], [-2.8, 2, 0.7, true], [2.8, 2, 0.7, true], [-5.6, 0, 0.7, true], [5.6, 0, 0.7, true]], 3.7);
  lights(g, { left: [-38.6, 0.4, 16], right: [38.6, 0.4, 16], tail: [0, 2.4, 36.2], strobes: [[-38.6, 0.4, 17.5], [38.6, 0.4, 17.5], [0, 2.4, 36.4]], beacons: [[0, 3.6, -6], [0, -3.5, 4]] });
  return g;
}

export const AIRCRAFT_MODELS = { kestrel, nightglass, halcyon, umbra, atlasHeavy, redViper };

// Each frame: move the control surfaces with the controls, blink the lights, glow the nozzles, light the plumes
export function animateAircraft(model, { pitch = 0, roll = 0, yaw = 0, throttle = 0.6, afterburner = false, flaps = false, alt = 0 }, t) {
  const ud = model.userData;
  for (const s of ud.surfaces || []) {
    const k = 0.32;
    let d = 0; // deflection, trailing edge down positive
    if (s.role === 'aileron') d = -s.side * k * roll;
    else if (s.role === 'elevator') d = -k * pitch;
    else if (s.role === 'elevon') d = -k * pitch - s.side * k * roll;
    else if (s.role === 'canard') d = k * 0.8 * pitch;
    else if (s.role === 'flap') d = flaps ? 0.55 : 0;
    let angle = s.side * d;
    if (s.role === 'rudder') angle = 0.35 * yaw;
    if (s.role === 'ruddervator') angle = -s.side * k * pitch + 0.3 * yaw;
    s.pivot.quaternion.setFromAxisAngle(s.axis, angle);
  }
  const L = ud.lights;
  if (L) {
    const strobe = (t % 1.2) < 0.06 || ((t + 0.15) % 1.2) < 0.06;
    for (const s of L.strobes) s.visible = strobe;
    const beacon = (t % 1.0) < 0.15;
    for (const s of L.beacons) s.visible = beacon;
  }
  const heat = afterburner ? 1 : Math.max(0, (throttle - 0.3) / 0.6);
  for (const m of ud.hot || []) m.emissiveIntensity = 0.15 + heat * (afterburner ? 4 : 1.5);
  for (const p of ud.plumes || []) {
    const { core, diamonds } = p.userData;
    const on = afterburner ? 1 : 0;
    core.opacity = on * (0.55 + Math.random() * 0.15);
    core.color.setHSL(alt > 15000 ? 0.6 : 0.07, 1, 0.62);
    diamonds.forEach((dm, i) => { dm.opacity = on * (0.5 - i * 0.1) * (0.85 + Math.random() * 0.3); });
    p.scale.z = 0.9 + Math.random() * 0.2;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Real aircraft from public-domain NASA models (NASA 3D Resources, github.com/nasa/NASA-3D-Resources), baked into
// this frame and simplified offline (flight/models). NASA markings are not used; NASA does not endorse this game.


const gltfCache = new Map();
function loadModel(url) {
  if (!gltfCache.has(url)) gltfCache.set(url, new GLTFLoader().loadAsync(url));
  return gltfCache.get(url);
}

// A group that fills itself with the model when it arrives; `dress(group, scene)` adds materials and parts
function fromFile(url, dress) {
  const g = base();
  loadModel(url).then((gltf) => {
    const scene = gltf.scene.clone(true);
    scene.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
    });
    g.add(scene);
    dress(g, scene);
  }).catch((err) => console.error('[aircraft] could not load', url, err));
  return g;
}

// Thermal protection: black tiles under the belly and round the leading edges, white blankets on top
function orbiterMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xf3f2ee, roughness: 0.78, metalness: 0.02 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjN;\nvarying vec3 vObjP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjN = normal;\nvObjP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjN;\nvarying vec3 vObjP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float belly = smoothstep(-0.02, -0.3, normalize(vObjN).y);
        float noseCap = smoothstep(-15.5, -17.5, vObjP.z);
        float tiles = max(belly, noseCap * 0.85);
        // a faint tile grid on the black areas
        vec2 tg = abs(fract(vObjP.xz / 0.16) - 0.5);
        float grid = 1.0 - smoothstep(0.42, 0.5, max(tg.x, tg.y)) * 0.25;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.035, 0.04) * grid, tiles);`);
  };
  m.customProgramCacheKey = () => 'orbiter-tps';
  return m;
}

function plume(group, x, y, z, r) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffd8a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  p.add(new THREE.Mesh(new THREE.ConeGeometry(r, r * 11, 20, 1, true).rotateX(-Math.PI / 2).translate(0, 0, r * 5.5), coreMat));
  const diamonds = [];
  for (let k = 1; k <= 4; k++) {
    const dm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const d = new THREE.Mesh(new THREE.SphereGeometry(r * 0.38, 12, 8), dm);
    d.scale.set(1, 1, 1.7);
    d.position.z = r * 2 * k;
    p.add(d);
    diamonds.push(dm);
  }
  p.userData = { core: coreMat, diamonds };
  p.traverse((o) => { o.frustumCulled = false; });
  group.add(p);
  group.userData.plumes.push(p);
}

// The Space Shuttle orbiter: 37.2 m long, 23.8 m span (NASA 3D Resources, "Space Shuttle (C)")
export function spaceShuttle() {
  return fromFile('./models/nasa-space-shuttle.glb', (g, scene) => {
    const tps = orbiterMaterial();
    scene.traverse((o) => { if (o.isMesh) o.material = tps; });
    // the three main engines and the two orbital manoeuvring engines
    for (const [x, y] of [[0, 0.6], [-1.35, -1.6], [1.35, -1.6]]) plume(g, x, y, 18.9, 1.1);
    for (const x of [-2.6, 2.6]) plume(g, x, 2.4, 18.4, 0.35);
    const gearGroup = new THREE.Group();
    gearGroup.position.y = -6.9; // the belly (measured on the model)
    g.add(gearGroup);
    gear(gearGroup, [[0, -11.5, 0.45], [-3.4, 3.2, 0.62, false], [3.4, 3.2, 0.62, false]], 2.0);
    g.userData.gear = gearGroup.userData.gear;
    lights(g, { left: [-12, -3.6, 9], right: [12, -3.6, 9] });
  });
}

// NASA's X-57 Maxwell: an all-electric research plane, 9.6 m span, 12 high-lift and 2 cruise propellers
export function x57() {
  return fromFile('./models/nasa-x57.glb', (g, scene) => {
    const white = new THREE.MeshPhysicalMaterial({ color: 0xf4f6f8, roughness: 0.32, metalness: 0.05, clearcoat: 0.7, clearcoatRoughness: 0.2 });
    scene.traverse((o) => { if (o.isMesh) o.material = white; });
    const gearGroup = new THREE.Group();
    gearGroup.position.y = -1.15; // the belly (measured on the model)
    g.add(gearGroup);
    gear(gearGroup, [[0, -2.4, 0.2], [-1.0, 0.4, 0.26], [1.0, 0.4, 0.26]], 0.7);
    g.userData.gear = gearGroup.userData.gear;
    lights(g, { left: [-4.85, 0.1, 0.4], right: [4.85, 0.1, 0.4], tail: [0, 1.2, 3.6], strobes: [[0, 1.3, 3.4]] });
  });
}

Object.assign(AIRCRAFT_MODELS, { spaceShuttle, x57 });
