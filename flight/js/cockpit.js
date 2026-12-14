// Original flight decks, modelled in millimetres relative to the pilot's eye.
// Shared power, attitude and navigation displays read the flight model directly.
import * as T from 'three';
import { mergeAll } from './aerogeo.js';

const profiles = {
  kestrel:    { trim: 0x38444b, accent: '#64ffbf', arch: 'bubble', engines: 1, code: 'KS' },
  nightglass: { trim: 0x454449, accent: '#ffbb66', arch: 'narrow', engines: 2, code: 'NG', dials: true },
  halcyon:    { trim: 0x323c4b, accent: '#65edff', arch: 'swept', engines: 2, code: 'HY' },
  umbra:      { trim: 0x3a4540, accent: '#adff8a', arch: 'low', engines: 4, code: 'UM' },
  shuttle:    { trim: 0x73787d, accent: '#91ff95', arch: 'orbital', engines: 3, code: 'OV' },
  atlas:      { trim: 0x76655b, accent: '#7de8ff', arch: 'wide', engines: 4, code: 'AT' },
  x57:        { trim: 0x788189, accent: '#6af6ff', arch: 'cabin', engines: 2, code: 'X57', dials: true }
};

const PI = Math.PI, rad = PI / 180, v = (x, y, z) => new T.Vector3(x, y, z);
const white = '#e7f4fa', amber = '#ffba49', black = '#040a12', cyan = '#56e4ff', green = '#70ffa2';
const heading = h => String((Math.round(h) + 360) % 360).padStart(3, '0');
const altitude = i => Math.round(i.alt * 3.28084);
const knots = i => Math.round(i.ias * 1.94384);

function canvasMaterial(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshBasicMaterial({ map, toneMapped: false });
}

function text(g, msg, x, y, size, color = white, align = 'center', width = 500) {
  g.font = 'bold ' + size + 'px monospace';
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(msg, x, y, width);
}

function line(g, color, width, ...coords) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(coords[0], coords[1]);
  for (let j = 2; j < coords.length; j += 2) g.lineTo(coords[j], coords[j + 1]);
  g.stroke();
}

function arc(g, x, y, radius, color, width = 2, from = 0, to = 2 * PI) {
  g.beginPath();
  g.arc(x, y, radius, from, to);
  g.lineWidth = width;
  g.strokeStyle = color;
  g.stroke();
}

function attitude(g, i) {
  g.save();
  g.translate(256, 176);
  g.rotate(-i.roll * rad);
  g.translate(0, i.pitch * 5);
  const sky = g.createLinearGradient(0, -250, 0, 240);
  sky.addColorStop(0, '#004099');
  sky.addColorStop(0.498, '#38a5ed');
  sky.addColorStop(0.502, '#b17942');
  sky.addColorStop(1, '#563720');
  g.fillStyle = sky;
  g.fillRect(-400, -900, 800, 1800);
  line(g, white, 5, -400, 0, 400, 0);
  for (let d = -90; d <= 90; d += 5) {
    if (!d) continue;
    let y = -d * 5, w = d % 10 ? 24 : 49;
    line(g, white, 3, -w, y, w, y);
    if (w > 24) for (const s of [-1, 1]) text(g, Math.abs(d), s * 70, y, 21);
  }
  g.restore();
  g.save();
  g.translate(256, 176);
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    g.save();
    g.rotate(a * rad);
    line(g, white, 4, 0, -128, 0, a % 30 ? -140 : -149);
    g.restore();
  }
  g.rotate(-i.roll * rad);
  line(g, amber, 5, -9, -102, 0, -122, 9, -102, -9, -102);
  g.restore();
  for (const s of [-1, 1]) {
    for (const [c, w] of [[black, 17], ['#ffdd42', 8]]) {
      line(g, c, w, 256 + s * 99, 176, 256 + s * 45, 176, 256 + s * 45, 195);
    }
  }
  arc(g, 256, 176, 8, '#ffdb4e', 5);
  for (const side of [-1, 1]) {
    const left = side === -1, x = left ? 0 : 418;
    g.fillStyle = '#132537e8';
    g.fillRect(x, 0, 94, 320);
    const step = left ? 10 : 100, value = left ? knots(i) : altitude(i);
    for (let j = -4; j <= 4; j++) {
      const mark = (Math.round(value / step) + j) * step, y = 176 + (value - mark) * 44 / step;
      if (y < 35 || y > 307 || (left && mark < 0)) continue;
      line(g, white, 3, x + 47 - side * 46, y, x + 47 - side * 33, y);
      text(g, mark, x + 47 + side * 7, y, 22, white, 'center', 70);
    }
    g.fillStyle = black;
    g.fillRect(x, 147, 94, 58);
    g.strokeStyle = white;
    g.lineWidth = 3;
    g.strokeRect(x, 147, 94, 58);
    text(g, value, x + 47, 178, 36, green, 'center', 90);
    text(g, left ? 'KIAS' : 'FT', x + 47, 18, 23, cyan);
  }
  g.fillStyle = black;
  g.fillRect(0, 320, 512, 64);
  text(g, 'M ' + i.mach.toFixed(2), 12, 351, 29, green, 'left');
  text(g, heading(i.heading) + '°', 256, 351, 39, white);
  text(g, 'VS ' + Math.round(i.vs * 196.85), 500, 351, 25, cyan, 'right', 180);
}

