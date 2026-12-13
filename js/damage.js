import * as THREE from 'three/webgpu';
import {
  float,
  vec3,
  color,
  attribute,
  uniform,
  uv,
  mix,
  max,
  min,
  abs,
  sign,
  dot,
  cross,
  length,
  normalize,
  smoothstep,
  step,
  pow,
  dFdx,
  dFdy,
  positionGeometry,
  positionLocal,
  positionView,
  normalView,
  mx_noise_float
} from 'three/tsl';

// ULTRA: crash damage. Every car keeps two dents in its own frame (x across, y up, z forward; metres), each a vec4
// (centre x, y, z, depth). Hits deepen a nearby dent or start a new one. The body shader pushes the panels in around
// each dent, crumples them, scrapes the paint back to primer and bare metal, and kills smashed lamps. Badly damaged
// cars smoke from under the hood.

const MAX_DENT = 0.42; // m: the deepest a dent gets
const MERGE_DIST = 0.9; // m: a hit this close to an existing dent deepens it
export const WRECK_DAMAGE = 1.0; // damage at which a car is wrecked
export const SMOKE_DAMAGE = 0.35; // damage from which the hood smokes

export function createDamageState() {
  return { dentA: [0, 0, 0, 0], dentB: [0, 0, 0, 0], damage: 0 };
}

export function resetDamage(d) {
  d.dentA.fill(0);
  d.dentB.fill(0);
  d.damage = 0;
}

// The dent depth (m) a hit closing at `speed` m/s makes in a car of `mass` hit by one of `otherMass`
export function dentDepth(speed, mass = 1600, otherMass = 1600) {
  const share = (2 * otherMass) / (mass + otherMass);
  return Math.min(0.32, Math.max(0, (speed - 1.5) * 0.026 * share));
}

// A hit at world (wx, wy, wz) on a body at (cx, cz) heading `yaw` (model +z forward), `depth` m deep.
// Returns the damage added.
export function addDent(d, wx, wy, wz, cx, cz, yaw, depth, halfWidth = 0.9, halfLength = 2.3) {
  if (!(depth > 0.005)) return 0;
  const dx = wx - cx, dz = wz - cz;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const lx = Math.max(-halfWidth, Math.min(halfWidth, dx * c - dz * s));
  const lz = Math.max(-halfLength, Math.min(halfLength, dx * s + dz * c));
  const ly = Math.max(0.35, Math.min(1.2, wy));
  const near = (v) => v[3] > 0 && Math.hypot(v[0] - lx, v[1] - ly, v[2] - lz) < MERGE_DIST;
  let slot = near(d.dentA) ? d.dentA : near(d.dentB) ? d.dentB : null;
  if (slot) {
    // deepen it, its centre drifting toward the new hit
    const w = depth / (slot[3] + depth);
    slot[0] += (lx - slot[0]) * w;
    slot[1] += (ly - slot[1]) * w;
    slot[2] += (lz - slot[2]) * w;
    slot[3] = Math.min(MAX_DENT, slot[3] + depth * 0.8);
  } else {
    slot = d.dentA[3] <= d.dentB[3] ? d.dentA : d.dentB;
    const keep = slot[3];
    slot[0] = lx; slot[1] = ly; slot[2] = lz;
    slot[3] = Math.min(MAX_DENT, Math.max(depth, keep * 0.5 + depth));
  }
  const added = depth * 2.2; // a hard 25 mph hit (~0.25 m) smokes; a second one wrecks
  d.damage = Math.min(1.5, d.damage + added);
  return added;
}

// ---------------------------------------------------------------------------------------------------------------
// Shader side

// Per-instance dent attributes for instanced traffic, or uniforms for a single car (the player's taxi)
export function dentInputs(fixed) {
  if (fixed) {
    const a = uniform(new THREE.Vector4(0, 0, 0, 0));
    const b = uniform(new THREE.Vector4(0, 0, 0, 0));
    return { a, b, uniforms: { dentA: a, dentB: b } };
  }
  return { a: attribute('carDentA', 'vec4'), b: attribute('carDentB', 'vec4'), uniforms: null };
}

