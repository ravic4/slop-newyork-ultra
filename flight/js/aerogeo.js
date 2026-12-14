// Aerospace geometry: the parts real airframes are drawn from.
//   loft(stations)  a smooth body through cross-section stations (superellipse sections, separate top and bottom
//                   heights, so chines, flat bellies and blended shapes come out), interpolated with Catmull-Rom
//   panel(...)      a lifting surface between two span sections with true NACA 4-digit airfoil sections over a
//                   chord range, closed at every edge: whole wings, or the main box and a hinged control surface
//   nacelle(...)    a body of revolution with a fan face or a nozzle
// Conventions: nose toward -z, up +y, right +x, metres.

import * as THREE from 'three';

const TAU = Math.PI * 2;

// Catmull-Rom through values v[0..n-1] at parameters p[0..n-1], evaluated at s
function spline(p, v, s) {
  const n = p.length;
  if (s <= p[0]) return v[0];
  if (s >= p[n - 1]) return v[n - 1];
  let i = 0;
  while (i < n - 2 && s > p[i + 1]) i++;
  const t = (s - p[i]) / (p[i + 1] - p[i]);
  const v0 = v[Math.max(0, i - 1)], v1 = v[i], v2 = v[i + 1], v3 = v[Math.min(n - 1, i + 2)];
  // monotone-ish: clamp the tangents so bodies don't bulge between stations
  let m1 = (v2 - v0) * 0.5 * (p[i + 1] - p[i]) / Math.max(1e-6, (p[Math.min(n - 1, i + 1)] - p[Math.max(0, i - 1)]) * 0.5);
  let m2 = (v3 - v1) * 0.5 * (p[i + 1] - p[i]) / Math.max(1e-6, (p[Math.min(n - 1, i + 2)] - p[i]) * 0.5);
  // Bound both derivatives so a cylindrical section stays cylindrical.
  const lim = 2 * Math.abs(v2 - v1);
  m1 = (v2 - v1) * m1 <= 0 ? 0 : Math.sign(m1) * Math.min(lim, Math.abs(m1));
  m2 = (v2 - v1) * m2 <= 0 ? 0 : Math.sign(m2) * Math.min(lim, Math.abs(m2));
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * v1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * v2 + (t3 - t2) * m2;
}

const spow = (c, e) => Math.abs(c) < 1e-10 ? 0 : Math.sign(c) * Math.abs(c) ** e;

// Share normals along the texture seam while keeping separate UVs.
function shadeRings(g, row) {
  g.computeVertexNormals();
  const v = new THREE.Vector3(), w = v.clone(), n = g.attributes.normal;
  for (let i = 0; i < n.count; i += row) {
    const j = i + row - 1;
    v.fromBufferAttribute(n, i).add(w.fromBufferAttribute(n, j)).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
    n.setXYZ(j, v.x, v.y, v.z);
  }
  return g;
}

