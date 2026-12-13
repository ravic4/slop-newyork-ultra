// Procedural models: original aircraft, ground vehicles and ships. Every model's nose points to -z, up is +y, units
// are metres. Each returns a THREE.Group with named parts the simulation animates: `flames` (afterburner cones),
// `gear` (landing gear), `turret` and `barrel` on armour.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const mat = (color, roughness = 0.5, metalness = 0.3, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

// A body of revolution along z from a profile of [z, radius] points (z increasing toward the tail)
function lathe(profile, segments = 16, scaleY = 1) {
  const pts = profile.map(([z, r]) => new THREE.Vector2(Math.max(0.001, r), z));
  const g = new THREE.LatheGeometry(pts, segments);
  // Lathe spins around y; lay it along z
  g.rotateX(Math.PI / 2);
  g.scale(1, scaleY, 1);
  return g;
}

// Mirroring turns triangles inside out: swap two corners of each (ExtrudeGeometry is non-indexed)
function flipWinding(g) {
  for (const name of ['position', 'normal', 'uv']) {
    const a = g.attributes[name];
    if (!a) continue;
    const n = a.itemSize, arr = a.array;
    for (let i = 0; i < a.count; i += 3) {
      for (let k = 0; k < n; k++) {
        const t = arr[(i + 1) * n + k];
        arr[(i + 1) * n + k] = arr[(i + 2) * n + k];
        arr[(i + 2) * n + k] = t;
      }
    }
  }
  g.computeVertexNormals();
}

// A flat lifting surface from a planform outline of [x, z] points (right half or whole), `t` thick, at height y
function surface(outline, t, y = 0, mirror = true) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const make = (s) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: true, bevelThickness: t * 0.4, bevelSize: t * 0.6, bevelSegments: 1 });
    g.rotateX(Math.PI / 2); // shape x,y -> x,z ; extrusion along -y
    g.translate(0, y + t / 2, 0);
    if (s < 0) { g.scale(-1, 1, 1); flipWinding(g); }
    return g;
  };
  return mirror ? mergeGeometries([make(1), make(-1)]) : make(1);
}

// A fin from a side outline [z, y] points, rotated about z by `cant` (radians from vertical) and offset x
function fin(outline, t, x = 0, cant = 0) {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
  g.translate(0, 0, -t / 2);
  g.rotateY(-Math.PI / 2); // shape (z, y) plane -> world z,y
  g.rotateZ(cant);
  g.translate(x, 0, 0);
  return g;
}

function flameCone(radius, length) {
  const g = new THREE.ConeGeometry(radius, length, 16, 1, true);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, length / 2);
  const m = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}

function gear(group, points, height, wheelR) {
  const g = new THREE.Group();
  g.name = 'gear';
  const strutMat = mat(0x8a8d90, 0.4, 0.8);
  const tyreMat = mat(0x151515, 0.9, 0);
  for (const [x, z] of points) {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, height, 6), strutMat);
    strut.position.set(x, -height / 2, z);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, wheelR * 0.8, 12), tyreMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(x, -height + wheelR * 0.2, z);
    g.add(strut, wheel);
  }
  group.add(g);
  group.userData.gear = g;
}

function finish(group, parts, flames) {
  for (const [geo, m] of parts) {
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = true;
    group.add(mesh);
  }
  group.userData.flames = flames;
  for (const f of flames) group.add(f);
  return group;
}