function compass(g, i, accent) {
  text(g, 'NAV', 16, 22, 27, accent, 'left');
  text(g, 'TAS ' + Math.round(i.tas * 1.94384), 496, 22, 25, white, 'right');
  g.save();
  g.translate(256, 189);
  arc(g, 0, 0, 148, '#9fb5bf', 2);
  arc(g, 0, 0, 79, '#436570', 2);
  for (let d = 0; d < 360; d += 5) {
    g.save();
    g.rotate((d - i.heading) * rad);
    line(g, white, d % 10 ? 2 : 3, 0, -148, 0, d % 10 ? -139 : -132);
    if (!(d % 30)) text(g, ['N', 'E', 'S', 'W'][d / 90] || d / 10, 0, -114, 24);
    g.restore();
  }
  g.save();
  g.rotate(((i.track ?? i.heading) - i.heading) * rad);
  line(g, '#fd7bf5', 4, 0, 132, 0, -134);
  line(g, '#fd7bf5', 5, -13, -80, 0, -105, 13, -80);
  g.restore();
  line(g, white, 7, 0, -32, 0, 30);
  line(g, white, 7, -35, 4, 0, -7, 35, 4);
  line(g, white, 6, -13, 29, 13, 29);
  g.restore();
  g.fillStyle = black;
  g.fillRect(209, 1, 94, 43);
  text(g, heading(i.heading) + '°', 256, 24, 33, accent);
  for (const [n, pos, neg, x] of [[i.lat, 'N', 'S', 18], [i.lon, 'E', 'W', 494]]) {
    text(g, (n < 0 ? neg : pos) + ' ' + Math.abs(n).toFixed(4), x, 360, 25, cyan, x === 18 ? 'left' : 'right');
  }
}

function systems(g, p, profile) {
  const { engines, accent } = profile, i = p.info, power = p.controls.throttle;
  text(g, p.id === 'x57' ? 'ELECTRIC' : 'POWER', 20, 24, 27, accent, 'left');
  text(g, p.spec.name.toUpperCase(), 496, 24, 25, white, 'right', 266);
  line(g, '#455669', 2, 18, 48, 494, 48);
  const radius = engines < 3 ? 75 : 48;
  for (let j = 0; j < engines; j++) {
    const x = 256 + (j - (engines - 1) / 2) * Math.min(217, 504 / engines);
    const start = 0.78 * PI, end = PI * 1.44, angle = start + power * end;
    arc(g, x, 146, radius, '#394e5a', 14, start, start + end);
    arc(g, x, 146, radius, accent, 12, start, angle);
    arc(g, x, 146, radius + 12, amber, 5, PI * 2, start + end);
    line(g, white, 5, x, 146, x + Math.cos(angle) * radius, 146 + Math.sin(angle) * radius);
    text(g, Math.round(power * 100) + '%', x, 176, 30);
    text(g, 'ENG ' + (j + 1), x, 221, 23, accent);
  }
  for (const [x, label, value] of [[85, 'LOAD', i.g.toFixed(1) + ' G'], [256, 'AGL FT', Math.round(Math.max(0, i.agl) * 3.28084)], [427, 'AOA', i.alpha.toFixed(1) + '°']]) {
    text(g, label, x, 262, 22, cyan);
    text(g, value, x, 296, 30, white, 'center', 148);
  }
  for (const [x, label, on] of [[85, 'GEAR', p.gearDown], [256, 'BRAKE', p.controls.brakes], [427, p.spec.flaps ? 'FLAPS' : 'GROUND', p.spec.flaps ? p.flaps : p.onGround]]) {
    g.fillStyle = on ? green : '#253139';
    g.fillRect(x - 73, 328, 146, 44);
    text(g, label, x, 351, 24, on ? black : '#95adbd');
  }
}

function dial(g, label, value, max, accent) {
  g.save();
  g.translate(256, 192);
  arc(g, 0, 0, 210, '#0e1616', 12);
  arc(g, 0, 0, 177, accent, 7, PI * 0.73, PI * 2.14);
  arc(g, 0, 0, 177, amber, 7, PI * 2.14, PI * 2.27);
  for (let j = 0; j <= 50; j++) {
    g.save();
    let a = (j / 50 - 0.5) * 1.54 * PI;
    g.rotate(a);
    line(g, white, j % 5 ? 2 : 5, 0, -167, 0, j % 5 ? -157 : -143);
    if (!(j % 5)) {
      g.translate(0, -119);
      g.rotate(-a);
      text(g, Math.round(max * j / (max > 1000 ? 50000 : 50)), 0, 0, 24);
    }
    g.restore();
  }
  text(g, label, 0, -58, 27, white);
  if (max > 1000) text(g, '× 1000', 0, -30, 21, white);
  text(g, value, 0, 107, 44, accent);
  g.rotate((T.MathUtils.clamp(value / max, 0, 1) - 0.5) * 1.54 * PI);
  line(g, white, 9, 0, 30, 0, -149);
  arc(g, 0, 0, 11, '#56616a', 15);
  g.restore();
}