// stations: [{ z, w (half width), ht (height above axis), hb (depth below), y (axis height), n (squareness: 2 round,
// 4+ boxy, <2 diamond), nb (squareness below; defaults to n) }], z increasing toward the tail
export function loft(stations, { radial = 40, samples = 90, uRepeat = 1, vRepeat = 1, caps = false } = {}) {
  const zs = stations.map((s) => s.z);
  const key = (k, d = 0) => stations.map((s) => (s[k] ?? d));
  const W = key('w'), HT = key('ht'), HB = stations.map((s) => s.hb ?? s.ht), Y = key('y'), N = key('n', 2), NB = stations.map((s) => s.nb ?? s.n ?? 2);
  const z0 = zs[0], z1 = zs[zs.length - 1];
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= samples; j++) {
    // denser near the nose and tail, where curvature is
    const s = j / samples;
    const e = 0.5 - 0.5 * Math.cos(s * Math.PI);
    const z = z0 + (z1 - z0) * (0.35 * s + 0.65 * e);
    const w = Math.max(0, spline(zs, W, z)), ht = Math.max(0, spline(zs, HT, z)), hb = Math.max(0, spline(zs, HB, z));
    const y = spline(zs, Y, z), n = Math.max(0.6, spline(zs, N, z)), nb = Math.max(0.6, spline(zs, NB, z));
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * TAU;
      const c = Math.cos(a), sn = Math.sin(a);
      const up = sn >= 0;
      const ex = 2 / (up ? n : nb);
      pos.push(w * spow(c, ex), y + (up ? ht : hb) * spow(sn, ex), z);
      uv.push(((z - z0) / (z1 - z0)) * uRepeat, (i / radial) * vRepeat);
    }
  }
  const row = radial + 1;
  for (let j = 0; j < samples; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  shadeRings(g, row);
  if (!caps) return g;
  // The aft and forward bulkheads get independent normals and a uniform swatch.
  const closed = [g];
  for (const k of [0,samples]) {
    const slice = pos.slice(k*row*3,(k+1)*row*3);
    const cap = new THREE.BufferGeometry();
    const faces = [];
    for (let i=1;i<radial-1;i++) k ? faces.push(0,i,i+1) : faces.push(0,i+1,i);
    cap.setAttribute('position',new THREE.Float32BufferAttribute(slice,3));
    cap.setAttribute('uv',new THREE.Float32BufferAttribute(new Float32Array(row*2),2));
    cap.setIndex(faces);
    closed.push(cap);
  }
  return mergeAll(closed);
}

// NACA 4-digit: half thickness and camber line at chord fraction x (0..1)
function naca(x, t, m = 0, p = 0.4) {
  const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  let yc = 0;
  if (m > 0) yc = x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * x - x * x);
  return { yt, yc };
}