// --- Kestrel: stealth multirole fighter (canard delta, V-tail, one engine). 15.4 m long, 10.2 m span
export function kestrel(paint = 0x6c7278) {
  const g = new THREE.Group();
  const skin = mat(paint, 0.62, 0.25);
  const glass = mat(0x2a2410, 0.08, 0.9, { emissive: 0x1a1404, emissiveIntensity: 0.4 });
  const dark = mat(0x2b2d30, 0.7, 0.4);
  const body = lathe([[-7.7, 0.05], [-6.6, 0.45], [-5, 0.82], [-2.5, 1.05], [1, 1.12], [4.6, 0.98], [7.0, 0.62], [7.7, 0.55]], 8, 0.78);
  const canopy = lathe([[-5.6, 0.05], [-4.8, 0.42], [-3.4, 0.55], [-2.0, 0.42], [-1.0, 0.05]], 12, 0.9);
  canopy.translate(0, 0.62, 0);
  const wing = surface([[0.9, -1.0], [5.1, 3.8], [5.1, 5.0], [0.9, 5.2]], 0.16, -0.1);
  const canard = surface([[0.8, -4.6], [2.6, -3.0], [2.6, -2.6], [0.8, -2.5]], 0.08, 0.15);
  const tail = mergeGeometries([
    fin([[4.4, 0], [6.6, 2.6], [7.4, 2.6], [7.5, 0]], 0.1, 0.7, -0.72),
    fin([[4.4, 0], [6.6, 2.6], [7.4, 2.6], [7.5, 0]], 0.1, -0.7, 0.72)
  ]);
  const intake = new THREE.BoxGeometry(2.6, 0.7, 2.6);
  intake.translate(0, -0.55, -1.8);
  const nozzle = new THREE.CylinderGeometry(0.5, 0.58, 0.9, 12, 1, true);
  nozzle.rotateX(Math.PI / 2);
  nozzle.translate(0, -0.05, 8.0);
  const flame = flameCone(0.48, 6);
  flame.position.set(0, -0.05, 8.3);
  finish(g, [[body, skin], [canopy, glass], [wing, skin], [canard, skin], [tail, skin], [intake, skin], [nozzle, dark]], [flame]);
  gear(g, [[0, -4.6], [-1.6, 1.2], [1.6, 1.2]], 1.7, 0.36);
  return g;
}

// --- Nightglass: hypersonic reconnaissance jet (slim body, one big ventral engine, aft delta). 30 m, 15 m span
export function nightglass() {
  const g = new THREE.Group();
  const skin = mat(0x101114, 0.55, 0.35);
  const glass = mat(0x1a1d22, 0.05, 0.9);
  const ti = mat(0x3a3a3c, 0.4, 0.8);
  const body = lathe([[-15, 0.02], [-12, 0.5], [-8, 0.95], [-2, 1.15], [6, 1.1], [12, 0.85], [15, 0.6]], 16, 0.8);
  const canopy = lathe([[-10.8, 0.02], [-9.8, 0.42], [-8.4, 0.46], [-7.2, 0.02]], 12, 0.7);
  canopy.translate(0, 0.72, 0);
  const pod = lathe([[-3, 0.2], [-1.5, 1.05], [10, 1.25], [13.5, 1.2]], 16, 0.85);
  pod.translate(0, -1.55, 0);
  const wing = surface([[0.8, -2], [7.5, 9.5], [7.5, 11.2], [0.8, 12.6]], 0.14, -0.6);
  const fins = mergeGeometries([
    fin([[9.4, 0], [11.4, 2.4], [12.6, 2.4], [12.4, 0]], 0.1, 7.2, -0.12),
    fin([[9.4, 0], [11.4, 2.4], [12.6, 2.4], [12.4, 0]], 0.1, -7.2, 0.12)
  ]);
  fins.translate(0, -0.55, 0);
  const flame = flameCone(1.05, 10);
  flame.position.set(0, -1.55, 13.6);
  finish(g, [[body, skin], [canopy, glass], [pod, ti], [wing, skin], [fins, skin]], [flame]);
  gear(g, [[0, -9], [-2.2, 4], [2.2, 4]], 2.6, 0.5);
  return g;
}

