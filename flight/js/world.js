// The battlefield: every unit, weapon and projectile, in ECEF. Two sides fight: blue (the player's) and red.
//   Air: AI fighters (energy-limited pursuit, guns and missiles, break turns), proportional-navigation missiles
//        that flares can decoy, cannon rounds, guided and free-fall bombs.
//   Ground: tanks that manoeuvre and duel, howitzers lobbing ballistic shells, AA guns and SAM sites that shoot at
//        aircraft, trucks, and a carrier task force under way at sea.

import * as THREE from 'three';
import { R, G0, toECEF, fromECEF, enuFrame, enuQuaternion, destination, bearing, distance, atmosphere } from './geo.js';
import * as M from './models.js';
import { kestrel as kestrel3d, redViper as redViper3d } from './aircraft3d.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
let nextId = 1;

export class World {
  constructor(scene, globe, effects, audio) {
    this.scene = scene;
    this.globe = globe;
    this.fx = effects;
    this.audio = audio;
    this.units = []; // air and ground units (not the player)
    this.shots = []; // bullets and shells
    this.missiles = [];
    this.bombs = [];
    this.flares = [];
    this.group = new THREE.Group();
    scene.add(this.group);
    this.listeners = [];
    this.player = null;
  }

  on(fn) { this.listeners.push(fn); }
  emit(type, data) { for (const fn of this.listeners) fn(type, data); }

  clear() {
    for (const u of this.units) this.group.remove(u.obj);
    for (const m of this.missiles) this.group.remove(m.obj);
    for (const b of this.bombs) this.group.remove(b.obj);
    this.units = []; this.shots = []; this.missiles = []; this.bombs = []; this.flares = [];
  }

  addObj(obj) {
    obj.matrixAutoUpdate = true;
    this.group.add(obj);
    return obj;
  }

