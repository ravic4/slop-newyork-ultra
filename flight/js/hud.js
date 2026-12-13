// Head-up display on a 2D canvas: pitch ladder and flight-path marker projected from the real horizon, heading,
// airspeed and altitude tapes, G, Mach, angle of attack, throttle, weapons, target boxes with lock, radar, warnings.

import * as THREE from 'three';
import { enuFrame, fromECEF } from './geo.js';

const GREEN = '#58ff8c';
const RED = '#ff5040';
const AMBER = '#ffc040';
const _p = new THREE.Vector3();

export class HUD {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.messages = [];
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.c.width = innerWidth * dpr;
    this.c.height = innerHeight * dpr;
    this.c.style.width = innerWidth + 'px';
    this.c.style.height = innerHeight + 'px';
    this.dpr = dpr;
  }

  say(text, seconds = 4, color = GREEN) {
    this.messages.push({ text, t: seconds, color });
    if (this.messages.length > 5) this.messages.shift();
  }

  // ECEF point to screen pixels, or null when behind the camera
  project(ecef, origin, camera) {
    _p.copy(ecef).sub(origin).project(camera);
    if (_p.z > 1 || _p.z < -1) return null;
    return { x: (_p.x * 0.5 + 0.5) * innerWidth, y: (-_p.y * 0.5 + 0.5) * innerHeight };
  }

  draw(dt, s) {
    const { g } = this;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    const W = innerWidth, H = innerHeight, cx = W / 2, cy = H / 2;
    const a = s.aircraft, i = a.info, cam = s.camera, origin = s.origin;
    g.font = '600 14px ui-monospace, Menlo, monospace';
    g.lineWidth = 1.6;
    g.strokeStyle = GREEN;
    g.fillStyle = GREEN;
    g.shadowColor = 'rgba(0,0,0,0.6)';
    g.shadowBlur = 3;

    if (!a.crashed) {
      // --- pitch ladder, from the true horizon around the aircraft
      const geo = fromECEF(a.pos);
      const { east, north, up } = enuFrame(geo.lat, geo.lon);
      const camPos = origin.clone().add(cam.position);
      const hdg = i.heading * Math.PI / 180;
      const hf = north.clone().multiplyScalar(Math.cos(hdg)).addScaledVector(east, Math.sin(hdg));
      const hr = hf.clone().cross(up).normalize();
      g.save();
      g.beginPath();
      g.rect(cx - 260, cy - 230, 520, 460);
      g.clip();
      for (let e = -90; e <= 90; e += 5) {
        const er = e * Math.PI / 180;
        const dir = hf.clone().multiplyScalar(Math.cos(er)).addScaledVector(up, Math.sin(er));
        const c0 = this.project(camPos.clone().addScaledVector(dir, 5000), origin, cam);
        if (!c0) continue;
        const w = e === 0 ? 900 : e % 10 === 0 ? 260 : 140;
        const L = this.project(camPos.clone().addScaledVector(dir, 5000).addScaledVector(hr, -w), origin, cam);
        const Rr = this.project(camPos.clone().addScaledVector(dir, 5000).addScaledVector(hr, w), origin, cam);
        if (!L || !Rr) continue;
        g.setLineDash(e < 0 ? [8, 6] : []);
        g.beginPath();
        if (e === 0) { g.moveTo(L.x, L.y); g.lineTo(Rr.x, Rr.y); }
        else {
          // a gap in the middle for the marker
          const mx = (L.x + Rr.x) / 2, my = (L.y + Rr.y) / 2;
          g.moveTo(L.x, L.y); g.lineTo(mx + (L.x - mx) * 0.35, my + (L.y - my) * 0.35);
          g.moveTo(Rr.x, Rr.y); g.lineTo(mx + (Rr.x - mx) * 0.35, my + (Rr.y - my) * 0.35);
          if (e % 10 === 0) { g.fillText(String(Math.abs(e)), Rr.x + 6, Rr.y + 5); }
        }
        g.stroke();
      }
      g.setLineDash([]);
      // flight-path marker: where the aircraft is actually going
      if (a.vel.lengthSq() > 4) {
        const fp = this.project(camPos.clone().addScaledVector(a.vel.clone().normalize(), 5000), origin, cam);
        if (fp) {
          g.beginPath();
          g.arc(fp.x, fp.y, 7, 0, Math.PI * 2);
          g.moveTo(fp.x - 18, fp.y); g.lineTo(fp.x - 7, fp.y);
          g.moveTo(fp.x + 7, fp.y); g.lineTo(fp.x + 18, fp.y);
          g.moveTo(fp.x, fp.y - 7); g.lineTo(fp.x, fp.y - 15);
          g.stroke();
        }
      }
      g.restore();
      // boresight (where the nose points)
      const nose = this.project(camPos.clone().addScaledVector(a.axes().fwd.clone(), 5000), origin, cam);
      if (nose) {
        g.beginPath();
        g.moveTo(nose.x - 12, nose.y); g.lineTo(nose.x - 4, nose.y + 6); g.lineTo(nose.x, nose.y); g.lineTo(nose.x + 4, nose.y + 6); g.lineTo(nose.x + 12, nose.y);
        g.stroke();
      }

      // --- heading tape
      g.textAlign = 'center';
      for (let d = -30; d <= 30; d += 5) {
        const h = (Math.round(i.heading / 5) * 5 + d + 360) % 360;
        const off = ((h - i.heading + 540) % 360) - 180;
        const x = cx + off * 8;
        if (Math.abs(off) > 32) continue;
        g.beginPath();
        g.moveTo(x, 40); g.lineTo(x, h % 10 === 0 ? 30 : 35);
        g.stroke();
        if (h % 10 === 0) g.fillText(h === 0 ? 'N' : h === 90 ? 'E' : h === 180 ? 'S' : h === 270 ? 'W' : String(h / 10).padStart(2, '0'), x, 24);
      }
      g.strokeRect(cx - 24, 44, 48, 20);
      g.fillText(String(Math.round(i.heading)).padStart(3, '0'), cx, 59);

      // --- speed (knots, indicated) and altitude (feet) boxes with tapes
      const kias = i.ias * 1.94384, ft = i.alt * 3.28084;
      this.tape(cx - 300, cy, kias, 10, 50, 'left');
      this.tape(cx + 300, cy, ft, 100, 500, 'right');
      g.textAlign = 'left';
      g.fillText(`M ${i.mach.toFixed(2)}`, cx - 340, cy + 150);
      g.fillText(`G ${i.g.toFixed(1)}`, cx - 340, cy + 170);
      g.fillText(`α ${i.alpha.toFixed(1)}°`, cx - 340, cy + 190);
      g.fillText(`GS ${Math.round(i.tas * 1.94384)}`, cx - 340, cy + 210);
      g.textAlign = 'right';
      g.fillText(`VS ${Math.round(i.vs * 196.85)}`, cx + 340, cy + 150);
      g.fillText(`R ${Math.round(Math.max(0, i.agl) * 3.28084)}`, cx + 340, cy + 170);
      const tp = a.controls.throttle;
      g.fillText(`THR ${Math.round(tp * 100)}%${a.afterburner ? ' AB' : ''}`, cx + 340, cy + 190);
      if (s.timeWarp > 1) { g.fillStyle = AMBER; g.fillText(`TIME x${s.timeWarp}`, cx + 340, cy + 210); g.fillStyle = GREEN; }

      // --- configuration and weapons
      g.textAlign = 'left';
      const cfg = [a.gearDown ? 'GEAR' : null, a.flaps ? 'FLAPS' : null, a.hook ? 'HOOK' : null, a.controls.brakes ? 'BRAKE' : null].filter(Boolean).join('  ');
      g.fillText(cfg, cx - 340, cy + 240);
      const w = s.weapon;
      const am = a.ammo;
      const wtxt = { gun: `GUN ${am.gun}`, missile: `MSL ${am.missiles}`, bomb: `BOMB ${am.bombs}` }[w] || '';
      g.fillText(`${wtxt}   FLR ${am.flares}`, cx - 340, cy + 260);
      // health
      g.fillStyle = a.health > 50 ? GREEN : a.health > 25 ? AMBER : RED;
      g.fillText(`HULL ${Math.max(0, Math.round(a.health))}%`, cx - 340, cy + 280);
      g.fillStyle = GREEN;

      // --- target box and lock
      if (s.target && s.target.alive) {
        const tp2 = this.project(s.target.pos, origin, cam);
        const dist = s.target.pos.distanceTo(a.pos);
        if (tp2) {
          g.strokeStyle = s.locked ? RED : GREEN;
          const r = 16;
          g.strokeRect(tp2.x - r, tp2.y - r, r * 2, r * 2);
          if (s.locked) {
            g.beginPath();
            g.moveTo(tp2.x, tp2.y - 26); g.lineTo(tp2.x + 26, tp2.y); g.lineTo(tp2.x, tp2.y + 26); g.lineTo(tp2.x - 26, tp2.y); g.closePath();
            g.stroke();
          }
          g.fillStyle = s.locked ? RED : GREEN;
          g.textAlign = 'center';
          g.fillText(`${(dist / 1852).toFixed(1)} nm`, tp2.x, tp2.y + 36);
          g.fillStyle = GREEN;
          g.strokeStyle = GREEN;
        } else if (nose) {
          // an arrow toward a target off screen
          const p = s.target.pos.clone().sub(origin).applyQuaternion(cam.quaternion.clone().invert());
          const ang = Math.atan2(-p.y, p.x);
          g.save();
          g.translate(cx + Math.cos(ang) * 200, cy + Math.sin(ang) * 200);
          g.rotate(ang);
          g.beginPath(); g.moveTo(14, 0); g.lineTo(-6, -8); g.lineTo(-6, 8); g.closePath(); g.fill();
          g.restore();
        }
      }
      // other contacts as small brackets
      for (const u of s.contacts) {
        if (u === s.target) continue;
        const p = this.project(u.pos, origin, cam);
        if (!p) continue;
        g.strokeStyle = u.side === 'red' ? 'rgba(255,90,70,0.8)' : 'rgba(120,180,255,0.8)';
        g.strokeRect(p.x - 6, p.y - 6, 12, 12);
      }
      g.strokeStyle = GREEN;
      // waypoint
      if (s.waypoint) {
        const p = this.project(s.waypoint.pos, origin, cam);
        if (p) {
          g.strokeStyle = AMBER; g.fillStyle = AMBER;
          g.beginPath(); g.moveTo(p.x, p.y - 12); g.lineTo(p.x + 10, p.y); g.lineTo(p.x, p.y + 12); g.lineTo(p.x - 10, p.y); g.closePath(); g.stroke();
          g.textAlign = 'center';
          g.fillText(`${s.waypoint.label} ${(s.waypoint.pos.distanceTo(a.pos) / 1852).toFixed(1)} nm`, p.x, p.y - 18);
          g.strokeStyle = GREEN; g.fillStyle = GREEN;
        }
      }

      // --- radar: 40 km, heading up
      this.radar(W - 120, H - 140, 90, s, i.heading);

      // --- warnings
      g.textAlign = 'center';
      if (s.missileWarning && (performance.now() % 500) < 300) {
        g.fillStyle = RED;
        g.font = '800 26px ui-monospace, Menlo, monospace';
        g.fillText('MISSILE', cx, cy - 150);
        g.font = '600 14px ui-monospace, Menlo, monospace';
      }
      if (i.alpha > a.spec.alphaStall * 57.3 * 0.92 && i.agl > 10) { g.fillStyle = RED; g.fillText('STALL', cx, cy + 130); }
      else if (i.agl < 150 && i.vs < -15 && !a.onGround) { g.fillStyle = RED; g.fillText('PULL UP', cx, cy + 130); }
      if (i.mach > a.spec.designMach * 1.02) { g.fillStyle = AMBER; g.fillText('OVERSPEED', cx, cy + 150); }
      g.fillStyle = GREEN;
    }

    // --- mission panel (top left) and messages
    g.textAlign = 'left';
    g.font = '600 14px system-ui, sans-serif';
    let y = 92;
    if (s.mission) {
      g.fillStyle = '#fff';
      g.fillText(s.mission.title, 20, y);
      y += 20;
      for (const o of s.objectives) {
        g.fillStyle = o.done ? '#7dff9e' : o.failed ? RED : o.current ? '#fff' : 'rgba(255,255,255,0.55)';
        g.fillText(`${o.done ? '✓' : o.failed ? '✗' : o.current ? '▸' : '·'} ${o.label}${o.progress ? `  ${o.progress}` : ''}`, 20, y);
        y += 18;
      }
      if (s.timeLeft !== null && s.timeLeft !== undefined) {
        g.fillStyle = s.timeLeft < 60 ? RED : '#fff';
        g.fillText(`Time ${Math.floor(s.timeLeft / 60)}:${String(Math.floor(s.timeLeft % 60)).padStart(2, '0')}`, 20, y + 4);
      }
    }
    g.textAlign = 'center';
    g.font = '700 18px system-ui, sans-serif';
    let my = H * 0.28;
    for (const m of this.messages) {
      m.t -= dt;
      g.globalAlpha = Math.min(1, m.t);
      g.fillStyle = m.color;
      g.fillText(m.text, cx, my);
      my += 26;
    }
    g.globalAlpha = 1;
    this.messages = this.messages.filter((m) => m.t > 0);

    if (a.crashed) {
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(0, cy - 60, W, 120);
      g.fillStyle = '#fff';
      g.font = '800 30px system-ui, sans-serif';
      g.fillText(a.crashReason || 'Destroyed', cx, cy - 8);
      g.font = '600 16px system-ui, sans-serif';
      g.fillText('Enter: try again     M: missions', cx, cy + 26);
    }
    if (s.result) {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(0, cy - 70, W, 140);
      g.fillStyle = s.result.win ? '#7dff9e' : RED;
      g.font = '800 34px system-ui, sans-serif';
      g.fillText(s.result.win ? 'MISSION COMPLETE' : 'MISSION FAILED', cx, cy - 12);
      g.fillStyle = '#fff';
      g.font = '600 16px system-ui, sans-serif';
      g.fillText(`${s.result.text}     Enter: fly again     M: missions`, cx, cy + 24);
    }
  }

  tape(x, cy, value, minor, major, side) {
    const { g } = this;
    const px = 16 / minor; // pixels per unit: 16 px per minor tick
    g.save();
    g.beginPath();
    g.rect(x - 60, cy - 160, 120, 320);
    g.clip();
    g.textAlign = side === 'left' ? 'right' : 'left';
    const base = Math.floor(value / minor) * minor;
    for (let k = -20; k <= 20; k++) {
      const v = base + k * minor;
      const y = cy - (v - value) * px;
      const len = v % major === 0 ? 14 : 7;
      g.beginPath();
      if (side === 'left') { g.moveTo(x + 40, y); g.lineTo(x + 40 - len, y); }
      else { g.moveTo(x - 40, y); g.lineTo(x - 40 + len, y); }
      g.stroke();
      if (v % major === 0 && v >= 0) g.fillText(String(v), side === 'left' ? x + 22 : x - 22, y + 5);
    }
    g.restore();
    g.fillStyle = 'rgba(0,20,0,0.6)';
    g.fillRect(x - 46, cy - 13, 92, 26);
    g.fillStyle = GREEN;
    g.strokeRect(x - 46, cy - 13, 92, 26);
    g.textAlign = 'center';
    g.fillText(String(Math.round(value)), x, cy + 5);
  }

  radar(x, y, r, s, heading) {
    const { g } = this;
    const a = s.aircraft;
    g.fillStyle = 'rgba(0,20,8,0.55)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(88,255,140,0.5)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.arc(x, y, r / 2, 0, Math.PI * 2); g.stroke();
    const geo = fromECEF(a.pos);
    const { east, north } = enuFrame(geo.lat, geo.lon);
    const hr = heading * Math.PI / 180;
    const range = 40000;
    const dot = (pos, color, size) => {
      const d = pos.clone().sub(a.pos);
      const e = d.dot(east), n = d.dot(north);
      const rx = e * Math.cos(hr) - n * Math.sin(hr), ry = e * Math.sin(hr) + n * Math.cos(hr);
      const dist = Math.hypot(rx, ry);
      if (dist > range) return;
      g.fillStyle = color;
      g.fillRect(x + (rx / range) * r - size / 2, y - (ry / range) * r - size / 2, size, size);
    };
    for (const u of s.contacts) dot(u.pos, u.side === 'red' ? RED : '#78b4ff', u.air ? 5 : 3);
    for (const m of s.missiles) dot(m.pos, AMBER, 3);
    if (s.waypoint) dot(s.waypoint.pos, AMBER, 6);
    g.fillStyle = GREEN;
    g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 5, y + 5); g.lineTo(x - 5, y + 5); g.closePath(); g.fill();
    g.font = '600 11px ui-monospace, Menlo, monospace';
    g.textAlign = 'center';
    g.fillText('40 km', x, y + r + 14);
    g.font = '600 14px ui-monospace, Menlo, monospace';
  }
}