// Atlas of three active instruments. One texture upload per refresh.
function paint(display, p, profile) {
  const g = display.map.image.getContext('2d');
  for (let panel = 0; panel < 3; panel++) {
    g.save();
    g.translate(512 * panel, 0);
    g.beginPath();
    g.rect(0, 0, 512, 384);
    g.clip();
    g.fillStyle = black;
    g.fillRect(0, 0, 512, 384);
    if (panel === 1) attitude(g, p.info);
    else if (profile.dials) {
      if (!panel) dial(g, 'KIAS', knots(p.info), p.id === 'x57' ? 200 : 1000, profile.accent);
      else dial(g, 'ALT FT', altitude(p.info), p.id === 'x57' ? 20000 : 100000, profile.accent);
    } else if (!panel) compass(g, p.info, profile.accent);
    else systems(g, p, profile);
    const sheen = g.createLinearGradient(0, 0, 160, 384);
    sheen.addColorStop(0, '#8fcfff32');
    sheen.addColorStop(0.56, '#c7e6ff08');
    sheen.addColorStop(0.57, '#65788600');
    sheen.addColorStop(1, '#00081735');
    g.fillStyle = sheen;
    g.fillRect(0, 0, 512, 384);
    g.restore();
  }
  display.map.needsUpdate = true;
}

function surface(geo, u, y, w, h) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u + w * uv.getX(i), 1 - y - h * (1 - uv.getY(i)));
  return geo;
}

