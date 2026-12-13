// Manhattan's real buildings on the globe: the city game's surveyed footprints and roof heights (NYC Open Data,
// js/building-geodata.js) extruded in the background a batch at a time, placed in a local frame at 5th Avenue &
// 42nd Street, and dropped with the Earth's curvature so the island's far ends sit on the ground too. Facades get a
// window grid that lights up at night.

import * as THREE from 'three';
import { R, toECEF, enuQuaternion } from './geo.js';

const LAT0 = 40.75318, LON0 = -73.98185; // the city game's origin (tools/geo-base.mjs)
const THETA = 29.02 * Math.PI / 180; // its street grid's bearing from true north
const BATCH = 1500;

function windowTextures() {
  const make = (lit) => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = lit ? '#000' : '#bdb6aa';
    g.fillRect(0, 0, 64, 64);
    // one bay by one floor: a window with a frame round it
    const glow = 0.25 + Math.random() * 0.5;
    g.fillStyle = lit ? `rgba(255,${190 + Math.random() * 40},120,${glow})` : '#2c3138';
    g.fillRect(12, 14, 40, 34);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return { map: make(false), emissive: make(true) };
}

export class Manhattan {
  constructor(scene, globe) {
    this.globe = globe;
    this.group = new THREE.Group();
    this.group.name = 'Manhattan';
    this.group.quaternion.copy(enuQuaternion(LAT0, LON0));
    this.origin = toECEF(LAT0, LON0, 0);
    scene.add(this.group);
    const tex = windowTextures();
    this.material = new THREE.MeshStandardMaterial({
      map: tex.map, emissiveMap: tex.emissive, emissive: 0xffffff, emissiveIntensity: 0,
      vertexColors: true, roughness: 0.78, metalness: 0.08
    });
    this.state = 'idle';
  }

  // Starts building once the camera is within 150 km and the local elevation tiles have had a chance to load
  update(camECEF, night, dt) {
    const d = camECEF.distanceTo(this.origin);
    this.group.visible = d < 160000;
    this.group.position.copy(this.origin).sub(camECEF);
    this.setNight(night);
    if (this.state === 'idle' && d < 150000) {
      this.wait = (this.wait || 0) + dt;
      if (this.wait > 2.5) this.build();
    }
  }

  async build() {
    this.state = 'loading';
    let buildings;
    try {
      ({ REAL_BUILDINGS: buildings } = await import('../../js/building-geodata.js'));
    } catch (e) {
      this.state = 'failed';
      return;
    }
    this.state = 'building';
    const c = Math.cos(THETA), s = Math.sin(THETA);
    const kLat = 1 / 111320, kLon = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180));
    const list = buildings.filter((b) => b.height >= 5);
    for (let i = 0; i < list.length; i += BATCH) {
      this.addBatch(list.slice(i, i + BATCH), c, s, kLat, kLon);
      await new Promise((r) => setTimeout(r, 0)); // let frames through
    }
    this.state = 'ready';
    this.count = list.length;
  }

  addBatch(batch, c, s, kLat, kLon) {
    const pos = [], nor = [], uv = [], col = [], idx = [];
    const toLocal = (x, z) => {
      // city game (x grid-east, z grid-south) -> east, north (m)
      const w = -z;
      return [x * c + w * s, -x * s + w * c];
    };
    const tmpColor = new THREE.Color();
    for (const b of batch) {
      const [ce, cn] = toLocal(b.cx, b.cz);
      const lat = LAT0 + cn * kLat, lon = LON0 + ce * kLon;
      const ground = this.globe.heightAt(lat, lon);
      const drop = (ce * ce + cn * cn) / (2 * R); // the Earth curving away from the tangent plane
      const y0 = ground - drop - 10; // footing below grade so no building floats on coarse terrain
      const y1 = ground - drop + b.height;
      // facade colour by era: brownstone and brick, then limestone, then glass and steel
      const yr = b.year || 1950;
      if (yr < 1920) tmpColor.setHSL(0.06 + Math.random() * 0.03, 0.35, 0.42 + Math.random() * 0.1);
      else if (yr < 1960) tmpColor.setHSL(0.1, 0.18, 0.62 + Math.random() * 0.12);
      else tmpColor.setHSL(0.57 + Math.random() * 0.05, 0.12, 0.45 + Math.random() * 0.15);
      if (b.height > 120) tmpColor.multiplyScalar(0.92);
      for (const poly of b.polygons) {
        const rings = [poly.outer, ...poly.holes];
        for (const ring of rings) {
          let along = 0;
          // walls face out of the building whichever way the survey wound the ring
          let area = 0;
          for (let k = 0; k < ring.length; k++) { const p = ring[k], q = ring[(k + 1) % ring.length]; area += p.x * q.z - q.x * p.z; }
          const outer = ring === poly.outer;
          // the game's z points south, so a ring counter-clockwise on the map has negative area in (x, z)
          const sgn = (outer ? area < 0 : area > 0) ? 1 : -1;
          for (let k = 0; k < ring.length; k++) {
            const p = ring[k], q = ring[(k + 1) % ring.length];
            const [e0, n0] = toLocal(p.x, p.z), [e1, n1] = toLocal(q.x, q.z);
            const len = Math.hypot(e1 - e0, n1 - n0);
            if (len < 0.3) continue;
            // local frame: x east, y up, z south
            const base = pos.length / 3;
            pos.push(e0, y0, -n0, e1, y0, -n1, e1, y1, -n1, e0, y1, -n0);
            const nx = sgn * (n1 - n0) / len, nz = sgn * (e1 - e0) / len; // outward
            for (let v = 0; v < 4; v++) nor.push(nx, 0, nz);
            const u0 = along / 4, u1 = (along + len) / 4, v0 = 0, v1 = (y1 - y0) / 3.6;
            uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
            for (let v = 0; v < 4; v++) col.push(tmpColor.r, tmpColor.g, tmpColor.b);
            idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
            along += len;
          }
        }
        // roof
        const contour = poly.outer.map((p) => { const [e, n] = toLocal(p.x, p.z); return new THREE.Vector2(e, n); });
        const holes = poly.holes.map((h) => h.map((p) => { const [e, n] = toLocal(p.x, p.z); return new THREE.Vector2(e, n); }));
        let tris;
        try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { continue; }
        const all = contour.concat(...holes);
        const base = pos.length / 3;
        for (const v of all) {
          pos.push(v.x, y1, -v.y);
          nor.push(0, 1, 0);
          uv.push(0.05, 0.05);
          col.push(tmpColor.r * 0.7, tmpColor.g * 0.7, tmpColor.b * 0.7);
        }
        for (const t of tris) idx.push(base + t[0], base + t[2], base + t[1]);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mat = this.material.clone();
    mat.side = THREE.DoubleSide; // footprint winding varies
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.mats = this.mats || [];
    this.mats.push(mat);
  }

  setNight(night) {
    if (this.mats) for (const m of this.mats) m.emissiveIntensity = night * 1.6;
  }
}
