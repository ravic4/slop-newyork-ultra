// The whole Earth, streamed: a quadtree of Web Mercator tiles over a spherical Earth. Each tile is a grid mesh raised
// by real elevation (AWS Terrain Tiles, Terrarium encoding) and draped with cloudless satellite imagery (EOX Sentinel-2
// cloudless). Tiles refine when they cover enough of the screen and are drawn only once all four children are ready,
// so there are no holes. Positions are relative to each tile's centre, and each frame the tile is placed relative to
// the floating origin (the camera), keeping the GPU in float32-safe ranges from the runway to orbit.

import * as THREE from 'three';
import { R, DEG, toECEF, tileLat, tileLon, lonToTileX, latToTileY, MAX_LAT } from './geo.js';

export const IMAGERY = {
  url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${z}/${y}/${x}.jpg`,
  maxZoom: 14,
  credit: 'Sentinel-2 cloudless 2020 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2020), CC BY-NC-SA 4.0'
};
export const ELEVATION = {
  url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  maxZoom: 11,
  credit: 'Terrain Tiles on AWS (Mapzen; SRTM, GMTED, ETOPO1 and others)'
};

const MAX_ZOOM = 14;
const BASE_ZOOM = 2;
const SEGMENTS = 24;
const MAX_REQUESTS = 10;
const MAX_TILES = 520;
const SPLIT = 0.42; // split when a tile's radius over its distance exceeds this (its angular size in radians, roughly)

const key = (z, x, y) => `${z}/${x}/${y}`;

export class Globe {
  constructor(scene, renderer) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Globe';
    scene.add(this.group);
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.nodes = new Map();
    this.elev = new Map(); // elevation tiles: key -> { data: Float32Array(256*256) } | 'loading' | 'failed'
    this.queue = [];
    this.active = 0;
    this.frame = 0;
    this.imageryFailed = 0;
    this.imageryOK = 0;
    this.roots = [];
    const n = 2 ** BASE_ZOOM;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) this.roots.push(this.node(BASE_ZOOM, x, y));

    // A plain sphere under the tiles: oceans and polar caps before (and beyond) the tiles
    const base = new THREE.Mesh(
      new THREE.SphereGeometry(R - 60, 96, 48),
      new THREE.MeshStandardMaterial({ color: 0x0d2238, roughness: 0.6, metalness: 0 })
    );
    base.name = 'BaseSphere';
    this.base = base;
    scene.add(base);
    // the polar caps beyond Web Mercator's 85°
    for (const s of [1, -1]) {
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(R - 30, 64, 8, 0, Math.PI * 2, s > 0 ? 0 : Math.PI - (90 - MAX_LAT + 0.3) * DEG, (90 - MAX_LAT + 0.3) * DEG),
        new THREE.MeshStandardMaterial({ color: s > 0 ? 0xc8d4dc : 0xe6eef2, roughness: 0.8 })
      );
      cap.userData.cap = true;
      this[s > 0 ? 'northCap' : 'southCap'] = cap;
      scene.add(cap);
    }
    this.tmp = new THREE.Vector3();
  }

  node(z, x, y) {
    const k = key(z, x, y);
    let n = this.nodes.get(k);
    if (n) return n;
    const latN = tileLat(y, z), latS = tileLat(y + 1, z), lonW = tileLon(x, z), lonE = tileLon(x + 1, z);
    const center = toECEF((latN + latS) / 2, (lonW + lonE) / 2, 0);
    let radius = 0;
    for (const [la, lo] of [[latN, lonW], [latN, lonE], [latS, lonW], [latS, lonE], [latN, (lonW + lonE) / 2], [latS, (lonW + lonE) / 2]]) {
      radius = Math.max(radius, toECEF(la, lo, 0, this.tmp ?? new THREE.Vector3()).distanceTo(center));
    }
    n = { z, x, y, k, latN, latS, lonW, lonE, center, radius, state: 'new', mesh: null, children: null, lastUsed: 0, priority: 0 };
    this.nodes.set(k, n);
    return n;
  }

  // Elevation (m, sea level 0) at (lat, lon) from the finest elevation tile loaded so far
  heightAt(lat, lon) {
    for (let z = ELEVATION.maxZoom; z >= 0; z--) {
      const fx = lonToTileX(lon, z), fy = latToTileY(lat, z);
      const tx = Math.floor(fx), ty = Math.floor(fy);
      const e = this.elev.get(key(z, tx, ty));
      if (e && e.data) return Math.max(0, sampleElevation(e.data, (fx - tx) * 255, (fy - ty) * 255));
    }
    return 0;
  }

  // Asks for the elevation tile at zoom zE covering tile node n
  elevationFor(n) {
    const zE = Math.min(n.z, ELEVATION.maxZoom);
    const s = 2 ** (n.z - zE);
    const ex = Math.floor(n.x / s), ey = Math.floor(n.y / s);
    return { k: key(zE, ex, ey), zE, ex, ey, s, ox: n.x - ex * s, oy: n.y - ey * s };
  }

  request(n, priority) {
    n.priority = priority;
    if (n.state !== 'new') return;
    n.state = 'queued';
    this.queue.push(n);
  }

  pump() {
    if (this.queue.length === 0 || this.active >= MAX_REQUESTS) return;
    this.queue.sort((a, b) => a.priority - b.priority);
    while (this.active < MAX_REQUESTS && this.queue.length) {
      const n = this.queue.shift();
      if (n.state !== 'queued') continue;
      // skip what is no longer wanted
      if (this.frame - n.lastUsed > 30) { n.state = 'new'; continue; }
      this.load(n);
    }
  }

  async load(n) {
    n.state = 'loading';
    this.active++;
    try {
      const ev = this.elevationFor(n);
      const [texture, elev] = await Promise.all([this.loadImagery(n), this.loadElevation(ev)]);
      this.build(n, texture, elev, ev);
      n.state = 'ready';
    } catch (err) {
      n.state = 'new'; // try again later
    } finally {
      this.active--;
    }
  }

  loadImagery(n) {
    const z = Math.min(n.z, IMAGERY.maxZoom);
    return new Promise((resolve) => {
      if (this.imageryFailed > 6 && this.imageryOK === 0) return resolve(null); // the imagery host is unreachable
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        this.imageryOK++;
        const t = new THREE.Texture(img);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = Math.min(8, this.maxAniso);
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.needsUpdate = true;
        resolve(t);
      };
      img.onerror = () => { this.imageryFailed++; resolve(null); };
      img.src = IMAGERY.url(z, n.x, n.y);
    });
  }

  async loadElevation(ev) {
    const have = this.elev.get(ev.k);
    if (have && have.data) return have;
    if (have && have.promise) return have.promise;
    const entry = {};
    entry.promise = (async () => {
      try {
        const res = await fetch(ELEVATION.url(ev.zE, ev.ex, ev.ey));
        if (!res.ok) throw new Error(res.status);
        const bmp = await createImageBitmap(await res.blob());
        const c = new OffscreenCanvas(256, 256);
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(bmp, 0, 0);
        const px = g.getImageData(0, 0, 256, 256).data;
        const data = new Float32Array(256 * 256);
        for (let i = 0; i < data.length; i++) data[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
        entry.data = data;
      } catch (e) {
        entry.data = null;
        entry.failed = true;
      }
      return entry;
    })();
    this.elev.set(ev.k, entry);
    return entry.promise;
  }

  build(n, texture, elev, ev) {
    const S = SEGMENTS;
    const verts = (S + 1) * (S + 1);
    const skirt = 4 * (S + 1);
    const pos = new Float32Array((verts + skirt) * 3);
    const uv = new Float32Array((verts + skirt) * 2);
    const heights = new Float32Array(verts);
    const water = new Float32Array(verts + skirt);
    const p = new THREE.Vector3();
    const span = 255 / ev.s;
    let i = 0;
    for (let j = 0; j <= S; j++) {
      const v = j / S;
      const lat = tileLat(n.y + v, n.z);
      for (let k = 0; k <= S; k++) {
        const u = k / S;
        const lon = tileLon(n.x + u, n.z);
        let h = 0;
        if (elev && elev.data) h = sampleElevation(elev.data, (ev.ox + u) * span, (ev.oy + v) * span);
        // the sea is level (the data carries the sea floor, which marks where the water is)
        water[i] = elev && elev.data ? (h < -12 ? 1 : h < -4 ? (-4 - h) / 8 : 0) : 0;
        h = Math.max(h, 0);
        heights[i] = h;
        toECEF(lat, lon, h, p).sub(n.center);
        pos.set([p.x, p.y, p.z], i * 3);
        uv.set([u, 1 - v], i * 2);
        i++;
      }
    }
    // Skirts hang below each edge to hide cracks between neighbours of different detail
    const drop = Math.max(20, n.radius * 0.03);
    const edge = [];
    for (let k = 0; k <= S; k++) edge.push(k); // north
    for (let k = 0; k <= S; k++) edge.push(S * (S + 1) + k); // south
    for (let j = 0; j <= S; j++) edge.push(j * (S + 1)); // west
    for (let j = 0; j <= S; j++) edge.push(j * (S + 1) + S); // east
    const up = n.center.clone().normalize();
    edge.forEach((src, e) => {
      const o = (verts + e) * 3;
      pos[o] = pos[src * 3] - up.x * drop;
      pos[o + 1] = pos[src * 3 + 1] - up.y * drop;
      pos[o + 2] = pos[src * 3 + 2] - up.z * drop;
      water[verts + e] = water[src];
      uv[(verts + e) * 2] = uv[src * 2];
      uv[(verts + e) * 2 + 1] = uv[src * 2 + 1];
    });
    const index = [];
    for (let j = 0; j < S; j++) {
      for (let k = 0; k < S; k++) {
        const a = j * (S + 1) + k, b = a + 1, c = a + S + 1, d = c + 1;
        index.push(a, c, b, b, c, d);
      }
    }
    const gridCount = index.length;
    const strip = (base, list, flip) => {
      for (let q = 0; q < S; q++) {
        const a = list[q], b = list[q + 1], c = verts + base + q, d = c + 1;
        if (flip) index.push(a, b, c, b, d, c); else index.push(a, c, b, b, c, d);
      }
    };
    strip(0, edge.slice(0, S + 1), true);
    strip(S + 1, edge.slice(S + 1, 2 * S + 2), false);
    strip(2 * S + 2, edge.slice(2 * S + 2, 3 * S + 3), false);
    strip(3 * S + 3, edge.slice(3 * S + 3), true);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aWater', new THREE.BufferAttribute(water, 1));
    geo.setIndex(index.slice(0, gridCount));
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal.array;
    edge.forEach((src, e) => { nrm.set(nrm.subarray(src * 3, src * 3 + 3), (verts + e) * 3); });
    geo.setIndex(index);
    geo.computeBoundingSphere();
    const mat = new THREE.MeshStandardMaterial({ map: texture || fallbackTexture(heights, S), roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    mat.envMapIntensity = 0.3; // the ground takes little from the sky reflection
    mat.onBeforeCompile = waterShader;
    mat.customProgramCacheKey = () => 'globe-water';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.matrixAutoUpdate = true;
    mesh.visible = false;
    mesh.frustumCulled = true;
    mesh.userData.node = n;
    n.mesh = mesh;
    n.minH = heights.reduce((a, b) => Math.min(a, b), Infinity);
    n.maxH = heights.reduce((a, b) => Math.max(a, b), 0);
    this.group.add(mesh);
  }

  dispose(n) {
    if (!n.mesh) return;
    this.group.remove(n.mesh);
    n.mesh.geometry.dispose();
    if (n.mesh.material.map) n.mesh.material.map.dispose();
    n.mesh.material.dispose();
    n.mesh = null;
    n.state = 'new';
  }

  // Chooses and places this frame's tiles for a camera at ECEF `cam` (the floating origin)
  update(cam, fovY) {
    this.frame++;
    const camLen = cam.length();
    const camH = Math.max(1, camLen - R);
    const horizon = Math.acos(Math.min(1, R / camLen));
    const camDir = cam.clone().divideScalar(camLen);
    const detail = SPLIT * (fovY / (60 * DEG));
    const drawn = [];
    let tiles = 0;

    const visible = (n) => {
      const ang = Math.acos(Math.max(-1, Math.min(1, camDir.dot(this.tmp.copy(n.center).normalize()))));
      // mountains stick up over the horizon a little
      return ang < horizon + n.radius / R + 0.06;
    };
    const wantsSplit = (n) => {
      if (n.z >= MAX_ZOOM) return false;
      const d = Math.max(camH * 0.6, this.tmp.copy(n.center).sub(cam).length() - n.radius * 0.5);
      return n.radius / d > detail;
    };
    const select = (n) => {
      n.lastUsed = this.frame;
      if (!visible(n)) return;
      const dist = n.center.distanceTo(cam);
      if (wantsSplit(n)) {
        if (!n.children) {
          const z = n.z + 1, x = n.x * 2, y = n.y * 2;
          n.children = [this.node(z, x, y), this.node(z, x + 1, y), this.node(z, x, y + 1), this.node(z, x + 1, y + 1)];
        }
        let ready = true;
        for (const c of n.children) {
          c.lastUsed = this.frame;
          if (c.state !== 'ready') { ready = false; this.request(c, dist / n.radius + c.z * 0.01); }
        }
        if (ready) { for (const c of n.children) select(c); return; }
      }
      if (n.state === 'ready') { drawn.push(n); tiles++; } else this.request(n, -10 + n.z);
    };
    for (const r of this.roots) select(r);

    for (const n of this.nodes.values()) if (n.mesh) n.mesh.visible = false;
    for (const n of drawn) {
      n.mesh.visible = true;
      n.mesh.position.copy(n.center).sub(cam);
    }
    this.base.position.copy(cam).negate();
    this.northCap.position.copy(cam).negate();
    this.southCap.position.copy(cam).negate();
    this.drawnCount = tiles;

    this.pump();
    // Free tiles not used for a while once there are too many
    if (this.frame % 60 === 0) {
      const loaded = [...this.nodes.values()].filter((n) => n.mesh && n.z > BASE_ZOOM);
      if (loaded.length > MAX_TILES) {
        loaded.sort((a, b) => a.lastUsed - b.lastUsed);
        for (const n of loaded.slice(0, loaded.length - MAX_TILES)) if (this.frame - n.lastUsed > 120) this.dispose(n);
      }
    }
  }
}

// The sea: darker and glossy, so the sun glints off it
function waterShader(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aWater;\nvarying float vWater;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWater = aWater;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vWater;')
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.6 + vec3(0.004, 0.018, 0.035), vWater * 0.7);')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.16, vWater);');
}

function sampleElevation(data, fx, fy) {
  const x0 = Math.max(0, Math.min(255, Math.floor(fx))), y0 = Math.max(0, Math.min(255, Math.floor(fy)));
  const x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
  const a = data[y0 * 256 + x0], b = data[y0 * 256 + x1], c = data[y1 * 256 + x0], d = data[y1 * 256 + x1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

// Without imagery: land coloured by height (green lowlands, brown hills, grey rock, white snow), the sea blue
function fallbackTexture(heights, S) {
  const c = document.createElement('canvas');
  c.width = c.height = S + 1;
  const g = c.getContext('2d');
  const img = g.createImageData(S + 1, S + 1);
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    let col;
    if (h <= 0.5) col = [22, 52, 88];
    else if (h < 300) col = [74, 102, 58];
    else if (h < 1200) col = [110, 104, 72];
    else if (h < 2600) col = [118, 110, 100];
    else col = [236, 238, 242];
    img.data.set([...col, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
