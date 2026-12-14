// The aircraft, rebuilt from aerospace geometry (aerogeo.js): lofted fuselages through cross-section stations, NACA
// airfoil wings and fins, hinged control surfaces that follow the stick, framed canopies, intakes, nozzles with hot
// cores, fan nacelles on pylons, landing gear with oleo struts and doors, and navigation lights and strobes.
// All are original designs. Nose toward -z, up +y, metres.

import * as THREE from 'three';
import { loft, wing, mergeAll, mirrorX, revolve, skin, glass, navLight } from './aerogeo.js';
import { bodyPaint, foilPaint } from './aircraftPaint.js';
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

// Consolidate all rigid parts sharing a finish. Hinges and gear keep their own transforms.
function batch(group) {
  const bins = new Map();
  for (const o of group.children) {
    if (!o.isMesh || o.material.transparent || group.userData.fans?.includes(o)) continue;
    if (!bins.has(o.material)) bins.set(o.material, []);
    bins.get(o.material).push(o);
  }
  for (const [mat,objects] of bins) {
    if (objects.length < 2) continue;
    const geometries = objects.map(o => {
      o.updateMatrix();
      return o.geometry.applyMatrix4(o.matrix);
    });
    group.remove(...objects);
    mesh(mergeAll(geometries), mat, group);
  }
  return group;
}

function alloy(color, roughness=.38, metalness=.55) {
  return new THREE.MeshStandardMaterial({color,roughness,metalness});
}

// [lateral offset, station, tyre radius, tandem axles, wheel well height]
function gear(group, points, height) {
  const g = new THREE.Group();
  const steel = alloy(0xbbc2c9), chrome = alloy(0xf0f5ff,.2,.88);
  const rubber = alloy(0x181a1f,.88,.04), hub = alloy(0x464c53,.46,.63);
  const door = alloy(0x8997a4,.45,.29);
  function rod(start,end,r,mat) {
    const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end);
    const v = b.clone().sub(a);
    const m = mesh(new THREE.CylinderGeometry(r,r,v.length(),10),mat,g);
    m.position.lerpVectors(a,b,.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize());
  }
  for (const [x,z,r,bogie,well=0] of points) {
    const y = -height+r, off = x<0 ? -1:1;
    const top = well, mid = THREE.MathUtils.lerp(top,y,.54);
    const pair = bogie || points.length > 3;
    const sx = x-(pair?0:.35*r*off);
    rod([sx,top,z],[sx,mid,z],.235*r,steel);
    rod([sx,mid,z],[sx,y,z],.147*r,chrome);
    rod([sx,mid+.22*r,z],[sx,mid,z],.28*r,hub);
    rod([sx,top,z+1.45*r],[sx,mid,z],.115*r,steel);
    rod([sx,mid,z],[sx,mid-.32*r,z-.38*r],.068*r,steel);
    rod([sx,mid-.32*r,z-.38*r],[sx,y+.08*r,z],.068*r,steel);
    if (bogie) rod([x,y,z-r*1.21],[x,y,z+r*1.21],.22*r,hub);
    for (const dz of bogie?[-r*1.15,r*1.15]:[0]) {
      rod([x-r*(pair?.7:.4),y,z+dz],[x+r*(pair?.7:.4),y,z+dz],r*.17,steel);
      for(const dx of pair?[-.5*r,.5*r]:[0]) {
        const at = (geo,mat) => mesh(geo,mat,g).position.set(x+dx,y,z+dz);
        at(new THREE.TorusGeometry(.717*r,.283*r,10,28).rotateY(Math.PI/2),rubber);
        for (const [radius, width, mat] of [[.51,.37,steel],[.37,.41,hub],[.225,.46,steel]]) {
          at(new THREE.CylinderGeometry(radius*r,radius*r,width*r,20).rotateZ(Math.PI/2),mat);
        }
      }
    }
    const h = .59 * (top-y);
    const d = mesh(new THREE.BoxGeometry(.082*r,h,(bogie?3.9:1.9)*r),door,g);
    d.position.set(x+off*r*(pair?1.02:.62),top-h*.54,z);
    d.rotation.z=off*.15;
  }
  group.add(batch(g));
  group.userData.gear = g;
}