// --- Halcyon: hypersonic strike demonstrator, a waverider (flat belly, knife-edge wedge, twin canted fins). 24 m
export function halcyon() {
  const g = new THREE.Group();
  const skin = mat(0x2e3136, 0.5, 0.4, { side: THREE.DoubleSide });
  const belly = mat(0x15161a, 0.7, 0.2);
  // the wedge: a pointed nose, a flat bottom, a raised spine
  const v = [
    0, 0.0, -12, // nose
    -6.2, -0.2, 11, 6.2, -0.2, 11, // trailing corners (bottom)
    0, 1.9, 7, // spine top
    0, -0.6, 10.5 // belly keel
  ];
  const idx = [0, 3, 1, 0, 2, 3, 1, 3, 2, 0, 1, 4, 0, 4, 2, 1, 2, 4];
  const wedge = new THREE.BufferGeometry();
  wedge.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  wedge.setIndex(idx);
  wedge.computeVertexNormals();
  const flat = wedge.toNonIndexed();
  flat.computeVertexNormals();
  const fins = mergeGeometries([
    fin([[6.5, 0], [9.6, 2.6], [10.8, 2.6], [11, 0]], 0.1, 3.4, -0.5),
    fin([[6.5, 0], [9.6, 2.6], [10.8, 2.6], [11, 0]], 0.1, -3.4, 0.5)
  ]);
  const inlet = new THREE.BoxGeometry(2.4, 0.6, 9);
  inlet.translate(0, -0.65, 4);
  const flame = flameCone(0.9, 9);
  flame.position.set(0, -0.6, 11.2);
  finish(g, [[flat, skin], [fins, skin], [inlet, belly]], [flame]);
  gear(g, [[0, -6], [-1.8, 5], [1.8, 5]], 1.9, 0.45);
  return g;
}

// --- Umbra: long-range stealth bomber, a lambda flying wing (swept leading edge, cranked trailing edge). 52 m span
export function umbra() {
  const g = new THREE.Group();
  const skin = mat(0x3a3d43, 0.75, 0.15);
  const dark = mat(0x22252a, 0.8, 0.1);
  const wing = surface([[0, -10], [26, 8.5], [26, 10.5], [16, 6.0], [9, 8.6], [0, 6.5]], 0.5, 0);
  const hump = lathe([[-10, 0.05], [-7, 1.6], [-2, 2.3], [3, 2.0], [6.5, 0.6]], 16, 0.55);
  hump.translate(0, 0.2, 0);
  const cockpit = new THREE.BoxGeometry(2.2, 0.35, 1.2);
  cockpit.translate(0, 1.3, -6.4);
  const vents = new THREE.BoxGeometry(9, 0.3, 1.6);
  vents.translate(0, 0.75, 1.5);
  const flames = [-2.6, 2.6].map((x) => {
    const f = flameCone(0.7, 5);
    f.position.set(x, 0.5, 6.4);
    return f;
  });
  finish(g, [[wing, skin], [hump, skin], [cockpit, mat(0x0c0d10, 0.1, 0.9)], [vents, dark]], flames);
  gear(g, [[0, -6], [-4, 1], [4, 1]], 2.8, 0.6);
  return g;
}

// --- Atlas Heavy: a four-engine wide-body airliner in Slop Air colours. 72 m long, 78 m span
export function atlasHeavy() {
  const g = new THREE.Group();
  const white = mat(0xf2f4f6, 0.35, 0.15);
  const blue = mat(0x1d4c8f, 0.35, 0.2);
  const grey = mat(0x9aa0a6, 0.45, 0.6);
  const body = lathe([[-36, 0.1], [-34, 2.4], [-30, 3.3], [-24, 3.5], [20, 3.5], [30, 2.6], [36, 0.8]], 24, 1.08);
  const belly = lathe([[-28, 3.52], [24, 3.52]], 24, 1.08);
  belly.scale(1, 0.25, 1);
  belly.translate(0, -2.4, 0);
  const wing = surface([[2.2, -6], [39, 12.5], [39, 15], [2.2, 8]], 0.55, -2.3);
  const htail = surface([[0.5, 25], [12, 32], [12, 34], [0.5, 34]], 0.3, 1.2);
  const vtail = fin([[24, 0], [32, 14], [35.5, 14], [35.5, 0]], 0.5, 0, 0);
  vtail.translate(0, 2.8, 0);
  const engines = [];
  for (const x of [-21, -11, 11, 21]) {
    const e = lathe([[-2.8, 1.4], [-2.2, 1.55], [1.6, 1.45], [2.8, 0.9]], 16);
    e.translate(x, -3.6, Math.abs(x) * 0.42 - 3.5);
    engines.push(e);
  }
  const stripe = lathe([[-30, 3.36], [26, 3.56]], 24, 1.08);
  stripe.scale(1.002, 0.12, 1);
  finish(g, [[body, white], [belly, grey], [wing, white], [htail, white], [vtail, blue], [mergeGeometries(engines), grey], [stripe, blue]], []);
  gear(g, [[0, -28], [-4.5, 2], [4.5, 2], [-2.2, 4], [2.2, 4]], 3.6, 0.65);
  return g;
}

