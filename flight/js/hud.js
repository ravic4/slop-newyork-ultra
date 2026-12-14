// Head-up display on a 2D canvas: pitch ladder and flight-path marker projected from the real horizon, heading,
// airspeed and altitude tapes, G, Mach, angle of attack, throttle, weapons, target boxes with lock, radar, warnings.

import * as THREE from 'three';
import { enuFrame, fromECEF, bearing } from './geo.js';

const GREEN = '#e3fbff';
const RED = '#ff5040';
const AMBER = '#ffb276';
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

    const cockpit = s.camMode==='cockpit';
    const compact = W<720 || H<460;
    if (!a.crashed) {
      const camPos=origin.clone().add(cam.position);
      if(cockpit) {
      // --- pitch ladder, from the true horizon around the aircraft
      const geo = fromECEF(a.pos);
      const { east, north, up } = enuFrame(geo.lat, geo.lon);

      const hdg = i.heading * Math.PI / 180;
      const hf = north.clone().multiplyScalar(Math.cos(hdg)).addScaledVector(east, Math.sin(hdg));
      const hr = hf.clone().cross(up).normalize();
      g.save();
      g.beginPath();
      g.rect(cx - H*.16, cy - H*.13, H*.32, H*.25);
      g.font='500 11px JB, monospace';
      g.strokeStyle=g.fillStyle='#90ffce';
      g.lineWidth=1.15;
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
      g.restore();
      }
      g.save();
      g.strokeStyle=cockpit?'#90ffce':'#f4fcff';
      g.lineWidth=1.5;
      // flight-path marker: where the aircraft is actually going
      if (a.vel.lengthSq() > 4 && s.camMode!=='orbit') {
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
      if (nose && (cockpit || s.contacts.length)) {
        g.beginPath();
        g.moveTo(nose.x - 12, nose.y); g.lineTo(nose.x - 4, nose.y + 6); g.lineTo(nose.x, nose.y); g.lineTo(nose.x + 4, nose.y + 6); g.lineTo(nose.x + 12, nose.y);
        g.stroke();
      }

      this.telemetry(s,W,H,cockpit,compact);
      g.font='500 13px JB, monospace';
      g.lineWidth=1.5;
      g.strokeStyle=g.fillStyle=GREEN;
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
      if (s.waypoint && !s.mission?.circuit) {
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
      if (s.contacts.length && !compact && !cockpit) this.radar(W - 100, H - 122, 72, s, i.heading);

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

    g.textAlign='center';
    g.font='550 15px Inter, sans-serif';
    let n=0;
    for (const m of this.messages) {
      m.t-=dt; g.globalAlpha=THREE.MathUtils.clamp(m.t*2,0,1);
      g.fillStyle=m.color;
      g.fillText(m.text,cx,H*(s.mission?.circuit ? .68 : .2)+22*n++,W*.78);
    }
    g.globalAlpha=1;
    this.messages=this.messages.filter(m=>m.t>0);
  }

  telemetry(s,W,H,cockpit,compact) {
    const g=this.g, a=s.aircraft, i=a.info, x=W/2;
    const hdg=n=>String((Math.round(n)+360)%360).padStart(3,'0')+'°';
    const txt=(t,x,y,sz=13,tint='#fff',align='center',max=W)=>{
      g.font='500 '+sz+'px JB, monospace';g.textAlign=align;g.fillStyle=tint;
      g.fillText(t,x,y,max);
    };
    const plate=(x,y,w,h)=>{
      g.shadowBlur=0;
      g.fillStyle='rgba(6,19,34,.67)';
      g.beginPath();g.roundRect(x,y,w,h,7);g.fill();
      g.strokeStyle='rgba(235,246,255,.22)';g.lineWidth=1;g.stroke();
      g.shadowBlur=2;
    };
    g.save();
    const top=compact?69:40;
    if(W>695) {
      const step=Math.min(6,(W-432)/62);
      g.strokeStyle='#fff';g.lineWidth=1;
      for(let j=-6;j<=6;j++){
        const h=Math.round(i.heading/5)*5+j*5, dx=x+(h-i.heading)*step;
        if(Math.abs(dx-x)<43)continue;
        g.globalAlpha=1-Math.abs(j)*.085;
        g.beginPath();g.moveTo(dx,top+12);g.lineTo(dx,top+(h%10===0?4:8));g.stroke();
        if(h%10===0)txt(({0:'N',90:'E',180:'S',270:'W'})[(h+360)%360]||hdg(h).slice(0,3),dx,top-2,11);
      }
      g.globalAlpha=1;
    }
    plate(x-34,top-18,68,36);
    txt(hdg(i.heading),x,top+6,17);
    if(!cockpit) {
      const bottom=H-(compact?15:26), touch=matchMedia('(pointer:coarse)').matches;
      const cols=compact?3:6;
      const width=Math.min(cols*106,W-(touch&&W>585?330:32));
      const shift=touch&&W<=585?140:0;
      plate(x-width/2,bottom-64-shift,width,64);
      const data=[
        ['IAS / KT',Math.round(i.ias*1.94384)], ['ALT / FT',Math.round(i.alt*3.28084).toLocaleString('en-US')],
        ['POWER',Math.round(a.controls.throttle*100)+'%'],['MACH',i.mach.toFixed(2)],
        ['V/S · FPM',Math.round(i.vs*196.85)],['LOAD',i.g.toFixed(1)+' G']
      ];
      for(let k=0;k<cols;k++) {
        const pos=x-width/2+(k+.5)*width/cols;
        txt(data[k][0],pos,bottom-42-shift,10,'#c7d9e8');
        txt(data[k][1],pos,bottom-16-shift,compact?16:18,k===2&&a.afterburner?AMBER:'#fff');
      }
    }
    const cfg=[a.gearDown?'GEAR':null,a.flaps?'FLAPS':null,a.hook?'HOOK':null,a.controls.brakes?'BRAKES':null,
      s.timeWarp>1?'×'+s.timeWarp:null].filter(Boolean).join('  ');
    if(cfg)txt(cfg,x,H*(cockpit ? .62 : .76),13,AMBER);
    const y=compact?110:85;
    if(s.mission){
      const o=s.objectives.find(o=>o.current&&!o.done)||s.objectives.find(o=>!o.done);
      let info=o?.label||s.mission.title;
      const wp=s.waypoint;
      if(wp && o && (o.kind==='gate'||o.wp!==undefined)) info=wp.label+'   '+hdg(bearing(i.lat,i.lon,wp.lat,wp.lon))+'   '+(wp.pos.distanceTo(a.pos)/1000).toFixed(1)+' km';
      const t=s.timeLeft==null?'':'  ·  '+Math.floor(s.timeLeft/60)+':'+String(Math.floor(s.timeLeft%60)).padStart(2,'0');
      const width=Math.min(W-36,Math.max(228,info.length*8.5+24));
      plate(18,y-10,width,62);
      txt(s.mission.title+t,31,y+12,12,AMBER,'left',width-26);
      txt(info,31,y+36,13,'#fff','left',width-26);
      if(s.contacts.length && !compact) {
        txt('HULL '+Math.max(0,Math.round(a.health))+'%  ·  '+s.weapon.toUpperCase()+' '+a.ammo[({gun:'gun',missile:'missiles',bomb:'bombs'})[s.weapon]],22,y+77,12,'#fff','left');
      }
    }
    g.restore();
  }

  radar(x, y, r, s, heading) {
    const { g } = this;
    const a = s.aircraft;
    g.fillStyle = 'rgba(6,19,34,0.62)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(223,241,254,0.54)';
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