// 0..1: how far into dent d the point p is (flattened vertically, so dents spread along the panels)
const dentMask = (d, p) => {
  const radius = d.w.mul(2.4).add(0.42);
  const dist = length(p.sub(d.xyz).mul(vec3(1.0, 1.4, 1.0)));
  return smoothstep(radius, radius.mul(0.1), dist).mul(step(0.002, d.w));
};

// The inward push of dent d at p: toward the car's centre line, slightly down, crumpled by noise
const dentPush = (d, p, m) => {
  const inward = normalize(vec3(d.x.negate(), d.y.sub(0.7).negate().mul(0.25), d.z.negate()).add(vec3(0.0, -0.05, 0.0001)));
  const crumple = mx_noise_float(p.mul(6.5)).mul(0.45).add(1.0);
  return inward.mul(d.w.mul(pow(m, float(1.5))).mul(crumple));
};

// Vertex: the dented position (local space)
export function dentedPosition(a, b) {
  const p = positionGeometry;
  return positionLocal.add(dentPush(a, p, dentMask(a, p))).add(dentPush(b, p, dentMask(b, p)));
}

// Fragment: { normal, mask, streak } for dent shading. The height field (negative into the body) bends the normal
// with screen-space derivatives (Mikkelsen's bump), so dents read on coarse meshes too.
export function dentSurface(a, b) {
  const p = positionGeometry;
  const ma = dentMask(a, p);
  const mb = dentMask(b, p);
  const mask = max(ma, mb);
  const wrinkle = mx_noise_float(p.mul(15.0)).mul(0.55).add(1.0);
  const fine = pow(ma, float(1.5)).mul(a.w).add(pow(mb, float(1.5)).mul(b.w)).mul(wrinkle).negate();
  // scrapes run along the car (z) and roughly level
  const streak = smoothstep(0.05, 0.6, mx_noise_float(p.mul(vec3(2.5, 38.0, 2.5))).mul(0.5).add(0.5));
  const N = normalView;
  const dpdx = dFdx(positionView);
  const dpdy = dFdy(positionView);
  const dhx = dFdx(fine);
  const dhy = dFdy(fine);
  const r1 = cross(dpdy, N);
  const r2 = cross(N, dpdx);
  const det = dot(dpdx, r1);
  const grad = sign(det).mul(r1.mul(dhx).add(r2.mul(dhy)));
  const bumped = normalize(abs(det).mul(N).sub(grad));
  // Only take the bumped normal inside dents (it is noisy where det is tiny)
  const normal = normalize(mix(N, bumped, smoothstep(0.0, 0.08, mask)));
  // Paint scraped off where the metal took it hardest: a deep dent's centre and its scrapes
  const depth = max(ma.mul(a.w), mb.mul(b.w));
  const scuff = min(float(1), depth.mul(9.0)).mul(smoothstep(0.25, 0.85, mask).mul(0.6).add(streak.mul(mask).mul(0.6)));
  return { normal, mask, scuff, streak };
}

// Wraps a car material's colour, roughness, metalness and emissive with the dent shading
export function applyDentShading(mat, inputs) {
  const { a, b } = inputs;
  mat.positionNode = dentedPosition(a, b);
  const s = dentSurface(a, b);
  mat.normalNode = s.normal;
  const bare = mix(color(0x2c2d2f), color(0xa9adb2), s.streak); // primer & bare steel
  const k = min(float(0.92), s.scuff);
  mat.colorNode = mix(mat.colorNode, bare, k);
  mat.roughnessNode = mix(mat.roughnessNode, mix(float(0.75), float(0.38), s.streak), k);
  mat.metalnessNode = mix(mat.metalnessNode, s.streak.mul(0.7), k);
  // smashed lamps go dark
  mat.emissiveNode = mat.emissiveNode.mul(float(1).sub(smoothstep(0.35, 0.75, s.mask)));
}