// A ring of overlapping metal petals with ceramic liners and an inset hot core.
let heatMap, exhaustMap;
function nozzle(group, x, y, z, r, len, colorOuter = 0x494e57) {
  const ring = (...points) => revolve(points.map(([v,w])=>[z+v*len,w*r]),64).translate(x,y,0);
  const dark = alloy(0x15181e,.62,.28);
  const edge = alloy(0x9b8e7e,.32,.82);
  mesh(ring([0,1.045],[.17,1.04],[.2,1.008],[.28,1.006],[.99,.819],[1,.799],[.93,.778],[.26,.71],[.26,0]),dark,group);
  mesh(ring([.09,1.05],[.123,1.05],[.126,1.039]),edge,group);
  mesh(ring([.22,1.019],[.252,1.023],[.256,1.001]),edge,group);
  const shells = [];
  for (let i=0;i<18;i++) {
    const verts=[], idx=[];
    for(const [j,[v,w]] of [[.27,1.032],[.35,1.028],[.94,.879],[1,.857],[1,.799],[.67,.733]].entries()) {
      for(let k=0;k<4;k++) {
        const a = Math.PI*2*(i+(k-1.5)*.318)/18;
        const radius = (k===0 || k===3 ? w-.019 : w)*r;
        verts.push(x+Math.cos(a)*radius,y+Math.sin(a)*radius,z+len*v);
        if(k && j) {
          const n=j*4+k;
          idx.push(n-5,n-4,n-1,n-4,n,n-1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
    geo.setIndex(idx);
    shells.push(geo);
  }
  mesh(mergeAll(shells),alloy(colorOuter,.34,.74),group);

  if(!heatMap) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const c = canvas.getContext('2d'), gradient = c.createRadialGradient(128,128,0,128,128,127);
    for(const [p,col] of [[0,'#441212'],[.26,'#942513'],[.28,'#ffe2a6'],[.37,'#c12a0b'],[.61,'#ff5817'],[.74,'#ffe5ac'],[.8,'#ff681b'],[1,'#3a0a03']]) gradient.addColorStop(p,col);
    c.fillStyle=gradient; c.fillRect(0,0,256,256);
    c.translate(128,128);
    for(let i=0;i<28;i++) { c.rotate(Math.PI/14); c.fillStyle='#19060380'; c.fillRect(22,0,111,4); }
    heatMap = new THREE.CanvasTexture(canvas);
    heatMap.colorSpace=THREE.SRGBColorSpace;
    const plume = document.createElement('canvas');
    plume.width=512; plume.height=128;
    const ctx=plume.getContext('2d');
    for(let i=0;i<512;i++) {
      const f=i/511, strength=(1-f)**1.8, k=.5+.5*Math.sin(f*25);
      const grad=ctx.createLinearGradient(0,0,0,128);
      for(const [stop,col] of [[0,'#264aff00'],[.16,'#739dff44'],[.33,'#bfcfff88'],[.5,'#fff3d8'],[.67,'#bfcfff88'],[.84,'#739dff44'],[1,'#264aff00']]) grad.addColorStop(stop,col);
      ctx.fillStyle=grad; ctx.globalAlpha=strength*(.5+k*.5); ctx.fillRect(i,0,1,128);
    }
    exhaustMap = new THREE.CanvasTexture(plume);
    exhaustMap.colorSpace=THREE.SRGBColorSpace;
  }
  const hot = new THREE.MeshStandardMaterial({color:0x231716,emissive:0xffcc99,emissiveMap:heatMap,emissiveIntensity:.5});
  mesh(new THREE.CircleGeometry(.726*r,48).translate(x,y,z+.39*len),hot,group);
  group.userData.hot.push(hot);
  const plume = new THREE.Group();
  plume.position.set(x,y,z+.9*len);
  const core = new THREE.MeshBasicMaterial({map:exhaustMap,transparent:true,opacity:0,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,depthWrite:false});
  core.forceSinglePass = true;
  const planes = [];
  for(let j=0;j<4;j++) {
    planes.push(new THREE.PlaneGeometry(r*10,r*2.25).translate(r*5,0,0).rotateY(-Math.PI/2).rotateZ(j*Math.PI/4));
  }
  plume.add(new THREE.Mesh(mergeAll(planes),core));
  plume.userData = { core, diamonds: [] };
  plume.visible = false;
  group.add(plume);
  group.userData.plumes.push(plume);
}

function lights(group, { left, right, tail, strobes = [], beacons = [] }) {
  const L = { nav: [], strobes: [], beacons: [] };
  const add = (pos, color, size, list) => { const s = navLight(color, size); s.position.set(...pos); group.add(s); list.push(s); };
  add(left, 0xff2a20, 0.47, L.nav);
  add(right, 0x20ff60, 0.47, L.nav);
  if (tail) add(tail, 0xffffff, .46, L.nav);
  for (const p of strobes) add(p, 0xffffff, 1.2, L.strobes);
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
export function kestrel(paint = 0xffffff) {
  const g = base();
  const sk = skin(0x8b9aa9, { rough: 0.62, metal: 0.18, bump: 0.5 });
  sk.color.multiply(new THREE.Color(paint));
  const dark = alloy(0x202a35,.36,.44);
  const body = loft([
    { z: -7.7, w: 0.02, ht: 0.02, hb: 0.02, y: -0.05, n: 1.6 },
    { z: -7.0, w: 0.26, ht: 0.22, hb: 0.18, y: -0.03, n: 1.5 },
    { z: -6.0, w: 0.52, ht: 0.42, hb: 0.36, y: 0, n: 1.6, nb: 1.9 },
    { z: -4.6, w: 0.78, ht: 0.62, hb: 0.5, n: 1.9, nb: 2.4 },
    { z: -3.0, w: 1.25, ht: 0.66, hb: 0.58, n: 2.6, nb: 3.2 },
    { z: -1.0, w: 1.58, ht: 0.64, hb: 0.62, n: 3.2, nb: 3.4 },
    { z: 2.0, w: 1.62, ht: 0.6, hb: 0.6, n: 3.2, nb: 3.2 },
    { z: 4.6, w: 1.25, ht: 0.56, hb: 0.54, n: 2.8 },
    { z: 6.6, w: 0.72, ht: 0.57, hb: 0.57, n: 2.2 },
    { z: 7.0, w: 0.6, ht: 0.58, hb: 0.58, n: 2 }
  ], { radial: 64, samples: 110, caps: true });
  const finish = bodyPaint(body, 'kestrel');
  finish.color.set(paint);
  mesh(body, finish, g);
  // Smoked hood, continuous sill, seal and bowed rails.
  const hood = [
    { z: -5.93, w: .02, ht: .02, hb: .02, y: .385 },
    { z: -5.22, w: .30, ht: .343, hb: .10, y: .5 },
    { z: -4.18, w: .418, ht: .571, hb: .15, y: .55, n: 2.23 },
    { z: -3.44, w: .441, ht: .585, hb: .15, y: .565, n: 2.22 },
    { z: -2.62, w: .394, ht: .43, hb: .14, y: .56 },
    { z: -1.04, w: .05, ht: .04, hb: .05, y: .58 }
  ];
  const glazing = glass(0x163552);
  glazing.iridescence=.39;
  glazing.iridescenceThicknessMinimum=260;
  glazing.iridescenceThicknessMaximum=375;
  const bubble = loft(hood,{radial:44,samples:54});
  mesh(bubble,glazing,g);
  const coaming = hood.map(v=>({...v,w:v.w*1.088,ht:v.ht*.374,hb:.11}));
  mesh(loft(coaming,{radial:32,samples:32}),dark,g);
  for(const span of [[13,14],[22,23],[39,40]]) {
    const ring = bubble.clone();
    const index = ring.index;
    ring.setIndex(Array.from(index.array.slice(span[0]*44*6,span[1]*44*6)));
    ring.translate(0,-.54,0).scale(1.031,1.023,1).translate(0,.54,0);
    mesh(ring,dark,g);
  }
  // Swept intake lips with recessed, shaded throats.
  const duct = alloy(0x0c1118,.87,.11);
  const throat = loft([
    {z:-3.64,w:.394,ht:.33,hb:.35,y:-.141,n:5},
    {z:-3.61,w:.433,ht:.376,hb:.406,y:-.141,n:5},
    {z:-3.42,w:.451,ht:.39,hb:.411,y:-.14,n:5},
    {z:-1.68,w:.465,ht:.428,hb:.43,y:-.131,n:4},
    {z:.35,w:.22,ht:.28,hb:.26,y:-.1,n:3}
  ], {radial:32,samples:32});
  const tunnel = loft([
    {z:-3.64,w:.394,ht:.33,hb:.35,y:-.141,n:5},
    {z:-3.25,w:.367,ht:.311,hb:.32,y:-.144,n:4},
    {z:-2.98,w:.001,ht:.001,hb:.001,y:-.12}
  ],{radial:32,samples:8});
  duct.side=THREE.DoubleSide;
  for (const [shell,material] of [[throat,sk],[tunnel,duct]]) {
    const p=shell.attributes.position;
    for(let i=0;i<p.count;i++) {
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      const weight = Math.max(0,Math.min(1,(-z-1.5)/1.38));
      p.setXYZ(i,x+1.196+.24*y*weight,y,z+weight*(.24*x-.36*y));
    }
    shell.computeVertexNormals();
    mesh(mergeAll([shell,mirrorX(shell)]),material,g);
  }
  // Narrow shoulder fairings tie the wing box into the upper fuselage.
  const fairing = wing([
    {x:1.13, y:-.025, z:-2.38, c:6.41, t:.085},
    {x:1.49, y:-.075, z:-1.57, c:5.4, t:.071},
    {x:2.19, y:-.108, z:.18, c:3.16, t:.039}
  ]);
  mesh(fairing.geo,sk,g);
  // wing with flaperons
  const w = wing([
    { x: 1.0, y: -0.12, z: -0.9, c: 5.4, t: 0.05 },
    { x: 3.2, y: -0.1, z: 1.0, c: 3.3, t: 0.045 },
    { x: 5.1, y: -0.08, z: 2.5, c: 1.7, t: 0.04 }
  ], { controls: [{ from: 0, to: 2, hinge: 0.76, name: 'aileron' }] });
  const wPaint = foilPaint(w, 'kestrel', false);
  wPaint.color.copy(finish.color);
  mesh(w.geo, wPaint, g);
  for (const s of w.surfaces) addSurface(g, s, wPaint, 'aileron');
  // all-moving canards
  const c = wing([{ x: 0.64, y: 0.27, z: -4.15, c: 1.64, t: 0.065 }, { x: 2.6, y: 0.32, z: -2.98, c: 0.62, t: 0.05 }], { controls: [{ from: 0, to: 1, hinge: 0.18 }] });
  mesh(c.geo, dark, g);
  for (const s of c.surfaces) addSurface(g, s, sk, 'canard');
  // V-tail with ruddervators
  const v = fin([{ x: 0, y: 0, z: 4.2, c: 2.7, t: 0.045 }, { x: 2.7, y: 0, z: 6.3, c: 1.1, t: 0.04 }],
    { cant: 0.72, offset: [0.62, 0.42, 0], controls: [{ from: 0, to: 1, hinge: 0.68 }], mirror: true });
  const vPaint = foilPaint(v, 'kestrel', true);
  vPaint.color.copy(finish.color);
  mesh(v.geo, vPaint, g);
  for (const s of v.surfaces) addSurface(g, s, vPaint, 'ruddervator');
  nozzle(g, 0, -0.02, 6.7, 0.64, 1.1);
  gear(g, [[0,-4.6,.285,false,-.42],[-1.4,1.2,.365,false,-.31],[1.4,1.2,.365,false,-.31]], 1.75);
  lights(g, { left: [-5.1, -0.06, 3.3], right: [5.1, -0.06, 3.3], tail: [0, 0.5, 7.4], strobes: [[0, -0.7, 0.5]] });
  return batch(g);
}

// Red Viper: the opposing force's twin-engine, twin-tail air-superiority fighter. 19 m.
export function redViper() {
  const g = base();
  const sk = skin(0x65737b, { rough: 0.58, metal: 0.2 });
  const body = loft([
    { z: -9.5, w: 0.02, ht: 0.02, hb: 0.02, y: -0.1 },
    { z: -8.0, w: 0.42, ht: 0.4, hb: 0.36, y: -0.05 },
    { z: -6.0, w: 0.72, ht: 0.62, hb: 0.5, n: 2.2 },
    { z: -3.5, w: 1.5, ht: 0.55, hb: 0.6, n: 3.4 },
    { z: 0, w: 2.0, ht: 0.55, hb: 0.62, n: 3.8 },
    { z: 5, w: 1.9, ht: 0.5, hb: 0.6, n: 3.6 },
    { z: 8.6, w: 1.5, ht: 0.48, hb: 0.5, n: 3 },
    { z: 9.2, w: 1.4, ht: 0.46, hb: 0.48, n: 3 }
  ], { radial: 44, samples: 100, caps:true });
  mesh(body, bodyPaint(body,'viper'), g);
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
  const wPaint = foilPaint(w,'viper');
  mesh(w.geo, wPaint, g);
  for (const s of w.surfaces) addSurface(g, s, wPaint, 'aileron');
  const st = wing([{ x: 1.5, y: 0, z: 6.4, c: 3.0, t: 0.04 }, { x: 4.4, y: -0.1, z: 8.2, c: 1.3, t: 0.035 }], { controls: [{ from: 0, to: 1, hinge: 0.15 }] });
  mesh(st.geo, sk, g);
  for (const s of st.surfaces) addSurface(g, s, sk, 'elevator');
  const f = fin([{ x: 0, y: 0, z: 5.2, c: 3.6, t: 0.045 }, { x: 3.2, y: 0, z: 7.8, c: 1.4, t: 0.04 }],
    { cant: 0.22, offset: [1.33, 0.25, 0], controls: [{ from: 0, to: 1, hinge: 0.7 }], mirror: true });
  const fPaint = foilPaint(f,'viper',true);
  mesh(f.geo, fPaint, g);
  for (const s of f.surfaces) addSurface(g, s, fPaint, 'rudder');
  for (const x of [-0.75, 0.75]) nozzle(g, x, 0, 8.8, 0.5, 1.0);
  lights(g, { left: [-7.2, -0.2, 4.4], right: [7.2, -0.2, 4.4], strobes: [[0, -0.7, 1]] });
  return batch(g);
}

// Nightglass: Mach 3.3 reconnaissance jet. A slender body, a big ventral engine, an aft cranked delta with
// wingtip fins. 30 m, 15 m span.
export function nightglass() {
  const g = base();
  const ti = skin(0x4a4b4e, { rough: 0.35, metal: 0.85 });
  const body = loft([
    { z: -15.5, w: 0.02, ht: 0.02, hb: 0.02 },
    { z: -14.5, w: 0.18, ht: 0.16, hb: 0.16 },
    { z: -12, w: 0.55, ht: 0.52, hb: 0.48 },
    { z: -8, w: 0.95, ht: 0.85, hb: 0.8 },
    { z: -2, w: 1.15, ht: 0.92, hb: 0.92, n: 2.3 },
    { z: 6, w: 1.1, ht: 0.85, hb: 0.9, n: 2.4 },
    { z: 12, w: 0.85, ht: 0.65, hb: 0.7 },
    { z: 15, w: 0.09, ht: 0.095, hb: 0.11 }
  ], { radial: 40, samples: 120, caps: true });
  const finish = bodyPaint(body, 'nightglass');
  mesh(body, finish, g);
  mesh(loft([
    { z: -11.2, w: 0.02, ht: 0.02, hb: 0.02, y: 0.6 },
    { z: -10.2, w: 0.32, ht: 0.28, hb: 0.04, y: 0.72 },
    { z: -8.6, w: 0.36, ht: 0.3, hb: 0.04, y: 0.76 },
    { z: -7.2, w: 0.04, ht: 0.04, hb: 0.04, y: 0.8 }
  ], { radial: 28, samples: 30 }), glass(0x1d2228), g);
  // the ventral engine with its inlet spike
  const pod = loft([
    { z: -3.2, w: .814, ht: .815, hb: .815, y: -1.27 },
    { z: -2.2, w: 1.0, ht: 0.9, hb: 0.95, y: -1.27 },
    { z: 4, w: 1.2, ht: 1.0, hb: 1.15, y: -1.27 },
    { z: 11, w: 1.15, ht: 0.95, hb: 1.1, y: -1.28 },
    { z: 13.4, w: 1.05, ht: 0.95, hb: 1.0, y: -1.28 }
  ], { radial: 36, samples: 60, uRepeat: 6 });
  mesh(pod, ti, g);
  const spike = revolve([[-4.6, 0.01], [-3.6, 0.32], [-2.6, 0.5]], 24);
  spike.translate(0, -1.27, 0);
  mesh(spike, ti, g);
  const intakeLip = revolve([[-3.18,.72],[-3.22,.726],[-3.252,.79],[-3.2,.818]],44);
  mesh(intakeLip.translate(0,-1.27,0),ti,g);
  const intake = revolve([[-3.18,0],[-3.18,.72]],44);
  mesh(intake.translate(0,-1.27,0),alloy(0x0b1017,.7,.16),g);
  const w = wing([
    { x: 0.9, y: -0.42, z: -3.5, c: 15, t: 0.035 },
    { x: 4.4, y: -0.6, z: 4.6, c: 7.6, t: 0.032 },
    { x: 7.5, y: -0.55, z: 9.6, c: 3.0, t: 0.03 }
  ], { controls: [{ from: 0, to: 2, hinge: 0.84 }], chordSamples: 26 });
  const wPaint = foilPaint(w, 'nightglass', false);
  mesh(w.geo, wPaint, g);
  for (const s of w.surfaces) addSurface(g, s, wPaint, 'elevon');
  const f = fin([{ x: 0, y: 0, z: 9.3, c: 3.2, t: 0.04 }, { x: 2.5, y: 0, z: 11.3, c: 1.3, t: 0.035 }],
    { cant: 0.12, offset: [7.3, -0.5, 0], controls: [{ from: 0, to: 1, hinge: 0.7 }], mirror: true });
  const fPaint = foilPaint(f, 'nightglass', true);
  mesh(f.geo, fPaint, g);
  for (const s of f.surfaces) addSurface(g, s, fPaint, 'rudder');
  nozzle(g, 0, -1.28, 13.3, 1.0, 1.4, 0x55575a);
  gear(g, [[0,-9,.42,false,-.61],[-2.3,3.8,.55,false,-.61],[2.3,3.8,.55,false,-.61]], 2.6);
  lights(g, { left: [-7.5, -0.5, 11], right: [7.5, -0.5, 11], strobes: [[0, -2.422, 2]] });
  return batch(g);
}

// Halcyon: Mach 6 strike demonstrator, a waverider. Flat compression belly, peaked spine, integrated scramjet
// inlet, canted fins, trailing-edge elevons. 24 m.
export function halcyon() {
  const g = base();
  const sk = skin(0x2c2f34, { rough: 0.48, metal: 0.4, bump: 0.35 });
  const belly = skin(0x17181b, { rough: 0.75, metal: 0.2 });
  const body = loft([
    { z: -12.2, w: 0.04, ht: 0.03, hb: 0.03, n: 1.4, nb: 6 },
    { z: -9, w: 1.1, ht: 0.38, hb: 0.12, n: 1.3, nb: 6 },
    { z: -4, w: 2.8, ht: 0.95, hb: 0.22, n: 1.35, nb: 7 },
    { z: 2, w: 4.6, ht: 1.35, hb: 0.3, n: 1.45, nb: 7 },
    { z: 7, w: 5.8, ht: 1.2, hb: 0.32, n: 1.4, nb: 7 },
    { z: 10.5, w: 6.1, ht: 0.75, hb: 0.3, n: 1.35, nb: 7 },
    { z: 11.2, w: 6.1, ht: 0.19, hb: 0.19, n: 1.3, nb: 7 }
  ], { radial: 56, samples: 110, caps: true });
  const finish = bodyPaint(body, 'halcyon');
  mesh(body, finish, g);
  const inlet = loft([
    { z: -3.5, w: 0.6, ht: 0.05, hb: 0.12, y: -0.25, n: 6 },
    { z: -2, w: 1.15, ht: 0.05, hb: 0.5, y: -0.25, n: 6 },
    { z: 8, w: 1.2, ht: 0.05, hb: 0.55, y: -0.25, n: 6 },
    { z: 11.1, w: 1.1, ht: 0.12, hb: 0.45, y: -0.25, n: 5 }
  ], { radial: 28, samples: 50, caps: true });
  mesh(inlet, belly, g);
  mesh(loft([
    { z: -7.6, w: 0.02, ht: 0.02, hb: 0.02, y: 0.3 },
    { z: -6.6, w: 0.3, ht: 0.4, hb: 0.1, y: 0.56 },
    { z: -5.2, w: 0.32, ht: 0.44, hb: 0.1, y: 0.66 },
    { z: -4.2, w: 0.03, ht: 0.03, hb: 0.03, y: 0.85 }
  ], { radial: 24, samples: 24 }), glass(0x262012), g);
  // A dark, conformal rim follows the saddle of the raised windshield.
  mesh(loft([
    {z:-6.37,w:.327,ht:.435,hb:.1,y:.592},
    {z:-6.31,w:.33,ht:.439,hb:.1,y:.599}
  ],{radial:28,samples:2}),belly,g);
  const f = fin([{ x: 0, y: 0, z: 6.6, c: 4.2, t: 0.058 }, { x: 2.6, y: 0, z: 9.8, c: 1.3, t: 0.03 }],
    { cant: 0.5, offset: [3.3, 0.06, 0], controls: [{ from: 0, to: 1, hinge: 0.72 }], mirror: true });
  const fPaint = foilPaint(f, 'halcyon', true);
  mesh(f.geo, fPaint, g);
  for (const s of f.surfaces) addSurface(g, s, fPaint, 'rudder');
  const e = wing([{ x: 1.4, y: -0.02, z: 10.9, c: 1.1, t: 0.03 }, { x: 5.7, y: -0.02, z: 10.9, c: 1.0, t: 0.03 }], { controls: [{ from: 0, to: 1, hinge: 0.04 }] });
  mesh(e.geo, sk, g);
  for (const s of e.surfaces) addSurface(g, s, sk, 'elevon');
  for(const x of [-.49,.49]) nozzle(g, x, -.394, 10.73, .384, .93);
  gear(g, [[0, -6, 0.4], [-1.8, 5, 0.5], [1.8, 5, 0.5]], 1.9);
  lights(g, { left: [-6.0, 0, 11], right: [6.0, 0, 11], strobes: [[0, -0.8, 2]] });
  return batch(g);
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
  const wPaint = foilPaint(w, 'umbra', false);
  mesh(w.geo, wPaint, g);
  for (const s of w.surfaces) addSurface(g, s, wPaint, 'elevon');
  // cockpit hump and engine nacelles blended into the upper surface
  mesh(loft([
    { z: -10.2, w: 0.1, ht: 0.05, hb: 0.05, y: 0.4 },
    { z: -8.4, w: 1.5, ht: 0.75, hb: 0.7, y: 1.15, n: 2.4 },
    { z: -5.5, w: 1.9, ht: 0.85, hb: 0.1, y: 1.2, n: 2.6 },
    { z: -2.5, w: 1.6, ht: 0.55, hb: 0.1, y: 1.15, n: 2.6 },
    { z: 1, w: 0.2, ht: 0.05, hb: 0.05, y: .9 }
  ], { radial: 32, samples: 40 }), sk, g);
  // Recessed windscreen panes wrapped around the cabin sides.
  const screen = glass(0x0c2136);
  const brow = loft([
    {z:-9.85,w:.24,ht:.09,hb:.31,y:1.31},
    {z:-8.7,w:1.323,ht:.304,hb:.54,y:1.66,n:2.6},
    {z:-7.52,w:1.312,ht:.14,hb:.41,y:1.74,n:2.6}
  ],{radial:36,samples:24,caps:true});
  mesh(brow,screen,g);
  const spine = loft([
    {z:-9.94,w:.035,ht:.11,hb:.47,y:1.31},
    {z:-8.7,w:.042,ht:.33,hb:.54,y:1.66},
    {z:-7.52,w:.06,ht:.157,hb:.41,y:1.74}
  ],{radial:12,samples:20});
  mesh(spine,sk,g);
  for (const s of [-1, 1]) {
    const hump = loft([
      { z: -5.2, w: 1.08, ht: .62, hb: .44, y: 1, n: 3.8 },
      { z: -4.55, w: 1.33, ht: .84, hb: .42, y: .885, n: 2.6 },
      { z: 1.5, w: 1.64, ht: .71, hb: .52, y: .74, n: 2.6 },
      { z: 5, w: 1.25, ht: 0.25, hb: 0.27, y: 0.35 }
    ], { radial: 28, samples: 36, caps: true });
    hump.translate(s * 3.4, 0, 0);
    mesh(hump, sk, g);
    const throat = loft([
      {z:-5.26,w:.94,ht:.188,hb:.3,y:1.344,n:4},
      {z:-5.16,w:1,ht:.21,hb:.31,y:1.334,n:4}
    ],{samples:2,radial:28,caps:true});
    mesh(throat.translate(s*3.4,0,0),alloy(0x0a0e11,.8,.12),g);
    for(let k=-2;k<=2;k++) {
      mesh(new THREE.BoxGeometry(.026,.355,.08).translate(s*3.4+k*.3,1.31,-5.25),dark,g);
    }
    const slot = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 1.0), dark);
    slot.position.set(s * 3.4, 0.34, 5.5);
    g.add(slot);
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x220a00, emissive: 0xff5a10, emissiveIntensity: 0.15 });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.12), glowMat);
    glow.position.set(s * 3.4, 0.34, 6.01);
    g.add(glow);
    g.userData.hot.push(glowMat);
  }
  gear(g, [[0, -6.5, 0.55], [-4.2, 1, 0.65, true], [4.2, 1, 0.65, true]], 2.9);
  lights(g, { left: [-26, 0.45, 9.6], right: [26, 0.45, 9.6], strobes: [[0, -0.9, 0]] });
  return batch(g);
}