// --- Red Viper: the opposing force's twin-tail air-superiority fighter. 19 m
export function redViper() {
  const g = new THREE.Group();
  const skin = mat(0x8a8f86, 0.6, 0.25);
  const glass = mat(0x14202a, 0.05, 0.9);
  const body = lathe([[-9.5, 0.03], [-7.5, 0.6], [-4, 1.0], [2, 1.2], [8, 1.0], [9.5, 0.7]], 12, 0.72);
  const canopy = lathe([[-7.2, 0.02], [-6.2, 0.45], [-4.6, 0.5], [-3.6, 0.02]], 12, 0.9);
  canopy.translate(0, 0.6, 0);
  const wing = surface([[1, -1.5], [7.2, 4.5], [7.2, 6.2], [1, 6.4]], 0.15, -0.1);
  const tail = surface([[1.2, 6.5], [4.4, 8.6], [4.4, 9.8], [1.2, 9.6]], 0.1, 0);
  const fins = mergeGeometries([
    fin([[5.4, 0], [7.8, 3.1], [9.0, 3.1], [9.2, 0]], 0.12, 1.5, -0.22),
    fin([[5.4, 0], [7.8, 3.1], [9.0, 3.1], [9.2, 0]], 0.12, -1.5, 0.22)
  ]);
  const flames = [-0.6, 0.6].map((x) => {
    const f = flameCone(0.42, 5);
    f.position.set(x, 0, 9.7);
    return f;
  });
  const star = new THREE.CircleGeometry(0.6, 5);
  star.rotateX(-Math.PI / 2);
  star.translate(4.8, 0.08, 3.6);
  finish(g, [[body, skin], [canopy, glass], [wing, skin], [tail, skin], [fins, skin], [star, mat(0xb01818, 0.5, 0)]], flames);
  return g;
}

// --- Armour, artillery and air defence. `side` colours them: blue force green, red force sand
const sideColor = (side) => (side === 'blue' ? 0x4c5a3a : 0x9c8a62);

export function tank(side) {
  const g = new THREE.Group();
  const c = mat(sideColor(side), 0.85, 0.15);
  const dark = mat(0x23251f, 0.9, 0.1);
  const hull = new THREE.BoxGeometry(3.6, 1.2, 7.8);
  hull.translate(0, 1.1, 0);
  const tracks = mergeGeometries([-1.6, 1.6].map((x) => new THREE.BoxGeometry(0.7, 1.0, 7.6).translate(x, 0.55, 0)));
  const turretG = new THREE.Group();
  turretG.name = 'turret';
  turretG.position.set(0, 1.7, 0.4);
  const turret = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 0.9, 8).translate(0, 0.45, 0), c);
  const barrelG = new THREE.Group();
  barrelG.position.set(0, 0.5, -1.2);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 5.4, 8).rotateX(Math.PI / 2).translate(0, 0, -2.7), c);
  barrelG.add(barrel);
  turretG.add(turret, barrelG);
  g.add(new THREE.Mesh(hull, c), new THREE.Mesh(tracks, dark), turretG);
  g.userData.turret = turretG;
  g.userData.barrel = barrelG;
  g.userData.muzzle = new THREE.Vector3(0, 0, -5.4);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function howitzer(side) {
  const g = new THREE.Group();
  const c = mat(sideColor(side), 0.85, 0.15);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.8, 0.5, 10).translate(0, 0.25, 0), c);
  const trails = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.BoxGeometry(0.3, 0.3, 4).rotateY(s * 0.3).translate(s * 0.6, 0.2, 2))), c);
  const turretG = new THREE.Group();
  turretG.name = 'turret';
  turretG.position.y = 0.9;
  const barrelG = new THREE.Group();
  barrelG.add(new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 6.5, 8).rotateX(Math.PI / 2).translate(0, 0, -3), c));
  barrelG.rotation.x = 0.6;
  turretG.add(new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.4), c), barrelG);
  g.add(base, trails, turretG);
  g.userData.turret = turretG;
  g.userData.barrel = barrelG;
  g.userData.muzzle = new THREE.Vector3(0, 0, -6.2);
  return g;
}