// ---------------------------------------------------------------------------------------------------------------
// Smoke from damaged engines: camera-facing soft puffs, one instanced draw

const MAX_PUFFS = 220;
let smoke = null;

export function initDamageFX(scene) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS), 1);
  const shade = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS), 1);
  geo.setAttribute('puffAlpha', alpha);
  geo.setAttribute('puffShade', shade);
  const mat = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, roughness: 1, metalness: 0 });
  const r = length(uv().sub(0.5)).mul(2.0);
  const billow = mx_noise_float(vec3(uv().mul(3.2), attribute('puffShade', 'float').mul(17.0))).mul(0.35).add(0.65);
  mat.colorNode = mix(color(0x2a2a2a), color(0x8c8c8c), attribute('puffShade', 'float'));
  mat.opacityNode = attribute('puffAlpha', 'float').mul(smoothstep(1.0, 0.15, r)).mul(billow);
  const mesh = new THREE.InstancedMesh(geo, mat, MAX_PUFFS);
  mesh.name = 'CrashSmoke';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.count = 0;
  mesh.renderOrder = 10;
  scene.add(mesh);
  smoke = { mesh, alpha, shade, puffs: [], dummy: new THREE.Object3D() };
}

// A puff at (x, y, z); `heat` 0..1 makes it darker and faster
export function emitSmoke(x, y, z, heat = 0.5) {
  if (!smoke || smoke.puffs.length >= MAX_PUFFS) return;
  smoke.puffs.push({
    x: x + (Math.random() - 0.5) * 0.3, y, z: z + (Math.random() - 0.5) * 0.3,
    vx: (Math.random() - 0.5) * 0.4, vy: 0.9 + heat * 1.3 + Math.random() * 0.4, vz: (Math.random() - 0.5) * 0.4,
    age: 0, life: 2.6 + Math.random() * 1.6, size: 0.45 + Math.random() * 0.25,
    shade: Math.max(0.05, 0.75 - heat * 0.7 + Math.random() * 0.15)
  });
}

// Engine smoke for a body with `damage`, its hood at world (x, y, z): emitted at a rate that grows with the damage
export function smokeFrom(damage, x, y, z, dt) {
  if (damage < SMOKE_DAMAGE) return;
  const heat = Math.min(1, (damage - SMOKE_DAMAGE) / (WRECK_DAMAGE - SMOKE_DAMAGE));
  const rate = 4 + heat * 14; // puffs a second
  let n = rate * dt;
  while (n > 0) {
    if (n >= 1 || Math.random() < n) emitSmoke(x, y, z, heat);
    n -= 1;
  }
}

export function updateDamageFX(dt, camera) {
  if (!smoke) return;
  const { mesh, alpha, shade, puffs, dummy } = smoke;
  let n = 0;
  for (let i = 0; i < puffs.length; i++) {
    const p = puffs[i];
    p.age += dt;
    if (p.age >= p.life) continue;
    p.vx *= 1 - 0.6 * dt; p.vz *= 1 - 0.6 * dt; p.vy *= 1 - 0.35 * dt;
    p.vx += 0.25 * dt; // a light breeze off the Hudson
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    const t = p.age / p.life;
    dummy.position.set(p.x, p.y, p.z);
    dummy.quaternion.copy(camera.quaternion);
    const s = p.size + t * 3.2;
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    mesh.setMatrixAt(n, dummy.matrix);
    alpha.array[n] = 0.5 * Math.min(1, t * 6) * Math.pow(1 - t, 1.6);
    shade.array[n] = p.shade;
    puffs[n++] = p;
  }
  puffs.length = n;
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  alpha.needsUpdate = true;
  shade.needsUpdate = true;
}