// Bake stationary details into one draw call per material. All geometry here
// lives in deck space, with a second local frame for the tilted console.
function build(deck, p, profile) {
  const batches = new Map();
  function bake(parent, name) {
    for (const [material, parts] of batches) {
      const mesh = new T.Mesh(mergeAll(parts), material);
      mesh.name = material === display ? 'Flight instruments' : name;
      parent.add(mesh);
      for (const part of parts) part.dispose();
    }
    batches.clear();
  }
  const metal = (color, metalness = 0.2, roughness = 0.66) =>
    new T.MeshStandardMaterial({ color, metalness, roughness, emissive: color, emissiveIntensity: 0.2 });
  const rubber = metal(0x11171b, 0, 0.91), blackMetal = metal(0x20262b);
  const frame = metal(profile.trim), bezel = metal(0x373e43);
  const satin = metal(0x828d94, 0.54, 0.42), steel = metal(0xb7babe, 0.66, 0.32);
  const amberPaint = metal(0xff9b25, 0.1), red = metal(0xbb331c);
  const lamp = (color) => new T.MeshBasicMaterial({ color, toneMapped: false });
  const lit = lamp(profile.accent), warm = lamp('#ffb54d');
  const glass = new T.MeshBasicMaterial({ color: 0x46c0d8, transparent: true, opacity: 0.095, depthWrite: false, side: T.DoubleSide });
  const legends = canvasMaterial(1024, 1024);
  legends.transparent = true;
  legends.depthWrite = false;
  const display = canvasMaterial(1536, 384);
  const labelMap = new Map();
  const consoleFrame = new T.Matrix4().makeRotationX(-0.265).setPosition(0, -318, -722);
  let basis = null;
  const put = (mat, geo, x = 0, y = 0, z = 0) => {
    geo.translate(x, y, z);
    if (basis) geo.applyMatrix4(basis);
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push(geo);
  };
  const box = (mat, x, y, z, w, h, d) => put(mat, new T.BoxGeometry(w, h, d), x, y, z);
  const pipe = (mat, points, r, steps = 12, edges = 10) =>
    put(mat, new T.TubeGeometry(new T.CatmullRomCurve3(points.map(c => v(...c))), steps, r, edges));
  const cap = (mat, x, y, z, r, d, sides = 20, base = r) =>
    put(mat, new T.CylinderGeometry(r, base, d, sides).rotateX(PI / 2), x, y, z);
  const chamfer = (mat, x, y, z, width, height, depth, r, bevel = 1.3) => {
    const w = width / 2 - bevel, h = height / 2 - bevel;
    const outline = [[r-w,h],[w-r,h],[w,h-r],[w,r-h],[w-r,-h],[r-w,-h],[-w,r-h],[-w,h-r]];
    const shape = new T.Shape(outline.map(a => new T.Vector2(...a)));
    put(mat, new T.ExtrudeGeometry(shape, { depth, bevelSegments: 1, bevelSize: bevel, bevelThickness: bevel }), x, y, z - depth / 2);
  };
  const label = (str, x, y, z, w, h = 9, color = '#d3d8d4') => {
    const key = str + color;
    if (!labelMap.has(key)) {
      const j = labelMap.size;
      labelMap.set(key, j);
      const g = legends.map.image.getContext('2d');
      text(g, str, (j % 4) * 256 + 128, Math.floor(j / 4) * 64 + 35, 53, color, 'center', 248);
    }
    const j = labelMap.get(key);
    put(legends, surface(new T.PlaneGeometry(w, h), j % 4 / 4, Math.floor(j / 4) / 16, 1/4, 1/16), x, y, z);
  };
  function screw(x, y, z, r = 3.15) {
    cap(rubber, x, y, z - 1.4, r + 1.2, 5, 12);
    cap(satin, x, y, z + 0.9, r, 1.5, 10, r + 0.45);
    const turn = Math.sin(x * y) * 2;
    for (const a of [turn, turn + PI/2])
      put(blackMetal, new T.BoxGeometry(r * 1.65, 1.1, 0.5).rotateZ(a), x, y, z + 1.7);
  }
  function knob(x, y, z, r = 10) {
    cap(rubber, x, y, z, r + 3, 4, 20);
    cap(satin, x, y, z + 3, r, 3, 24, r + 2);
    cap(blackMetal, x, y, z + 10, r, 14, 20);
    for (let i = 0; i < 14; i++) {
      const a = i * PI / 7;
      cap(bezel, x + r * Math.cos(a), y + r * Math.sin(a), z + 10, 1.5, 12, 5);
    }
    box(steel, x, y + r * 0.55, z + 17.3, 2, r * 0.65, 1);
  }

  // A continuous upper coaming shades the display faces.
  const { arch } = profile;
  const wide = ['wide', 'orbital', 'low'].includes(arch);
  const width = wide ? 680 : 508;
  const consoleWidth = width * 2;
  box(rubber, 0, -565, -844, consoleWidth, 705, 100);
  box(rubber, 0, -888, 0, consoleWidth, 104, 1770);
  box(blackMetal, 0, -197, -744, consoleWidth, 14, 154);
  box(frame, 0, -194, -741, consoleWidth, 13, 156);
  box(rubber, 0, -186, -778, consoleWidth, 6, 96);
  for (const s of [-1,1]) {
    box(blackMetal, s * (width - 10), -538, 0, 55, 688, 1880);
    box(frame, s * (width - 48), -508, 70, 148, 334, 1210);
    box(blackMetal, s * (width - 48), -351, 70, 136, 17, 1196);
    for (let j = 0; j < 9; j++) {
      const x = s * (width - 75), z = j * 85 - 432;
      if (s < 0 && j > 0 && j < 6) {
        if (j === 3) {
          box(blackMetal, x, -337, -194, 98, 14, 362);
          for (const q of [-1,1]) {
            box(rubber, x + q*23, -329, -194, 24, 6, 318);
            for (let n = -5; n <= 5; n++) box(n === 5 ? amberPaint : satin, x + q*41, -329, -194 + n*28, 8, 5, 2);
          }
        }
        continue;
      }
      box(rubber, x, -338, z, 95, 11, 77);
      for (let k = -1; k <= 1; k++) {
        box(bezel, x + k * 25, -328, z, 20, 10, 43);
        box(k === 0 && j % 3 === 0 ? lit : satin, x + k * 25, -322, z + 10, 12, 2, 4);
      }
    }
    pipe(rubber, [[s * width, -192, -788],[s * width,-185,-450],[s * width,-168,100],[s * width,-117,790]], 36, 12);
    pipe(frame, [[s * width, -177, -788],[s * width,-170,-450],[s * width,-153,100],[s * width,-102,790]], 29, 12);
    for (let j = 0; j < 6; j++) {
      box(bezel, s * (width - 29), -188, -559 + j * 180, 14, 40, 70);
      box(satin, s * (width - 37), -186, -559 + j * 180, 4, 12, 40);
    }
  }

  // Windshield profiles. The larger cabins have a roof and separate side panes.
  const arches = {
    bubble: [[480,-180,-655],[442,-22,-579],[360,156,-480],[210,292,-413],[0,343,-395]],
    narrow: [[458,-165,-704],[408,20,-638],[309,228,-556],[232,305,-493],[0,337,-477]],
    swept: [[461,-170,-691],[424,-60,-651],[356,179,-514],[206,306,-457],[0,334,-439]],
    cabin: [[482,-181,-692],[450,-37,-592],[404,172,-467],[370,309,-412],[0,354,-421]],
    wide: [[633,-185,-918],[595,-74,-829],[528,178,-686],[491,352,-608],[0,382,-603]],
    orbital: [[632,-167,-915],[593,-43,-855],[519,191,-717],[421,325,-605],[0,360,-615]],
    low: [[637,-165,-909],[597,-55,-840],[477,179,-740],[411,316,-644],[0,326,-633]]
  };
  const curve = arches[arch], postR = wide ? 37 : arch === 'cabin' ? 31 : 22;
  const post = (s, dx = 0, dy = 0, dz = 0) => curve.map(([x,y,z]) => [s * (x + dx), y + dy, z + dz]);
  const bow = (offset) => {
    const pts = [...post(-1), ...post(1).reverse().slice(1)];
    return pts.map(([x,y,z]) => {
      const k = 1 + offset / Math.hypot(x, y);
      return [x * k, y * k, z];
    });
  };
  pipe(rubber, bow(0), postR + 5, 56, 16);
  pipe(frame, bow(0).map(([x,y,z]) => [x,y,z + postR * 0.6]), postR, 56, 16);
  for (const side of [-1, 1]) {
    pipe(blackMetal, bow(side * postR * 0.74).map(([x,y,z]) => [x,y,z + postR * 1.49]), 4.2, 56);
    pipe(satin, bow(side * postR * 0.73).map(([x,y,z]) => [x,y,z + postR * 1.59]), 2.05, 56);
  }
  if (wide) {
    for (const s of [-1, 1]) {
      const [x, y, z] = curve[0];
      box(frame, s * x, y - 50, z, 95, 95, 90);
    }
  }
  const arcPath = new T.CatmullRomCurve3(bow(0).map(pt => v(...pt)));
  for (let j = 0; j < 33; j++) {
    const a = arcPath.getPointAt(j / 32);
    screw(a.x, a.y, a.z + postR * 1.77, 4.3);
  }
  if (wide || arch === 'cabin') {
    box(frame, 0, 415, 97, consoleWidth, 110, 1380);
    box(blackMetal, 0, 364, 60, consoleWidth * 0.87, 40, 1120);
    for (const s of [-1, 1]) {
      pipe(frame, [[s * width, -153, 280],[s * (width - 24), 182, 285],[s * (width - 133), 366, 290]], 50);
      pipe(frame, [[s * curve[3][0], curve[3][1], curve[3][2]], [s * (width - 110), 329, -140], [s * (width - 122), 328, 636]], 44);
    }
  } else {
    // Slim glass combiner, supported by two cast brackets above the hood.
    const verts = [[-140,-192],[-140,69],[-110,97],[110,97],[140,69],[140,-192]];
    const shield = new T.ShapeGeometry(new T.Shape(verts.map(a => new T.Vector2(...a))));
    put(glass, shield.rotateX(-0.20), 0, 0, -676);
    const edge = new T.MeshBasicMaterial({color: 0xbef6ff, transparent: true, opacity: 0.36, depthWrite: false});
    for (let j = 1; j < verts.length; j++) {
      const [x,y] = verts[j-1], [x2,y2] = verts[j];
      pipe(edge, [[x,y*0.98,-676-y*0.199],[x2,y2*0.98,-676-y2*0.199]], 1.35, 1, 6);
    }
    for (const s of [-1,1]) {
      const x = s * 140;
      pipe(blackMetal, [[x,-193,-635],[x,-146,-647],[x,-117,-653]], 9, 4);
      screw(x, -140, -636);
    }
  }

  box(rubber, 0, -188, -666, consoleWidth, 22, 32);
  pipe(blackMetal, [[-width,-186,-654],[0,-184,-654],[width,-186,-654]], 12, 12);
  box(bezel, 0, -199, -649, consoleWidth, 4, 5);
  // Recessed demister slots and glare baffles above the centre display
  for (const s of [-1,1]) {
    const x = s * 298;
    box(blackMetal, x, -182, -757, 212, 7, 113);
    for (let j = 0; j < 7; j++) box(rubber, x, -178, -790 + j * 13, 198, 2, 8);
    box(frame, s * 238, -185, -642, 137, 16, 6);
    box(rubber, s * 238, -185, -638, 128, 14, 5);
    label(s < 0 ? p.spec.name.toUpperCase() : 'FLIGHT DECK', s * 238, -185, -634, 96, 12);
    for (let k = 0; k < 2; k++) screw(x - s * k * 120, -185, -634, 2.5);
    for (let j = 0; j < 4; j++) screw(s * (332 + j * 41), -185, -641, 2.5);
    if (!wide) {
      // Curved grab handles follow the lower windshield uprights.
      const a = post(s)[0], b = post(s)[1];
      const top = [b[0], b[1] - 34, b[2] - 12];
      const path = [a, [a[0] + s * 24, a[1] + 20, a[2] + 40],
        [top[0] + s * 25, top[1] - 20, top[2] + 42], top];
      pipe(blackMetal, path.slice(0,2), 10, 2);
      pipe(blackMetal, path.slice(2), 10, 2);
      pipe(amberPaint, path.slice(1,3), 10.6, 2);
      for (const i of [1, 2]) put(blackMetal, new T.SphereGeometry(11.3, 12, 8), ...path[i]);
      for (const j of [0.17, 0.41, 0.65]) {
        const grip = t => path[1].map((a,k) => a + (path[2][k] - a) * t);
        pipe(rubber, [grip(j), grip(j + 0.12)], 11.1, 1);
      }
    }
  }
  box(blackMetal, 0, -179, -745, 227, 21, 127);
  box(rubber, 0, -169, -745, 210, 4, 110);
  box(frame, 0, -179, -686, 217, 15, 14);
  for (let j = -8; j <= 8; j++) box(rubber, j * 11, -179, -678, 7, 9, 2);

  // Centre stack and the two side instruments
  basis = consoleFrame;
  chamfer(frame, 0, -177, -45, consoleWidth, 540, 85, 18);
  for (let panel = 0; panel < 3; panel++) {
    const x = (panel - 1) * 234, analog = profile.dials && panel !== 1;
    chamfer(rubber, x, 0, 1, 233, 190, 6, 11);
    chamfer(analog ? frame : bezel, x, 0, 6, 228, 185, 8, 9);
    if (analog) {
      cap(blackMetal, x, 0, 13, 89, 6, 64, 91);
      cap(satin, x, 0, 17, 84, 4, 64, 87);
      cap(rubber, x, 0, 20, 79, 5, 64, 84);
      const geo = surface(new T.CircleGeometry(76, 64), (512 * panel + 64) / 1536, 0, 384/1536, 1);
      put(display, geo, x, 0, 22.7);
      for (const s of [-1, 1]) knob(x + s*91, -55, 12, 12);
    } else {
      chamfer(blackMetal, x, 0, 12, 198, 154, 4, 5);
      chamfer(rubber, x, 0, 15, 192, 148, 3, 4);
      const geo = surface(new T.PlaneGeometry(186, 139.5), (512 * panel + 1) / 1536, 0, 510/1536, 1);
      put(display, geo, x, 0, 18.2);
      for (const s of [-1, 1]) {
        for (let j = -2; j <= 2; j++) {
          box(rubber, x + s * 105, j * 24, 12, 13, 19, 4);
          box(frame, x + s * 105, j * 24, 15, 10, 15, 4);
          box(j === 1 ? lit : steel, x + s * 105, j * 24, 17.4, 5, 1.8, 1);
          const dx = x + j * 27;
          if (s === 1 && j === 0) continue;
          box(rubber, dx, s * 84, 11, 20, 13, 4);
          box(bezel, dx, s * 84, 14, 17, 10, 4);
          box(steel, dx, s * 84, 16.3, 8, 1.8, 1);
        }
        knob(x + s * 83, -81, 11, 8.8);
        cap(s === 1 ? lit : blackMetal, x + s * 79, 84, 12, 2.7, 1.5);
      }
      label(['NAV','PFD','SYS'][panel], x, 84, 13, 21, 9);
    }
    for (const s of [-1, 1]) for (const t of [-1, 1]) screw(x + s * 102, t * 79, 12);
  }

  function toggle(x, y, z, on) {
    cap(rubber, x, y, z, 11, 4, 12);
    cap(steel, x, y, z + 4, 8.7, 6, 6, 10);
    cap(blackMetal, x, y, z + 8, 6.7, 3, 16);
    const tip = on ? 12 : -12;
    pipe(satin, [[x,y,z + 8],[x,y + tip,z + 25]], 3.5, 2);
    put(steel, new T.SphereGeometry(5.1, 10, 8), x, y + tip, z + 25);
  }
  function annunciator(x, y, state, msg) {
    chamfer(rubber, x, y, 13, 44, 22, 4, 2);
    box(state || bezel, x, y, 16, 39, 16, 2);
    label(msg, x, y, 18, 34, 10, state ? '#1a1c20' : '#b4b9ba');
  }
  const gearLight = lamp('#5afd8d'), brakeLight = lamp('#ffae35');
  for (const s of [-1,1]) {
    const x = s * 417;
    chamfer(blackMetal, x, 0, 2, 124, 185, 8, 10);
    chamfer(frame, x, 0, 7, 118, 180, 5, 9);
    label(s < 0 ? 'ELECTRIC' : 'FLIGHT', x, 78, 12, 68, 12);
    for (const j of [-1,1]) {
      for (const k of [-1,1]) screw(x + j * 47, k * 77, 12);
      const xx = x + j * 24;
      const mode = s < 0 ? (j < 0 ? 'BATT' : 'BUS') : (j < 0 ? 'GEAR' : 'BRAKE');
      annunciator(xx, 55, s < 0 ? lit : j < 0 ? gearLight : brakeLight, mode);
      annunciator(xx, 31, null, s < 0 ? j < 0 ? 'GEN' : 'EXT' : j < 0 ? 'HYD' : 'TEMP');
      toggle(xx, 0, 12, j === s);
      label(s < 0 ? j < 0 ? 'NAV' : 'STROBE' : j < 0 ? 'AUX' : 'PUMP', xx, -25, 12, 38, 9);
      knob(xx, -54, 12, 14);
      label(s < 0 ? j < 0 ? 'DIM' : 'FLOOD' : j < 0 ? 'RADIO' : 'CABIN', xx, -78, 12, 35, 9);
    }
    if (wide) {
      for (let j = 0; j < 2; j++) {
        const xx = s * (532 + 94 * j);
        chamfer(bezel, xx, 0, 3, 90, 181, 10, 6);
        label(j ? 'VENT' : 'CABIN', xx, 65, 12, 54, 12);
        for (let k = -1; k <= 1; k++) {
          const yy = k * 32;
          box(blackMetal, xx, yy, 11, 77, 26, 4);
          box(j === 1 ? rubber : satin, xx, yy, 15, 68, 8, 5);
        }
        knob(xx, -62, 12, 15);
      }
    }
    // Lower switch row, visible when looking down.
    for (let j = 0; j < 3; j++) {
      const xx = s * (126 + j * 136);
      chamfer(bezel, xx, -160, 0, 134, 115, 8, 7);
      label((s < 0 ? ['RADIO', 'LIGHTS', 'AUDIO'] : ['CLIMATE', 'NAV', 'DISPLAY'])[j], xx, -118, 8, 68, 14);
      for (const k of [-1,0,1]) {
        toggle(xx + k * 39, -153, 8, k !== 0);
        box(rubber, xx + k * 39, -190, 8, 28, 14, 6);
        box(k ? satin : warm, xx + k * 39, -190, 12, 16, 4, 2);
      }
    }
  }
  chamfer(blackMetal, 0, -232, 4, 108, 255, 8, 8);
  label(profile.code, 0, -128, 10, 64, 20);
  for (let j = 0; j < 5; j++) box(rubber, 0, -160 - 10 * j, 11, 76, 6, 4);
  box(rubber, 0, -258, 22, 42, 78, 34);
  cap(red, 0, -249, 49, 21, 24, 24);
  label('AIR', 0, -249, 63, 29, 13);
  basis = null;

  // Foot well, rudder pedals, rails and lower air vents.
  for (const s of [-1, 1]) {
    const x = s * 131;
    box(blackMetal, x, -687, -582, 214, 243, 110);
    for (let j = -2; j <= 2; j++) box(rubber, x, -601 + j * 13, -525, 174, 7, 9);
    box(satin, x, -774, -464, 43, 97, 36);
    chamfer(bezel, x, -697, -447, 134, 122, 35, 16);
    for (let j = -3; j <= 3; j++) box(rubber, x, -697 + 15 * j, -428, 104, 9, 7);
    box(rubber, x, -833, -276, 185, 9, 421);
    for (let j = -3; j <= 3; j++) box(blackMetal, x + j * 22, -826, -276, 11, 4, 403);
    const sideX = s * (width - 140);
    box(blackMetal, sideX, -540, 0, 21, 420, 1130);
    for (let j = 0; j < 6; j++) {
      box(bezel, sideX - s * 10, -539, j * 161 - 460, 18, 383, 20);
      for (const k of [-1, 1]) {
        box(rubber, sideX - s * 20, -539 + k*168, j*161 - 460, 4, 19, 17);
      }
    }
  }

  // Seat surround and aft bulkhead
  box(blackMetal, 0, -298, 863, consoleWidth, 1158, 164);
  chamfer(rubber, 0, -259, 349, 547, 771, 118, 64, 18);
  chamfer(bezel, 0, 24, 270, 332, 298, 132, 43, 24);
  for (const s of [-1, 1]) {
    pipe(frame, [[s*width,-134,618],[s*400,187,635],[s*199,340,640],[0,361,640]], 38, 16);
    pipe(blackMetal, [[s*225,-403,214],[s*196,-89,244],[s*123,93,230]], 22, 12);
  }

  // Dim spill from backlit instruments keeps the console readable after sunset.
  const spill = canvasMaterial(256, 256);
  const glow = spill.map.image.getContext('2d');
  const gradient = glow.createRadialGradient(128,128,24,128,128,128);
  gradient.addColorStop(0, '#ffffff74');
  gradient.addColorStop(1, '#ffffff00');
  glow.fillStyle = gradient;
  glow.fillRect(0, 0, 256, 256);
  spill.transparent = true;
  spill.blending = T.AdditiveBlending;
  spill.depthWrite = false;
  basis = consoleFrame;
  for (const s of [-1, 1]) put(spill, new T.PlaneGeometry(234, 180), s * 420, 56, 47);
  bake(deck, 'Cockpit fittings');
  basis = null;
  // Flight controls share a pivot per moving assembly. Keep them low enough
  // that a full pitch or roll command cannot mask the primary instrument.
  const column = new T.Group(), throttle = new T.Group();
  const yoke = arch === 'cabin' || arch === 'wide';
  if (yoke) {
    column.position.set(0, -465, -384);
    cap(blackMetal, 0, 0, -105, 24, 244);
    cap(satin, 0, 0, -37, 28, 35, 32);
    for (const s of [-1,1]) {
      pipe(blackMetal, [[0,0,0],[s*51,-19,0],[s*118,-27,0],[s*153,6,2],[s*157,68,7]], 19, 18, 14);
      pipe(rubber, [[s*156,13,4],[s*157,70,7]], 23, 2, 12);
      put(rubber, new T.SphereGeometry(23.5, 16, 10), s * 157, 70, 7);
      cap(satin, s * 151, 73, 25, 9, 10);
      cap(blackMetal, s * 151, 73, 32, 7, 6);
    }
    chamfer(bezel, 0, 0, 12, 132, 73, 28, 16, 5);
    chamfer(rubber, 0, 0, 30, 98, 49, 8, 9);
    label(profile.code, 0, 0, 37, 60, 24);
  } else {
    column.position.set(0, -818, -311);
    pipe(blackMetal, [[0,0,0],[0,127,0],[0,204,-15],[0,316,-51]], 19, 12);
    for (let j = 0; j < 6; j++) {
      put(rubber, new T.CylinderGeometry(64 - 7*j, 74 - 7*j, 18, 20), 0, j*18, 0);
    }
    pipe(rubber, [[0,191,-14],[0,244,-27],[0,280,-37]], 24, 9, 16);
    chamfer(blackMetal, 0, 319, -44, 75, 70, 44, 16, 7);
    cap(satin, -13, 325, -17, 12, 7, 16);
    cap(red, -13, 325, -12, 9, 8, 16);
    cap(bezel, 14, 338, -15, 10, 14, 10);
    cap(rubber, 14, 338, -5, 12, 7, 10);
    for (const s of [-1, 1]) box(satin, s * 9, 301, -15, 13, 5, 7);
  }
  bake(column, yoke ? 'Yoke' : 'Control column');
  throttle.position.set(-width + 72, -389, -194);
  for (const s of [-1, 1]) {
    box(blackMetal, s * 23, 67, 0, 18, 130, 30);
    put(rubber, new T.CylinderGeometry(23, 23, 42, 16).rotateZ(PI/2), s*23, 141, 0);
    box(satin, s * 23, 164, 0, 31, 1.5, 6);
  }
  bake(throttle, 'Power lever');
  deck.add(throttle, column);
  return { display, legends, gearLight, brakeLight, lit, warm, spill, profile, column, throttle, yoke };
}