export function aaGun(side) {
  const g = new THREE.Group();
  const c = mat(sideColor(side), 0.85, 0.15);
  g.add(new THREE.Mesh(new THREE.BoxGeometry(3, 1, 5).translate(0, 0.5, 0), c));
  const turretG = new THREE.Group();
  turretG.position.y = 1.4;
  const barrelG = new THREE.Group();
  barrelG.add(new THREE.Mesh(mergeGeometries([-0.3, 0.3].map((x) => new THREE.CylinderGeometry(0.06, 0.06, 3, 6).rotateX(Math.PI / 2).translate(x, 0, -1.5))), mat(0x2a2a2a, 0.5, 0.7)));
  turretG.add(new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.8, 1.4), c), barrelG);
  g.add(turretG);
  g.userData.turret = turretG;
  g.userData.barrel = barrelG;
  g.userData.muzzle = new THREE.Vector3(0, 0, -3);
  return g;
}

export function samLauncher(side) {
  const g = new THREE.Group();
  const c = mat(sideColor(side), 0.85, 0.15);
  g.add(new THREE.Mesh(new THREE.BoxGeometry(3, 1.4, 8).translate(0, 0.9, 0), c));
  const turretG = new THREE.Group();
  turretG.position.y = 1.8;
  const barrelG = new THREE.Group();
  barrelG.rotation.x = 0.7;
  barrelG.add(new THREE.Mesh(mergeGeometries([-0.5, 0.5].map((x) => new THREE.CylinderGeometry(0.3, 0.3, 6, 8).rotateX(Math.PI / 2).translate(x, 0, -2))), mat(0xd8d8d0, 0.5, 0.2)));
  turretG.add(barrelG);
  g.add(turretG);
  g.userData.turret = turretG;
  g.userData.barrel = barrelG;
  g.userData.muzzle = new THREE.Vector3(0, 0, -5);
  return g;
}

export function truck(side) {
  const g = new THREE.Group();
  const c = mat(sideColor(side), 0.85, 0.1);
  g.add(new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 2.2).translate(0, 1.5, -2.6), c));
  g.add(new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.4, 5.2).translate(0, 1.7, 1.2), mat(0x5d5a48, 0.9, 0)));
  return g;
}