// A span section: { x, y, z (leading edge), c (chord), t (thickness ratio), m (camber) }
// panel(A, B, c0, c1): the surface between sections A and B over chord fractions c0..c1, closed
export function panel(A, B, c0 = 0, c1 = 1, { spanSamples = 6, chordSamples = 22, uRepeat = 1, vRepeat = 1 } = {}) {
  const pos = [], uv = [], idx = [];
  const cs = [];
  for (let i = 0; i <= chordSamples; i++) {
    const s = i / chordSamples;
    // cosine spacing: fine at the leading edge
    const f = c0 + (c1 - c0) * (0.5 - 0.5 * Math.cos(s * Math.PI));
    cs.push(f);
  }
  const sec = (k) => ({
    x: A.x + (B.x - A.x) * k, y: A.y + (B.y - A.y) * k, z: A.z + (B.z - A.z) * k,
    c: A.c + (B.c - A.c) * k, t: A.t + (B.t - A.t) * k, m: (A.m || 0) + ((B.m || 0) - (A.m || 0)) * k
  });
  const nc = cs.length;
  // per span row: upper surface (LE->TE) then lower (TE->LE): a closed loop of 2*nc points
  const loopLen = 2 * nc;
  for (let j = 0; j <= spanSamples; j++) {
    const k = j / spanSamples;
    const s = sec(k);
    const pts = [];
    for (let i = 0; i < nc; i++) {
      const { yt, yc } = naca(cs[i], s.t, s.m);
      pts.push([s.x, s.y + (yc + yt) * s.c, s.z + cs[i] * s.c, cs[i]]);
    }
    for (let i = nc - 1; i >= 0; i--) {
      const { yt, yc } = naca(cs[i], s.t, s.m);
      pts.push([s.x, s.y + (yc - yt) * s.c, s.z + cs[i] * s.c, cs[i]]);
    }
    for (const [x, y, z, f] of pts) {
      pos.push(x, y, z);
      uv.push(f * uRepeat, k * vRepeat);
    }
  }
  // Separate the cap and cut vertices from the skins. Averaging their normals
  // used to round every span station and expose a ridge in the highlights.
  function quad(a, b, c, d) {
    const k = pos.length / 3;
    for (const i of [a, b, c, d]) {
      pos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      uv.push(uv[i * 2], uv[i * 2 + 1]);
    }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  for (let j = 0; j < spanSamples; j++) {
    for (let i = 0; i < loopLen; i++) {
      const a = j * loopLen + i, b = j * loopLen + (i + 1) % loopLen;
      if (i === nc - 1 || i === loopLen - 1) {
        if ((i === nc - 1 && c1 < 1) || (i === loopLen - 1 && c0 > 0)) quad(a, b, a + loopLen, b + loopLen);
      } else idx.push(a, b, a + loopLen, b, b + loopLen, a + loopLen);
    }
  }
  for (const j of [0, spanSamples]) {
    for (let i = 0; i < nc - 1; i++) {
      const a = j * loopLen + i, b = j * loopLen + loopLen - 1 - i;
      if (j === 0) quad(a, a + 1, b, b - 1);
      else quad(a, b, a + 1, b - 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// A wing from a list of span sections (root first), mirrored for the left side if `mirror`. Optional control
// surfaces: [{ from, to (section indices), hinge (chord fraction), name }]. Returns { geo (the fixed parts, merged
// per side), surfaces: [{ geo, hinge: [p0, p1], name, side }] }
export function wing(sections, { mirror = true, controls = [], spanSamples = 5, chordSamples = 22, panelTex = 1 } = {}) {
  const parts = [];
  const surfaces = [];
  for (let s = 0; s < sections.length - 1; s++) {
    const A = sections[s], B = sections[s + 1];
    const ctl = controls.find((c) => s >= c.from && s < c.to);
    const opts = { spanSamples, chordSamples, uRepeat: A.c * panelTex / 2, vRepeat: Math.hypot(B.x - A.x, B.y - A.y) * panelTex / 2 };
    if (ctl) {
      parts.push(panel(A, B, 0, ctl.hinge - Math.min(0.003, 0.015 / A.c), opts));
      const g = panel(A, B, ctl.hinge, 1, { ...opts, chordSamples: 8 });
      const hingeA = new THREE.Vector3(A.x, A.y, A.z + A.c * ctl.hinge);
      const hingeB = new THREE.Vector3(B.x, B.y, B.z + B.c * ctl.hinge);
      surfaces.push({ geo: g, hinge: [hingeA, hingeB], name: ctl.name, side: 1 });
    } else parts.push(panel(A, B, 0, 1, opts));
  }
  const right = mergeAll(parts);
  if (!mirror) return { geo: right, surfaces };
  const left = mirrorX(right);
  const out = surfaces.slice();
  for (const sf of surfaces) {
    out.push({ geo: mirrorX(sf.geo), hinge: sf.hinge.map((p) => new THREE.Vector3(-p.x, p.y, p.z)), name: sf.name, side: -1 });
  }
  return { geo: mergeAll([right, left]), surfaces: out };
}

// Lays a wing built along +x up as a fin: rotated about z to stand at `cant` from vertical (positive leans out to +x)
export function asFin(geo, cant = 0) {
  const g = geo.clone();
  g.rotateZ(Math.PI / 2 - cant);
  return g;
}

export function mirrorX(geo) {
  const g = geo.clone();
  g.scale(-1, 1, 1);
  // flip winding
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  g.index.needsUpdate = true;
  return g;
}

export function mergeAll(list) {
  const geos = list.filter(Boolean).map((g) => (g.index ? g : indexify(g)));
  let count = 0;
  for (const g of geos) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  const idx = [];
  let off = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, off * 3);
    if (!g.attributes.normal) g.computeVertexNormals();
    nor.set(g.attributes.normal.array, off * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, off * 2);
    for (const i of g.index.array) idx.push(i + off);
    off += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

function indexify(g) {
  const n = g.attributes.position.count;
  g.setIndex([...Array(n).keys()]);
  return g;
}

// A body of revolution along z from [z, r] points (z toward the tail), `segments` round
export function revolve(profile, segments = 32, uRepeat = 1) {
  const pos = [], uv = [], idx = [];
  const z0 = profile[0][0], z1 = profile[profile.length - 1][0];
  for (let j = 0; j < profile.length; j++) {
    const [z, r] = profile[j];
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * TAU;
      pos.push(Math.cos(a) * r, Math.sin(a) * r, z);
      uv.push(((z - z0) / Math.max(1e-6, z1 - z0)) * uRepeat, i / segments);
    }
  }
  const row = segments + 1;
  for (let j = 0; j < profile.length - 1; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return shadeRings(g, row);
}

// --- Surface finish -------------------------------------------------------------------------------------------
let _panelTex = null;
// A panel-line, fastener and wear texture (greyscale): used as a colour multiplier and as a bump map
export function panelTexture() {
  if (_panelTex) return _panelTex;
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#f2f2f2';
  g.fillRect(0, 0, S, S);
  // subtle panel-to-panel tone differences
  const rnd = mulberry(7);
  for (let y = 0; y < S; y += 256) {
    let x = 0;
    while (x < S) {
      const w = 96 + Math.floor(rnd() * 4) * 32;
      const v = 243 + Math.floor(rnd() * 12);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, y, w, 256);
      x += w;
    }
  }
  // seams
  g.strokeStyle = 'rgba(40,40,40,0.46)';
  g.lineWidth = 2;
  for (let y = 0; y <= S; y += 256) { g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke(); }
  for (let y = 0; y < S; y += 256) {
    let x = 0;
    const r2 = mulberry(y + 3);
    while (x < S) {
      const w = 96 + Math.floor(r2() * 4) * 32;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 256); g.stroke();
      x += w;
    }
  }
  // fasteners along the seams
  g.fillStyle = 'rgba(60,60,60,0.55)';
  for (let y = 0; y <= S; y += 256) for (let x = 6; x < S; x += 12) { g.beginPath(); g.arc(x, y + 6, 1.4, 0, TAU); g.fill(); }
  // access hatches
  g.strokeStyle = 'rgba(40,40,40,0.6)';
  g.lineWidth = 1.5;
  for (let k = 0; k < 18; k++) {
    const x = rnd() * S, y = rnd() * S, w = 24 + rnd() * 40, h = 16 + rnd() * 30;
    g.strokeRect(x, y, w, h);
  }
  // grime streaks running aft
  for (let k = 0; k < 140; k++) {
    const x = rnd() * S, y = rnd() * S, l = 40 + rnd() * 160;
    const grd = g.createLinearGradient(x, y, x + l, y);
    grd.addColorStop(0, 'rgba(0,0,0,0.06)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(x, y, l, 3 + rnd() * 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  _panelTex = t;
  return t;
}

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A material with the panel finish: `color`, `rough`ness, `metal`ness, panel `scale` (panels per metre)
export function skin(color, { rough = 0.55, metal = 0.2, clearcoat = 0, bump = 0.6 } = {}) {
  const tex = panelTexture();
  const opts = { color, roughness: rough, metalness: metal, map: tex, bumpMap: tex, bumpScale: bump * 0.006 };
  if (clearcoat > 0) return new THREE.MeshPhysicalMaterial({ ...opts, clearcoat, clearcoatRoughness: 0.12 });
  return new THREE.MeshStandardMaterial(opts);
}

// Glass with a gold or clear tint that reflects the environment
export function glass(tint = 0x102231) {
  return new THREE.MeshPhysicalMaterial({ color: tint, metalness: 0.48, roughness: 0.105, clearcoat: 1, clearcoatRoughness: 0.075, envMapIntensity: 1.35 });
}

// A soft glow sprite texture for navigation lights and strobes
let _glow = null;
export function glowTexture() {
  if (_glow) return _glow;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _glow = new THREE.CanvasTexture(c);
  return _glow;
}

export function navLight(color, size = 1.2) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  s.scale.setScalar(size);
  return s;
}