export class Cockpit {
  constructor(scene) {
    this.deck = new T.Group();
    this.deck.name = 'Flight deck';
    this.deck.scale.setScalar(0.001);
    this.deck.visible = false;
    scene.add(this.deck);
    this.eye = v(0,0,0);
    this.look = v(0,0,0);
    this.inv = new T.Quaternion();
  }

  update(player, camera, visible, dt, daylight = 1) {
    const deck = this.deck;
    const entering = !deck.visible;
    deck.visible = !!(visible && player);
    if (!deck.visible) return;
    if (this.id !== player.id) {
      const materials = new Set();
      deck.traverse(child => {
        if (!child.isMesh) return;
        child.geometry.dispose();
        materials.add(child.material);
      });
      for (const material of materials) {
        material.map?.dispose();
        material.dispose();
      }
      deck.clear();
      this.id = player.id;
      this.panel = build(deck, player, profiles[this.id] || profiles.kestrel);
      this.refresh = 0;
      this.eye.setScalar(0);
    }
    const { display, legends, gearLight, brakeLight, lit, warm, spill, profile } = this.panel;
    this.refresh -= dt;
    if (entering || this.refresh <= 0) {
      paint(display, player, profile);
      this.refresh = Math.max(0, this.refresh + 1/24);
    }
    gearLight.color.set(player.gearDown ? green : '#48565c');
    brakeLight.color.set(player.controls.brakes ? amber : '#48565c');
    const exposure = 0.46 + 0.54 * daylight;
    spill.color.set(profile.accent);
    spill.opacity = 0.28 - 0.19 * daylight;
    display.color.setScalar(exposure);
    legends.color.setScalar(exposure);
    lit.color.set(profile.accent).multiplyScalar(exposure);
    warm.color.set(amber).multiplyScalar(exposure);
    // Lean toward the window while looking sideways. Smooth inertial lag from
    // manoeuvres stays local to the eye, independent of the ECEF position.
    deck.quaternion.copy(player.quat);
    const look = this.look.set(0, 0, -1).applyQuaternion(camera.quaternion)
      .applyQuaternion(this.inv.copy(player.quat).invert());
    const { roll, yaw, pitch, throttle } = player.controls;
    const { column, yoke } = this.panel;
    const damping = entering ? 1 : 1 - Math.exp(-dt * 11);
    column.rotation.z += (-roll * (yoke ? 1.03 : 0.26) - column.rotation.z) * damping;
    if (yoke) column.position.z += (-384 + pitch * 56 - column.position.z) * damping;
    else column.rotation.x += (pitch * 0.22 - column.rotation.x) * damping;
    this.panel.throttle.rotation.x += ((0.5 - throttle) * 1.24 - this.panel.throttle.rotation.x) * damping;
    look.set(-look.x * 0.058 + roll * 0.012 + yaw * 0.006,
      -look.y * 0.036 + T.MathUtils.clamp((player.info.g - 1) * 0.005, -0.013, 0.03),
      -(1 + look.z) * 0.023);
    this.eye.lerp(look, entering ? 1 : 1 - Math.exp(-dt * 6));
    deck.position.copy(this.eye).applyQuaternion(player.quat).add(camera.position);
  }
}