// --- Aircraft carrier: a 330 m flat-top with an angled landing deck and an island. The deck is 20 m above the sea.
export const CARRIER_DECK = { height: 20, halfWidth: 36, front: -165, back: 160 };
export function carrier() {
  const g = new THREE.Group();
  const hullMat = mat(0x5f666e, 0.7, 0.3);
  const deckMat = mat(0x34373b, 0.95, 0.05);
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, -165);
  hullShape.lineTo(20, -120);
  hullShape.lineTo(20, 155);
  hullShape.lineTo(-20, 155);
  hullShape.lineTo(-20, -120);
  hullShape.lineTo(0, -165);
  const hull = new THREE.ExtrudeGeometry(hullShape, { depth: 26, bevelEnabled: false });
  hull.rotateX(Math.PI / 2);
  hull.translate(0, 18, 0);
  const deckShape = new THREE.Shape();
  deckShape.moveTo(-8, -165);
  deckShape.lineTo(36, -150);
  deckShape.lineTo(38, 40);
  deckShape.lineTo(30, 160);
  deckShape.lineTo(-36, 160);
  deckShape.lineTo(-38, -20);
  deckShape.lineTo(-20, -150);
  deckShape.lineTo(-8, -165);
  const deck = new THREE.ExtrudeGeometry(deckShape, { depth: 2, bevelEnabled: false });
  deck.rotateX(Math.PI / 2);
  deck.translate(0, 20, 0);
  const island = new THREE.BoxGeometry(9, 22, 30);
  island.translate(30, 31, 30);
  const mast = new THREE.CylinderGeometry(0.6, 0.8, 14, 6);
  mast.translate(30, 49, 30);
  // painted lines: the angled landing strip and the catapult tracks
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xe8e8e0 });
  const lines = [];
  const strip = (x, z, len, angle) => {
    const l = new THREE.PlaneGeometry(0.6, len);
    l.rotateX(-Math.PI / 2);
    l.rotateY(angle);
    l.translate(x, 20.05, z);
    lines.push(l);
  };
  strip(-10, 60, 200, -0.16);
  strip(-24, 60, 200, -0.16);
  strip(6, -90, 150, 0);
  strip(-12, -90, 150, 0);
  const yellow = new THREE.MeshBasicMaterial({ color: 0xe0c020 });
  const wires = mergeGeometries([95, 105, 115, 125].map((z) => new THREE.PlaneGeometry(26, 0.4).rotateX(-Math.PI / 2).translate(-14, 20.06, z)));
  g.add(
    new THREE.Mesh(hull, hullMat),
    new THREE.Mesh(deck, deckMat),
    new THREE.Mesh(island, hullMat),
    new THREE.Mesh(mast, hullMat),
    new THREE.Mesh(mergeGeometries(lines), lineMat),
    new THREE.Mesh(wires, yellow)
  );
  // the wake
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(50, 400).rotateX(-Math.PI / 2).translate(0, 0.3, 360),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false }));
  g.add(wake);
  g.traverse((o) => { if (o.isMesh) o.receiveShadow = true; });
  return g;
}

export function destroyer() {
  const g = new THREE.Group();
  const m = mat(0x6a7178, 0.7, 0.3);
  const s = new THREE.Shape();
  s.moveTo(0, -78); s.lineTo(9, -40); s.lineTo(9, 75); s.lineTo(-9, 75); s.lineTo(-9, -40); s.lineTo(0, -78);
  const hull = new THREE.ExtrudeGeometry(s, { depth: 12, bevelEnabled: false });
  hull.rotateX(Math.PI / 2);
  hull.translate(0, 9, 0);
  g.add(new THREE.Mesh(hull, m), new THREE.Mesh(new THREE.BoxGeometry(12, 12, 30).translate(0, 15, -5), m));
  // a close-in weapon system ahead of the bridge: the gun the escort shoots aircraft with
  const turretG = new THREE.Group();
  turretG.position.set(0, 22, -24);
  const barrelG = new THREE.Group();
  barrelG.add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 3, 8).rotateX(Math.PI / 2).translate(0, 0, -1.5), mat(0x2a2a2a, 0.5, 0.7)));
  turretG.add(new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, 2.4, 12), mat(0xd8dadc, 0.5, 0.3)), barrelG);
  g.add(turretG);
  // the deck gun forward
  const gun = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 5).translate(0, 10.3, -52), m);
  const gunBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 7, 8).rotateX(Math.PI / 2).translate(0, 10.6, -57.5), m);
  g.add(gun, gunBarrel);
  g.userData.turret = turretG;
  g.userData.barrel = barrelG;
  g.userData.muzzle = new THREE.Vector3(0, 0, -3);
  return g;
}

// (The aircraft now live in aircraft3d.js; these older primitive versions are kept only for reference.)