// Atlas Heavy: a four-engine wide-body airliner in Slop Air colours. 72 m long, 78 m span.
export function atlasHeavy() {
  const g = base();
  const white = skin(0xf2f4f6, { rough: 0.35, metal: 0.08, clearcoat: 0.6, bump: 0.25 });
  const grey = skin(0xb4b9be, { rough: 0.4, metal: 0.55 });
  const blue = skin(0x1d4c8f, { rough: 0.35, metal: 0.1, clearcoat: 0.6, bump: 0.2 });
  const body = loft([
    { z: -36, w: 0.01, ht: 0.01, hb: 0.01, y: -0.6 },
    { z: -35.76, w: .81, ht: .65, hb: .82, y:-.58 },
    { z: -35.2, w: 1.44, ht: 1.08, hb: 1.39, y:-.49 },
    { z: -33.5, w: 2.3, ht: 1.84, hb: 2.4, y: -0.23 },
    { z: -30, w: 3.1, ht: 3.2, hb: 3.3, y: 0 },
    { z: -26, w: 3.3, ht: 3.55, hb: 3.45, y: 0 },
    { z: 18, w: 3.3, ht: 3.55, hb: 3.45, y: 0 },
    { z: 26, w: 2.7, ht: 2.8, hb: 2.2, y: 0.8 },
    { z: 32, w: 1.6, ht: 1.7, hb: 1.0, y: 1.8 },
    { z: 36, w: 0.5, ht: 0.5, hb: 0.4, y: 2.4 }
  ], { radial: 64, samples: 164, caps: true });
  const finish = bodyPaint(body, 'atlas');
  mesh(body, finish, g);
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
  const wPaint = foilPaint(w, 'atlas', false);
  mesh(w.geo, wPaint, g);
  for (const s of w.surfaces) addSurface(g, s, wPaint, s.name === 'flap' ? 'flap' : 'aileron');
  // winglets
  const wl = fin([{ x: 0, y: 0, z: 14.6, c: 3.2, t: 0.09 }, { x: 3.6, y: 0, z: 17.2, c: 1.3, t: 0.08 }], { cant: 0.1, offset: [38.6, 0.4, 0], mirror: true });
  mesh(wl.geo, blue, g);
  const hs = wing([{ x: 0.8, y: 1.4, z: 25.5, c: 7.2, t: 0.1 }, { x: 12.5, y: 2.2, z: 31.5, c: 2.6, t: 0.09 }], { controls: [{ from: 0, to: 1, hinge: 0.7 }], panelTex: 0.5 });
  mesh(hs.geo, white, g);
  for (const s of hs.surfaces) addSurface(g, s, white, 'elevator');
  const vf = fin([{ x: 0, y: 0, z: 23.5, c: 10.5, t: 0.11 }, { x: 13.5, y: 0, z: 32, c: 3.8, t: 0.1 }], { offset: [0, 2.6, 0], controls: [{ from: 0, to: 1, hinge: 0.7 }] });
  const vfPaint = foilPaint(vf, 'atlas', true);
  mesh(vf.geo, vfPaint, g);
  for (const s of vf.surfaces) addSurface(g, s, vfPaint, 'rudder');
  // Polished inlet rings, recessed fan discs, curved vanes and tapered pylons.
  const fanMat = alloy(0x465568,.35,.58), duct = alloy(0x10161e,.65,.29);
  const lip = alloy(0xdce0e8,.27,.71), spinner = alloy(0x71808a,.22,.69);
  const casing = alloy(0x133d76,.29,.26), pinstripe = alloy(0xffb81a,.32,.3);
  const blades = [];
  for(let i=0;i<22;i++) {
    const phi=i*Math.PI/11, pos=[], index=[];
    for(let j=0;j<=5;j++) {
      const k = j/5, a = phi + .51*k*k - .25*k, r = .27+1.005*k;
      for(const d of [0,1]) {
        const t = a + d*(.22+.16*(1-k));
        pos.push(r*Math.cos(t),r*Math.sin(t),.88+d*.17-.22*k);
      }
      const o=j*2;
      if(j>0) index.push(o-2,o-1,o,o,o-1,o+1);
    }
    const blade = new THREE.BufferGeometry();
    blade.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    blade.setIndex(index);
    blades.push(blade);
  }
  const rotors = mergeAll(blades);
  g.userData.fans = [];
  for (const x of [-22,-12,12,22]) {
    const ax = Math.abs(x);
    const leZ = ax<14 ? -8.5 + (ax-3)*10.3/11 : 1.8+(ax-14)*13.2/24.6;
    const wy = ax<14 ? -2.6+(ax-3)*.85/11 : -1.75+(ax-14)*2.15/24.6;
    const z = leZ-4.6, y = wy-2.2;
    const ring = (material, ...stations) => mesh(revolve(stations,52).translate(x,y,z),material,g);
    ring(lip,[.43,1.268],[.14,1.27],[.035,1.3],[0,1.35],[.018,1.415],[.08,1.464],[.22,1.524],[.38,1.555]);
    ring(casing,[.38,1.555],[.85,1.623],[1.55,1.652],[3.4,1.56],[3.93,1.512]);
    ring(pinstripe,[3.93,1.512],[4.04,1.497]);
    ring(casing,[4.04,1.497],[4.55,1.42]);
    ring(lip,[4.55,1.42],[4.66,1.396],[4.64,1.32]);
    ring(duct,[4.64,1.32],[4.34,1.29],[4.34,.5]);
    ring(spinner,[4.28,1.047],[4.82,1.025],[5.62,.93],[6.6,.67],[6.61,.62]);
    ring(duct,[6.61,.62],[6.29,.55],[6.29,0]);
    ring(grey,[6.15,.44],[6.7,.36],[7.34,.22],[7.85,.02]);
    ring(duct,[1.3,0],[1.3,1.27],[.43,1.268]);
    ring(spinner,[.18,.01],[.3,.16],[.64,.306],[.9,.34],[1.17,.37]);
    const rotor = mesh(rotors,fanMat,g);
    rotor.position.set(x,y,z);
    g.userData.fans.push(rotor);
    const pylon = fin([{x:0,y:0,z:z+1.79,c:6.22,t:.097},{x:1.22,y:0,z:z+4.85,c:4.75,t:.125}],{offset:[x,y+1.24,0]});
    mesh(pylon.geo,white,g);
  }
  // Tapered flap-track fairings tucked beneath the trailing edge.
  for (const side of [-1,1]) for (const x of [7.6,12.1,17.4,23.5,29.4]) {
    const z = x<14?7+(x-3)*3/11:10+(x-14)*8.3/24.6;
    const y = -2.6+(x-3)*.084;
    const pod = loft([
      {z:z-3.4,w:.045,ht:.06,y:y-.12},
      {z:z-1,w:.25,ht:.36,y:y-.12},
      {z:z+.65,w:.23,ht:.27,y:y-.18},
      {z:z+1.85,w:.032,ht:.04,y:y-.19}
    ],{samples:12,radial:12});
    mesh(pod.translate(side*x,0,0),white,g);
  }
  gear(g, [[0,-28.5,.6,false,-3.25],[-2.35,2,.7,true,-2.9],[2.35,2,.7,true,-2.9],[-5.6,1,.7,true,-2.6],[5.6,1,.7,true,-2.6]], 6.5);
  lights(g, { left: [-38.6, 0.4, 16], right: [38.6, 0.4, 16], tail: [0, 2.4, 36.2], strobes: [[-38.6, 0.4, 17.5], [38.6, 0.4, 17.5], [0, 2.4, 36.4]], beacons: [[0, 3.6, -6], [0, -3.5, 4]] });
  return batch(g);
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
  if (ud.fans) {
    const dt = THREE.MathUtils.clamp(t - (ud.fanClock ?? t), 0, .1);
    ud.fanClock = t;
    for (const fan of ud.fans) fan.rotation.z -= dt * (3 + 35*throttle);
  }
  const L = ud.lights;
  if (L) {
    const strobe = (t % 1.2) < 0.06 || ((t + 0.15) % 1.2) < 0.06;
    for (const s of L.strobes) s.visible = strobe;
    const beacon = (t % 1.0) < 0.15;
    for (const s of L.beacons) s.visible = beacon;
  }
  const heat = afterburner ? 1 : Math.max(0, (throttle - 0.3) / 0.6);
  for (const m of ud.hot || []) m.emissiveIntensity = 0.05 + heat * (afterburner ? 5 : .85);
  for (const p of ud.plumes || []) {
    p.visible = !!afterburner;
    if (!p.visible) continue;
    const { core, diamonds } = p.userData;
    core.opacity = (diamonds.length ? .61 : .35) + .044*Math.sin(t*88);
    core.color.setHSL(alt > 15000 ? 0.6 : 0.07, 1, 0.62);
    diamonds.forEach((dm, i) => { dm.opacity = (0.5 - i * 0.1) * (0.85 + Math.random() * 0.3); });
    p.scale.z = 1 + .052*Math.sin(t*57);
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