  // --- Spawning ------------------------------------------------------------------------------------------------
  spawnFighter(side, lat, lon, alt, hdg, opts = {}) {
    const obj = this.addObj(side === 'red' ? redViper3d() : kestrel3d(0x5a6a7a));
    if (obj.userData.gear) obj.userData.gear.visible = false;
    const u = {
      id: nextId++, kind: 'fighter', side, air: true, obj, hp: 100, radius: 9, alive: true, tag: opts.tag || 'fighters',
      pos: toECEF(lat, lon, alt), vel: new THREE.Vector3(), up: new THREE.Vector3(),
      speed: opts.speed || 240, maxG: opts.maxG || 6.5, skill: opts.skill ?? 0.6,
      gunCool: 0, missileCool: 4 + Math.random() * 4, missiles: opts.missiles ?? 2, flares: 10, breakT: 0, state: 'hunt',
      name: opts.name || (side === 'red' ? 'Red Viper' : 'Blue fighter')
    };
    const { east, north } = enuFrame(lat, lon);
    const h = hdg * Math.PI / 180;
    u.vel.copy(north).multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h)).multiplyScalar(u.speed);
    u.up.copy(u.pos).normalize();
    this.units.push(u);
    return u;
  }

  spawnGround(type, side, lat, lon, hdg = 0, opts = {}) {
    const make = { tank: M.tank, howitzer: M.howitzer, aa: M.aaGun, sam: M.samLauncher, truck: M.truck, carrier: M.carrier, destroyer: M.destroyer }[type];
    const obj = this.addObj(make(side));
    const stats = {
      tank: { hp: 100, radius: 5, speed: 9, range: 2600, reload: 6.5 },
      howitzer: { hp: 70, radius: 5, speed: 0, range: 18000, reload: 14 },
      aa: { hp: 60, radius: 4, speed: 0, range: 3500, reload: 0.09 },
      sam: { hp: 60, radius: 5, speed: 0, range: 22000, reload: 14 },
      truck: { hp: 30, radius: 4, speed: 13, range: 0, reload: 99 },
      carrier: { hp: 3000, radius: 170, speed: 14, range: 0, reload: 99 },
      destroyer: { hp: 800, radius: 80, speed: 14, range: 5000, reload: 0.12 }
    }[type];
    const u = {
      id: nextId++, kind: type, side, air: false, obj, alive: true, tag: opts.tag || type,
      lat, lon, hdg, ...stats, hp: opts.hp ?? stats.hp, maxHp: opts.hp ?? stats.hp,
      goal: opts.goal || null, cool: Math.random() * stats.reload, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
      sea: type === 'carrier' || type === 'destroyer', name: opts.name || type
    };
    if (opts.speed !== undefined) u.speed = opts.speed;
    this.placeGround(u, 0);
    this.units.push(u);
    return u;
  }

  placeGround(u, dt) {
    if (u.speed > 0 && dt > 0 && u.alive) {
      let step = u.speed * dt;
      if (u.goal) {
        const d = distance(u.lat, u.lon, u.goal.lat, u.goal.lon);
        if (d < 30) step = 0;
        else {
          const want = bearing(u.lat, u.lon, u.goal.lat, u.goal.lon);
          let diff = ((want - u.hdg + 540) % 360) - 180;
          u.hdg = (u.hdg + Math.max(-20 * dt, Math.min(20 * dt, diff)) + 360) % 360;
        }
      }
      if (step > 0) {
        const p = destination(u.lat, u.lon, u.hdg, step);
        u.lat = p.lat; u.lon = p.lon;
      }
    }
    const h = u.sea ? 0 : this.globe.heightAt(u.lat, u.lon);
    toECEF(u.lat, u.lon, h, u.pos);
    u.ground = h;
    const { east, north } = enuFrame(u.lat, u.lon);
    const hr = u.hdg * Math.PI / 180;
    u.vel.copy(north).multiplyScalar(Math.cos(hr)).addScaledVector(east, Math.sin(hr)).multiplyScalar(u.alive && u.speed > 0 && (!u.goal || distance(u.lat, u.lon, u.goal.lat, u.goal.lon) >= 30) ? u.speed : 0);
    enuQuaternion(u.lat, u.lon, u.obj.quaternion);
    u.obj.quaternion.multiply(_q.setFromAxisAngle(_v.set(0, 1, 0), -hr));
  }

  // The carrier deck under ECEF point p, if any: { height, vel, carrier, wires }
  deckAt(p) {
    for (const u of this.units) {
      if (u.kind !== 'carrier' || !u.alive) continue;
      if (p.distanceToSquared(u.pos) > 260 * 260) continue;
      // into the carrier's local frame
      _m.compose(u.pos, u.obj.quaternion, _w.set(1, 1, 1)).invert();
      const l = _v.copy(p).applyMatrix4(_m);
      const D = M.CARRIER_DECK;
      if (Math.abs(l.x) < D.halfWidth && l.z > D.front && l.z < D.back && l.y > D.height - 6 && l.y < D.height + 12) {
        return { height: D.height, vel: u.vel, carrier: u, wires: l.z > 85 && l.z < 135 };
      }
    }
    return null;
  }

  // --- Weapons -------------------------------------------------------------------------------------------------
  fireGun(shooter, pos, dir, baseVel, side) {
    const v = dir.clone().multiplyScalar(1030).add(baseVel);
    // a little dispersion
    v.x += (Math.random() - 0.5) * 6; v.y += (Math.random() - 0.5) * 6; v.z += (Math.random() - 0.5) * 6;
    this.shots.push({ pos: pos.clone(), vel: v, life: 2.2, side, dmg: 9, shooter, kind: 'round' });
    if (Math.random() < 0.5) this.fx.add(pos, v.clone().multiplyScalar(0.98), { kind: 'glow', rgb: [1, 0.85, 0.4], alpha: 0.9, s0: 1.4, s1: 1.2, life: 1.6, drag: 0 });
  }

  fireMissile(shooter, from, vel, target, side, opts = {}) {
    const obj = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3, 8).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xdcdcd4, roughness: 0.5 }));
    obj.add(body);
    this.addObj(obj);
    const m = {
      obj, pos: from.clone(), vel: vel.clone(), target, side, shooter, age: 0, burn: opts.burn || 6, thrust: opts.thrust || 260,
      maxG: opts.maxG || 32, life: opts.life || 30, N: 4, decoyed: false, kind: opts.kind || 'IR'
    };
    this.missiles.push(m);
    this.audio?.play('missile');
    this.emit('missile', m);
    return m;
  }

  dropBomb(from, vel, side, target = null) {
    const obj = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 2.6, 8).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4e5248, roughness: 0.7 }));
    this.addObj(obj);
    this.bombs.push({ obj, pos: from.clone(), vel: vel.clone(), side, target, age: 0 });
  }

  dropFlares(owner, pos, vel) {
    for (let i = 0; i < 4; i++) {
      const v = vel.clone().multiplyScalar(0.7).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(40));
      const f = { pos: pos.clone(), vel: v, age: 0, owner };
      this.flares.push(f);
    }
    // seekers chasing the owner may bite
    for (const m of this.missiles) {
      if (m.target === owner && !m.decoyed && m.kind === 'IR' && Math.random() < 0.55) {
        m.target = this.flares[this.flares.length - 1];
        m.decoyed = true;
      }
    }
  }

  damage(u, amount, cause) {
    if (!u.alive) return;
    u.hp -= amount;
    if (u.hp <= 0) {
      u.alive = false;
      this.fx.explosion(u.pos, u.air ? 1.4 : u.kind === 'carrier' ? 5 : 1.2);
      this.audio?.play('boom', u.pos);
      this.emit('destroyed', { unit: u, cause });
      if (u.air) {
        u.falling = true; // the wreck falls burning
      } else {
        u.obj.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.25); } });
      }
    }
  }

  explode(pos, radius, dmg, side, cause) {
    this.fx.explosion(pos, Math.max(0.6, radius / 25));
    this.audio?.play('boom', pos);
    const hitPlayer = this.player && !this.player.crashed && pos.distanceTo(this.player.pos) < radius;
    if (hitPlayer) this.emit('playerHit', { dmg: dmg * (1 - pos.distanceTo(this.player.pos) / radius), cause });
    for (const u of this.units) {
      if (!u.alive) continue;
      const d = pos.distanceTo(u.pos) - u.radius;
      if (d < radius) this.damage(u, dmg * (1 - Math.max(0, d) / radius), cause);
    }
  }

  // --- Update --------------------------------------------------------------------------------------------------
  update(dt, player) {
    this.player = player;
    for (const u of this.units) {
      // one unit failing must never freeze the whole battle
      try {
        if (u.air) this.updateFighter(u, dt, player);
        else this.updateGround(u, dt, player);
      } catch (err) {
        if (!u._reported) { u._reported = true; console.error(`[world] ${u.kind} update failed`, err); }
      }
    }
    this.updateShots(dt, player);
    this.updateMissiles(dt, player);
    this.updateBombs(dt);
    for (const f of this.flares) {
      f.age += dt;
      f.vel.multiplyScalar(1 - 0.8 * dt).addScaledVector(_v.copy(f.pos).normalize(), -G0 * dt * 0.4);
      f.pos.addScaledVector(f.vel, dt);
      if (Math.random() < 0.7) this.fx.add(f.pos, null, { kind: 'glow', rgb: [1, 0.9, 0.6], alpha: 1, s0: 3, s1: 1, life: 0.35, drag: 0 });
      if (Math.random() < 0.4) this.fx.add(f.pos, null, { kind: 'smoke', rgb: [0.8, 0.8, 0.8], alpha: 0.35, s0: 2, s1: 8, life: 3 });
    }
    this.flares = this.flares.filter((f) => f.age < 5);
    // remove the long dead
    this.units = this.units.filter((u) => {
      if (u.alive) return true;
      u.deadT = (u.deadT || 0) + dt;
      if (!u.air && u.deadT < 120) {
        if (Math.random() < dt * 3) this.fx.add(u.pos.clone().addScaledVector(_v.copy(u.pos).normalize(), 3), null, { kind: 'smoke', rgb: [0.1, 0.1, 0.1], alpha: 0.5, s0: 3, s1: 18, life: 7, rise: 3 });
        return true;
      }
      if (u.air && u.falling) return true;
      this.group.remove(u.obj);
      return false;
    });
  }

  place(origin) {
    for (const u of this.units) u.obj.position.copy(u.pos).sub(origin);
    for (const m of this.missiles) m.obj.position.copy(m.pos).sub(origin);
    for (const b of this.bombs) b.obj.position.copy(b.pos).sub(origin);
  }

  updateFighter(u, dt, player) {
    const up = _w.copy(u.pos).normalize();
    const alt = u.pos.length() - R;
    if (u.falling) {
      u.vel.addScaledVector(up, -G0 * dt).multiplyScalar(1 - 0.05 * dt);
      u.pos.addScaledVector(u.vel, dt);
      if (Math.random() < 0.8) this.fx.add(u.pos, null, { kind: 'glow', rgb: [1, 0.5, 0.15], alpha: 0.9, s0: 5, s1: 2, life: 0.4 });
      if (Math.random() < 0.8) this.fx.add(u.pos, null, { kind: 'smoke', rgb: [0.08, 0.08, 0.08], alpha: 0.6, s0: 4, s1: 16, life: 6 });
      if (alt < this.globe.heightAt(...latlon(u.pos)) + 2) {
        this.fx.explosion(u.pos, 1.5);
        u.falling = false;
      }
      this.orient(u, dt, new THREE.Vector3());
      return;
    }
    if (!u.alive) return;
    const V = u.vel.length();
    const fwd = _v.copy(u.vel).divideScalar(V);
    // choose where to go
    let desired;
    const ground = this.globe.heightAt(...latlon(u.pos));
    const target = this.pickAirTarget(u, player);
    const striking = u.strikeTarget && u.strikeTarget.alive && !u.struck && (!target || target.pos.distanceTo(u.pos) > 2500);
    if (alt - ground < (striking ? 120 : 500)) {
      desired = fwd.clone().addScaledVector(up, 1.5).normalize(); // pull up!
    } else if (striking) {
      // a strike run: in low at the ship, weapons away inside 3 km
      const st = u.strikeTarget;
      desired = st.pos.clone().addScaledVector(up, 250).sub(u.pos).normalize();
      if (u.pos.distanceTo(st.pos) < 3000) {
        u.struck = true;
        this.fx.explosion(st.pos.clone().addScaledVector(up, 24), 2.5);
        this.audio?.play('boom', st.pos);
        this.damage(st, 900, u);
        this.emit('carrierHit', { by: u, target: st });
      }
    } else if (target) {
      const tp = target.pos, tv = target.vel;
      const toT = tp.clone().sub(u.pos);
      const dist = toT.length();
      // threatened from behind: break
      const tFwd = tv.clone().normalize();
      const behindMe = toT.clone().normalize().dot(fwd) < -0.5 && tFwd.dot(fwd) > 0.5 && dist < 2500;
      if (behindMe && u.breakT <= 0 && Math.random() < dt * 1.5 * u.skill) {
        u.breakT = 2.5 + Math.random() * 2;
        u.breakSide = Math.random() < 0.5 ? -1 : 1;
        if (u.flares > 0) { u.flares--; this.dropFlares(u, u.pos, u.vel); }
      }
      if (u.breakT > 0) {
        u.breakT -= dt;
        const side = fwd.clone().cross(up).normalize().multiplyScalar(u.breakSide);
        desired = fwd.clone().addScaledVector(side, 1.6).addScaledVector(up, 0.3).normalize();
      } else {
        // lead pursuit
        const tof = Math.min(4, dist / Math.max(200, V));
        const aim = tp.clone().addScaledVector(tv, tof * u.skill);
        desired = aim.sub(u.pos).normalize();
        // guns
        const angle = fwd.angleTo(toT);
        u.gunCool -= dt;
        if (dist < 1100 && angle < 0.07 && u.gunCool <= 0) {
          u.gunCool = 0.06;
          this.fireGun(u, u.pos.clone().addScaledVector(fwd, 8), fwd, u.vel, u.side);
          if (Math.random() < 0.15) this.audio?.play('gunFar', u.pos);
        }
        u.missileCool -= dt;
        if (u.missiles > 0 && dist < 9000 && dist > 1200 && angle < 0.35 && u.missileCool <= 0) {
          u.missiles--;
          u.missileCool = 10 + Math.random() * 8;
          this.fireMissile(u, u.pos.clone().addScaledVector(up, -2), u.vel, target, u.side);
          this.emit('warning', { from: u });
        }
      }
    } else {
      // patrol: a wide circle
      desired = fwd.clone().addScaledVector(fwd.clone().cross(up).normalize(), 0.15).normalize();
    }
    // turn toward the desired direction, limited by G
    const maxTurn = (u.maxG * G0) / Math.max(V, 60);
    const ang = fwd.angleTo(desired);
    const turn = Math.min(ang, maxTurn * dt);
    let acc = new THREE.Vector3();
    if (ang > 1e-4) {
      const axis = fwd.clone().cross(desired).normalize();
      const newDir = fwd.clone().applyAxisAngle(axis, turn);
      acc = newDir.clone().sub(fwd).multiplyScalar(V / dt);
      fwd.copy(newDir);
    }
    // energy: climbing costs speed, diving gains it; the engine pulls back toward cruise
    const climb = fwd.dot(up);
    const newV = V + (-G0 * climb + (u.speed * 1.15 - V) * 0.35) * dt;
    u.vel.copy(fwd).multiplyScalar(Math.max(110, newV));
    u.pos.addScaledVector(u.vel, dt);
    this.orient(u, dt, acc);
    if (u.side === 'red' && Math.random() < dt * 8) this.fx.add(u.pos.clone().addScaledVector(fwd, -10), null, { kind: 'smoke', rgb: [0.6, 0.6, 0.62], alpha: 0.05, s0: 2, s1: 5, life: 1.5 });
  }

  // nose along the velocity, banked into the turn
  orient(u, dt, acc) {
    const up = _w.copy(u.pos).normalize();
    const fwd = u.vel.clone().normalize();
    const lift = acc.clone().addScaledVector(up, G0);
    lift.addScaledVector(fwd, -lift.dot(fwd));
    if (lift.lengthSq() < 1e-6) lift.copy(up);
    lift.normalize();
    u.up.lerp(lift, Math.min(1, dt * 4)).normalize();
    const right = fwd.clone().cross(u.up).normalize();
    const trueUp = right.clone().cross(fwd).normalize();
    _m.makeBasis(right, trueUp, fwd.clone().negate());
    u.obj.quaternion.setFromRotationMatrix(_m);
  }

  pickAirTarget(u, player) {
    let best = null, bestD = 40000;
    const consider = (t) => {
      const d = t.pos.distanceTo(u.pos);
      if (d < bestD) { bestD = d; best = t; }
    };
    if (u.side === 'red' && player && !player.crashed) consider({ pos: player.pos, vel: player.vel, isPlayer: true, ref: player });
    for (const o of this.units) if (o.air && o.alive && o.side !== u.side) consider(o);
    if (best && best.isPlayer) return best.ref;
    return best;
  }

  updateGround(u, dt, player) {
    this.placeGround(u, dt);
    if (!u.alive) return;
    u.cool -= dt;
    if (u.kind === 'tank') {
      const t = this.nearestEnemy(u, (o) => !o.air && o.kind !== 'carrier', u.range);
      if (t) {
        this.aimTurret(u, t.pos, dt, 0.8);
        if (u.cool <= 0 && t.dist < u.range) {
          u.cool = u.reload * (0.8 + Math.random() * 0.4);
          const muzzle = this.muzzle(u);
          // a fast, flat shell: miss chance grows with range
          const lead = t.unit.vel.clone().multiplyScalar(t.dist / 1600);
          const aim = t.unit.pos.clone().add(lead).addScaledVector(_v.copy(t.unit.pos).normalize(), 1.5);
          const spread = t.dist * 0.004;
          aim.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(spread * 2));
          const dir = aim.sub(muzzle).normalize();
          this.shots.push({ pos: muzzle, vel: dir.multiplyScalar(1600), life: 3, side: u.side, dmg: 55, kind: 'shell', shooter: u, gravity: true, blast: 7 });
          this.fx.add(muzzle, null, { kind: 'glow', rgb: [1, 0.8, 0.4], alpha: 1, s0: 4, s1: 7, life: 0.12 });
          this.fx.add(muzzle, null, { kind: 'smoke', rgb: [0.55, 0.52, 0.48], alpha: 0.5, s0: 3, s1: 12, life: 3, rise: 1 });
          this.audio?.play('cannon', muzzle);
        }
      }
    } else if (u.kind === 'howitzer') {
      const t = this.nearestEnemy(u, (o) => !o.air && !o.sea, u.range);
      if (t) {
        this.aimTurret(u, t.pos, dt, 0.4);
        if (u.cool <= 0) {
          u.cool = u.reload * (0.8 + Math.random() * 0.4);
          const muzzle = this.muzzle(u);
          // high-angle ballistic shot: solve the 45-60° lob in the local vertical plane
          const up = _v.copy(u.pos).normalize().clone();
          const angle = 55 * Math.PI / 180;
          // lead the target: where it will be when the shell arrives (two passes refine the flight time)
          let aim = t.unit.pos.clone();
          for (let pass = 0; pass < 2; pass++) {
            const to0 = aim.clone().sub(muzzle);
            const d0 = to0.addScaledVector(up, -to0.dot(up)).length();
            const v0 = Math.sqrt((d0 * G0) / Math.sin(2 * angle));
            const tof = (2 * v0 * Math.sin(angle)) / G0;
            aim = t.unit.pos.clone().addScaledVector(t.unit.vel, tof);
          }
          const to = aim.sub(muzzle);
          const horiz = to.clone().addScaledVector(up, -to.dot(up));
          const d = horiz.length() * (0.985 + Math.random() * 0.03);
          const speed = Math.sqrt((d * G0) / Math.sin(2 * angle));
          const vel = horiz.normalize().multiplyScalar(speed * Math.cos(angle)).addScaledVector(up, speed * Math.sin(angle));
          this.shots.push({ pos: muzzle, vel, life: 80, side: u.side, dmg: 80, kind: 'shell', shooter: u, gravity: true, blast: 28, arty: true });
          this.fx.add(muzzle, null, { kind: 'glow', rgb: [1, 0.8, 0.4], alpha: 1, s0: 6, s1: 10, life: 0.15 });
          this.fx.add(muzzle, null, { kind: 'smoke', rgb: [0.6, 0.58, 0.55], alpha: 0.6, s0: 5, s1: 20, life: 4, rise: 1 });
          this.audio?.play('cannon', muzzle);
        }
      }
    } else if ((u.kind === 'aa' || u.kind === 'destroyer') && this.aaTarget(u, player)) {
      const tgt = this.aaTarget(u, player);
      const d = tgt.pos.distanceTo(u.pos);
      {
        const tof = d / 1000;
        const aim = tgt.pos.clone().addScaledVector(tgt.vel, tof);
        this.aimTurret(u, aim, dt, 2.5);
        if (u.cool <= 0) {
          u.cool = u.reload;
          const muzzle = this.muzzle(u);
          const dir = aim.sub(muzzle).normalize();
          dir.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.006 + d / 1200000)).normalize();
          this.shots.push({ pos: muzzle, vel: dir.multiplyScalar(1000), life: d / 1000 + (Math.random() - 0.5) * 0.12, side: u.side, dmg: 6, kind: 'flak', shooter: u, flak: true, aim: tgt }); // time-fused to burst at the target's range
          if (Math.random() < 0.5) this.fx.add(muzzle, dir.clone().multiplyScalar(1000), { kind: 'glow', rgb: [1, 0.6, 0.3], alpha: 0.9, s0: 1.3, s1: 1.3, life: d / 1000, drag: 0 });
        }
      }
    } else if (u.kind === 'sam' && player && !player.crashed && u.side === 'red') {
      const d = player.pos.distanceTo(u.pos);
      if (d < u.range && player.info.agl > 120) {
        this.aimTurret(u, player.pos, dt, 1);
        if (u.cool <= 0) {
          u.cool = u.reload;
          const muzzle = this.muzzle(u);
          const up = _v.copy(u.pos).normalize();
          this.fireMissile(u, muzzle, up.clone().multiplyScalar(60), player, 'red', { burn: 9, thrust: 220, maxG: 22, life: 45, kind: 'IR' });
          this.fx.add(muzzle, null, { kind: 'smoke', rgb: [0.8, 0.78, 0.74], alpha: 0.7, s0: 6, s1: 30, life: 6, rise: 1 });
          this.emit('warning', { from: u, sam: true });
        }
      }
    } else if (u.kind === 'carrier' || u.kind === 'destroyer') {
      if (Math.random() < dt * 6) {
        const stern = u.pos.clone().addScaledVector(u.vel.clone().normalize(), -u.radius);
        this.fx.add(stern, null, { kind: 'smoke', rgb: [0.95, 0.97, 1], alpha: 0.35, s0: 8, s1: 30, life: 12, drag: 0 });
      }
    }
  }

  aaTarget(u, player) {
    if (u.side === 'red' && player && !player.crashed && player.info.agl > 15 && player.pos.distanceTo(u.pos) < u.range) return player;
    const t = this.nearestEnemy(u, (o) => o.air && !o.falling, u.range);
    return t ? t.unit : null;
  }

  nearestEnemy(u, filter, range) {
    let best = null, bestD = range;
    for (const o of this.units) {
      if (!o.alive || o.side === u.side || !filter(o)) continue;
      const d = o.pos.distanceTo(u.pos);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best ? { unit: best, pos: best.pos, dist: bestD } : null;
  }

  aimTurret(u, targetPos, dt, rate) {
    const tur = u.obj.userData.turret, bar = u.obj.userData.barrel;
    if (!tur) return;
    u.obj.updateMatrixWorld();
    // the target in the unit's local frame (which sits at u.pos, relative to the world origin of the unit)
    _m.compose(u.pos, u.obj.quaternion, _w.set(1, 1, 1)).invert();
    const l = targetPos.clone().applyMatrix4(_m);
    const yaw = Math.atan2(-l.x, -l.z);
    let d = yaw - tur.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    tur.rotation.y += Math.max(-rate * dt, Math.min(rate * dt, d));
    if (bar && u.kind !== 'howitzer') {
      const pitch = Math.atan2(l.y - 2, Math.hypot(l.x, l.z));
      bar.rotation.x += (Math.max(-0.1, Math.min(1.3, pitch)) - bar.rotation.x) * Math.min(1, dt * 3);
    }
  }

  muzzle(u) {
    const ud = u.obj.userData;
    // a unit without a gun model fires from just above itself
    if (!ud.muzzle || !ud.barrel || !ud.turret) return u.pos.clone().addScaledVector(_w.copy(u.pos).normalize(), u.radius * 0.2 + 3);
    const local = ud.muzzle.clone();
    const b = ud.barrel;
    // barrel -> turret -> unit
    local.applyEuler(b.rotation).add(b.position).applyEuler(ud.turret.rotation).add(ud.turret.position);
    return local.applyQuaternion(u.obj.quaternion).add(u.pos);
  }

  updateShots(dt, player) {
    const keep = [];
    for (const s of this.shots) {
      s.life -= dt;
      const from = s.pos.clone();
      if (s.gravity) s.vel.addScaledVector(_v.copy(s.pos).normalize(), -G0 * dt);
      else s.vel.multiplyScalar(1 - 0.05 * dt);
      s.pos.addScaledVector(s.vel, dt);
      let hit = false;
      // flak: a proximity fuse bursts it as it passes its target
      if (s.flak && s.aim && (s.aim.alive !== false) && !s.aim.crashed && segmentHits(from, s.pos, s.aim.pos, 25)) {
        this.fx.add(s.pos, null, { kind: 'glow', rgb: [1, 0.7, 0.3], alpha: 1, s0: 4, s1: 6, life: 0.12 });
        this.fx.add(s.pos, null, { kind: 'smoke', rgb: [0.12, 0.12, 0.12], alpha: 0.8, s0: 5, s1: 14, life: 3 });
        if (s.aim === player) this.emit('playerHit', { dmg: 5, cause: s.shooter });
        else if (s.aim.hp !== undefined) this.damage(s.aim, 8, s.shooter);
        continue;
      }
      // against units
      for (const u of this.units) {
        if (!u.alive || u.side === s.side) continue;
        if (segmentHits(from, s.pos, u.pos, u.radius + (s.blast ? 2 : 0))) {
          if (s.blast) this.explode(s.pos, s.blast, s.dmg, s.side, s.shooter);
          else { this.damage(u, s.dmg, s.shooter); this.fx.add(s.pos, null, { kind: 'glow', rgb: [1, 0.7, 0.3], alpha: 1, s0: 3, s1: 5, life: 0.15 }); }
          hit = true;
          break;
        }
      }
      // against the player
      if (!hit && player && !player.crashed && s.side !== 'blue' && segmentHits(from, s.pos, player.pos, player.spec.bodyRadius * 0.7)) {
        this.emit('playerHit', { dmg: s.dmg, cause: s.shooter });
        hit = true;
      }
      // flak bursts at its fuse time near the target
      if (!hit && s.flak && s.life <= 0) {
        this.fx.add(s.pos, null, { kind: 'smoke', rgb: [0.12, 0.12, 0.12], alpha: 0.8, s0: 5, s1: 14, life: 3 });
        if (s.side !== 'blue' && player && s.pos.distanceTo(player.pos) < 35) this.emit('playerHit', { dmg: 5, cause: s.shooter });
        if (s.aim && s.aim.hp !== undefined && s.aim.alive && s.pos.distanceTo(s.aim.pos) < 35) this.damage(s.aim, 8, s.shooter);
        continue;
      }
      // the ground
      if (!hit) {
        const g = fromECEF(s.pos);
        const gh = this.globe.heightAt(g.lat, g.lon);
        if (g.h < gh) {
          if (s.blast) this.explode(s.pos, s.blast, s.dmg, s.side, s.shooter);
          else if (Math.random() < 0.3) this.fx.add(s.pos, null, { kind: 'smoke', rgb: [0.5, 0.45, 0.38], alpha: 0.5, s0: 2, s1: 6, life: 1.5 });
          hit = true;
        }
      }
      if (s.arty && Math.random() < dt * 20) this.fx.add(s.pos, null, { kind: 'smoke', rgb: [0.7, 0.7, 0.7], alpha: 0.12, s0: 1, s1: 3, life: 1 });
      if (!hit && s.life > 0) keep.push(s);
    }
    this.shots = keep;
  }

  updateMissiles(dt, player) {
    const keep = [];
    for (const m of this.missiles) {
      m.age += dt;
      const up = _w.copy(m.pos).normalize();
      const V = m.vel.length();
      const air = atmosphere(Math.max(0, m.pos.length() - R));
      // proportional navigation toward the target (or the flare it took)
      const t = m.target;
      let tpos = null, tvel = null, alive = true;
      if (t) {
        tpos = t.pos; tvel = t.vel || new THREE.Vector3();
        alive = t.alive !== false && !t.crashed && (t.age === undefined || t.age < 5);
      }
      const acc = new THREE.Vector3();
      if (tpos && alive) {
        const r = tpos.clone().sub(m.pos);
        const vr = tvel.clone().sub(m.vel);
        const omega = r.clone().cross(vr).divideScalar(Math.max(1, r.lengthSq()));
        acc.copy(omega).cross(m.vel).multiplyScalar(-m.N);
        // gravity compensation
        acc.addScaledVector(up, G0);
        const maxA = m.maxG * G0 * Math.min(1, air.rho / 0.4 + 0.15);
        if (acc.length() > maxA) acc.setLength(maxA);
        // proximity fuse
        if (r.length() < 14) {
          this.fx.explosion(m.pos, 0.8);
          this.audio?.play('boom', m.pos);
          if (t === player) this.emit('playerHit', { dmg: 75, cause: m.shooter });
          else if (t.hp !== undefined) this.damage(t, 120, m.shooter);
          this.group.remove(m.obj);
          continue;
        }
      }
      const fwd = m.vel.clone().normalize();
      if (m.age < m.burn) acc.addScaledVector(fwd, m.thrust);
      acc.addScaledVector(fwd, -0.5 * air.rho * V * V * 0.0009);
      acc.addScaledVector(up, -G0);
      m.vel.addScaledVector(acc, dt);
      m.pos.addScaledVector(m.vel, dt);
      _m.lookAt(new THREE.Vector3(), fwd, up);
      m.obj.quaternion.setFromRotationMatrix(_m);
      if (m.age < m.burn) {
        this.fx.add(m.pos, null, { kind: 'glow', rgb: [1, 0.75, 0.4], alpha: 1, s0: 2.5, s1: 1, life: 0.12 });
        this.fx.add(m.pos, m.vel.clone().multiplyScalar(0.05), { kind: 'smoke', rgb: [0.85, 0.85, 0.85], alpha: 0.4, s0: 1.5, s1: 7, life: 4, drag: 1 });
      }
      const g = fromECEF(m.pos);
      if (m.age > m.life || g.h < this.globe.heightAt(g.lat, g.lon)) {
        if (g.h < this.globe.heightAt(g.lat, g.lon) + 5) this.fx.explosion(m.pos, 0.6);
        this.group.remove(m.obj);
        continue;
      }
      keep.push(m);
    }
    this.missiles = keep;
  }

  updateBombs(dt) {
    const keep = [];
    for (const b of this.bombs) {
      b.age += dt;
      const up = _w.copy(b.pos).normalize();
      const V = b.vel.length();
      const air = atmosphere(Math.max(0, b.pos.length() - R));
      b.vel.addScaledVector(up, -G0 * dt);
      // a streamlined 900 kg bomb: terminal velocity around 350 m/s near the ground
      b.vel.multiplyScalar(1 - (0.5 * air.rho * V * 0.00012) * dt);
      // guided bombs steer their fins toward the target: they turn the velocity, gravity still speeds them up
      if (b.target && b.target.alive !== false) {
        const to = b.target.pos.clone().sub(b.pos).normalize();
        const dir = b.vel.clone().normalize();
        const ang = dir.angleTo(to);
        if (ang > 1e-4) {
          const turn = Math.min(ang, (b.age < 1 ? 0.05 : 0.35) * dt);
          const axis = dir.clone().cross(to).normalize();
          b.vel.applyAxisAngle(axis, turn);
        }
      }
      b.pos.addScaledVector(b.vel, dt);
      _m.lookAt(new THREE.Vector3(), b.vel.clone().normalize(), up);
      b.obj.quaternion.setFromRotationMatrix(_m);
      const g = fromECEF(b.pos);
      const gh = this.globe.heightAt(g.lat, g.lon);
      if (g.h <= gh + 1 || b.age > 120) {
        this.explode(b.pos, 45, 220, b.side, 'bomb');
        this.group.remove(b.obj);
        continue;
      }
      keep.push(b);
    }
    this.bombs = keep;
  }
}

function latlon(p) {
  const g = fromECEF(p);
  return [g.lat, g.lon];
}

// Does the segment a-b pass within r of c?
function segmentHits(a, b, c, r) {
  const ab = _v.copy(b).sub(a);
  const len2 = ab.lengthSq();
  let t = len2 > 0 ? _w.copy(c).sub(a).dot(ab) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = a.x + ab.x * t - c.x, py = a.y + ab.y * t - c.y, pz = a.z + ab.z * t - c.z;
  return px * px + py * py + pz * pz < r * r;
}
