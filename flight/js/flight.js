// Flight physics. The aircraft is a rigid body in ECEF coordinates: gravity pulls toward the Earth's centre and weakens
// with height, the air thins by the International Standard Atmosphere, and aerodynamic forces come from the angle of
// attack and sideslip of the airflow over the airframe:
//   lift  = q S CL(alpha)          (linear to the stall, then breaking down)
//   drag  = q S (CD0 * wave(M) + k CL^2)   (parasite with a transonic rise, plus induced drag)
//   thrust = T(throttle) * (rho/rho0)^0.7 * f(Mach)   (lapse with altitude; ram and scramjet gains at speed)
// Controls command body rates through a fly-by-wire law that limits G and angle of attack. Physics steps at 240 Hz.

import * as THREE from 'three';
import { R, G0, atmosphere, fromECEF, enuFrame } from './geo.js';

const RHO0 = 1.225;

// Original aircraft. Masses are typical mission weights; areas and thrusts are of their real-world classes.
export const AIRCRAFT = {
  shuttle: {
    name: 'Space Shuttle', role: 'Orbiter (NASA model): glides like a brick, or light the engines for fun', model: 'spaceShuttle',
    // 100 t landing weight, 250 m2 double-delta; a subsonic lift-to-drag ratio near 4.5
    mass: 100000, S: 250, CL0: 0.02, CLa: 2.6, alphaStall: 0.38, CD0: 0.065, k: 0.19,
    // the three main engines throttled for flying around (the real ones give 5.4 MN together)
    thrustMil: 900000, thrustAB: 1800000, mach: () => 1, designMach: 6, rocket: true,
    rates: { pitch: 0.3, roll: 1.1, yaw: 0.14 }, gMax: 3, gMin: -1, qRef: 12000, superDrag: 3.2, tailStrike: 0.26,
    gearHeight: 8.9, crashSink: 3.5, cockpit: [0, -2.0, -13.6], camDist: 80, weapons: { gun: 0, missiles: 0, bombs: 0, flares: 0 },
    bodyRadius: 18
  },
  x57: {
    name: 'X-57 Maxwell', role: 'NASA all-electric research plane (NASA model)', model: 'x57',
    // 1,360 kg, 6.2 m2 high-aspect wing; two 60 kW cruise motors: propeller thrust that fades with speed
    mass: 1360, S: 6.2, CL0: 0.3, CLa: 5.6, alphaStall: 0.25, CD0: 0.032, k: 0.045,
    thrustMil: 3600, thrustAB: 3600, mach: (M) => Math.max(0.05, 1 - 2.6 * M), designMach: 0.3,
    rates: { pitch: 0.7, roll: 1.6, yaw: 0.45 }, gMax: 3.8, gMin: -1.5, qRef: 3000, flaps: true, highLift: 1.6,
    gearHeight: 1.85, crashSink: 3, cockpit: [0, 0.0, -1.8], camDist: 16, weapons: { gun: 0, missiles: 0, bombs: 0, flares: 0 },
    bodyRadius: 5
  },
  kestrel: {
    name: 'Kestrel', role: 'Stealth multirole fighter', model: 'kestrel',
    mass: 22000, S: 42.7, CL0: 0.05, CLa: 3.8, alphaStall: 0.44, CD0: 0.021, k: 0.11,
    thrustMil: 125000, thrustAB: 191000, mach: (M) => 1 + 0.12 * Math.min(M, 2), designMach: 1.6,
    rates: { pitch: 0.75, roll: 3.6, yaw: 0.4 }, gMax: 9, gMin: -3, qRef: 18000,
    gearHeight: 1.75, crashSink: 5, cockpit: [0, 1.15, -4.2], camDist: 22, weapons: { gun: 180, missiles: 6, bombs: 2, flares: 40 },
    bodyRadius: 6
  },
  nightglass: {
    name: 'Nightglass', role: 'Hypersonic reconnaissance', model: 'nightglass',
    mass: 60000, S: 170, CL0: 0.02, CLa: 2.6, alphaStall: 0.26, CD0: 0.0115, k: 0.24,
    thrustMil: 200000, thrustAB: 320000, mach: (M) => 1 + 0.72 * Math.min(M, 3.3), designMach: 3.3,
    rates: { pitch: 0.28, roll: 1.3, yaw: 0.14 }, gMax: 3.5, gMin: -1, qRef: 20000,
    gearHeight: 2.6, crashSink: 3.5, cockpit: [0, 1.25, -9.4], camDist: 42, weapons: { gun: 0, missiles: 0, bombs: 0, flares: 60 },
    bodyRadius: 12
  },
  halcyon: {
    name: 'Halcyon', role: 'Hypersonic strike (Mach 6)', model: 'halcyon',
    mass: 30000, S: 92, CL0: 0.0, CLa: 2.3, alphaStall: 0.22, CD0: 0.0105, k: 0.3,
    thrustMil: 150000, thrustAB: 240000,
    // turbine to Mach 3, then the scramjet takes over
    mach: (M) => (M < 3 ? 1 + 0.7 * M : (1 + 0.7 * 3) * (1 + 0.45 * Math.min(M - 3, 3.2))), designMach: 6.1,
    rates: { pitch: 0.32, roll: 1.7, yaw: 0.16 }, gMax: 4, gMin: -1.5, qRef: 22000,
    gearHeight: 1.9, crashSink: 4, cockpit: [0, 1.4, -6], camDist: 34, weapons: { gun: 0, missiles: 4, bombs: 8, flares: 40 },
    bodyRadius: 10
  },
  umbra: {
    name: 'Umbra', role: 'Stealth flying-wing bomber', model: 'umbra',
    mass: 150000, S: 478, CL0: 0.04, CLa: 4.6, alphaStall: 0.27, CD0: 0.0085, k: 0.06,
    thrustMil: 308000, thrustAB: 308000, mach: (M) => 1 + 0.2 * M, designMach: 0.86,
    rates: { pitch: 0.17, roll: 0.65, yaw: 0.09 }, gMax: 2.5, gMin: -1, qRef: 12000,
    gearHeight: 2.9, crashSink: 3.5, cockpit: [0, 1.6, -6.4], camDist: 70, weapons: { gun: 0, missiles: 0, bombs: 16, flares: 80 },
    bodyRadius: 26
  },
  atlas: {
    name: 'Atlas Heavy', role: 'Four-engine wide-body airliner', model: 'atlasHeavy',
    mass: 400000, S: 845, CL0: 0.12, CLa: 5.1, alphaStall: 0.25, CD0: 0.0175, k: 0.045,
    thrustMil: 1240000, thrustAB: 1240000, mach: (M) => 1 - 0.1 * M, designMach: 0.89,
    rates: { pitch: 0.12, roll: 0.5, yaw: 0.07 }, gMax: 2.5, gMin: -1, qRef: 9000, flaps: true,
    gearHeight: 3.7, crashSink: 3, cockpit: [0, 2.6, -32.5], camDist: 110, weapons: { gun: 0, missiles: 0, bombs: 0, flares: 0 },
    bodyRadius: 38
  }
};

// Parasite drag multiplier: the transonic drag rise near Mach 1 and a wall beyond the design speed
function waveDrag(M, designMach) {
  const bump = designMach > 1.2 ? 1.6 : 3.2;
  let m = 1 + bump * Math.exp(-(((M - 1.05) / 0.13) ** 2)) * (M > 0.75 ? 1 : 0);
  if (M > 1.2 && designMach > 1.2) m *= 0.85; // area-ruled, supersonic designs
  m *= 1 + 22 * Math.max(0, M - designMach) ** 2;
  return m;
}

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _a = new THREE.Vector3(), _u = new THREE.Vector3();
const _fwd = new THREE.Vector3(), _up = new THREE.Vector3(), _right = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();

export class Aircraft {
  constructor(specId) {
    this.spec = AIRCRAFT[specId];
    this.id = specId;
    this.pos = new THREE.Vector3(); // ECEF
    this.vel = new THREE.Vector3(); // ECEF m/s
    this.quat = new THREE.Quaternion(); // body -> ECEF
    this.omega = new THREE.Vector3(); // body rates: x pitch, y yaw, z roll (rad/s)
    this.controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0.6, brakes: false };
    this.gearDown = true;
    this.flaps = false;
    this.hook = false;
    this.onGround = false;
    this.crashed = false;
    this.health = 100;
    this.cat = null; // catapult launch in progress
    this.holdFpa = null;
    this.info = { alt: 0, agl: 0, tas: 0, ias: 0, mach: 0, g: 1, alpha: 0, heading: 0, pitch: 0, roll: 0, vs: 0, lat: 0, lon: 0, thrust: 0 };
    this.ammo = { ...this.spec.weapons };
  }

  // Places the aircraft at (lat, lon, alt) heading `hdg` degrees, flying at `speed` m/s, level
  place(lat, lon, alt, hdg, speed) {
    const { east, north, up } = enuFrame(lat, lon);
    const h = hdg * Math.PI / 180;
    const fwd = north.clone().multiplyScalar(Math.cos(h)).add(east.clone().multiplyScalar(Math.sin(h))).normalize();
    const right = fwd.clone().cross(up).normalize();
    // body: x right, y up, -z forward
    const m = new THREE.Matrix4().makeBasis(right, up, fwd.clone().negate());
    this.quat.setFromRotationMatrix(m);
    this.pos.copy(up).multiplyScalar(R + alt);
    this.vel.copy(fwd).multiplyScalar(speed);
    this.omega.set(0, 0, 0);
    this.crashed = false;
    this.health = 100;
    this.onGround = false;
    this.cat = null;
    this.holdFpa = null;
    this.ammo = { ...this.spec.weapons };
  }

  axes() {
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    _right.set(1, 0, 0).applyQuaternion(this.quat);
    return { fwd: _fwd, up: _up, right: _right };
  }

  // One frame: `ground(pos)` returns { height, vel?, carrier? } of the surface under pos
  step(dt, ground) {
    if (this.crashed) return;
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) this.substep(h, ground);
    this.updateInfo(ground);
  }

  substep(dt, ground) {
    const s = this.spec, c = this.controls;
    const r = this.pos.length();
    const alt = r - R;
    const air = atmosphere(Math.max(0, alt));
    const up = _u.copy(this.pos).divideScalar(r);
    const g = G0 * (R / r) ** 2;
    const surf = ground(this.pos);

    // Airflow relative to the air mass (the air turns with the Earth, so ECEF velocity is the airspeed)
    const V = this.vel.length();
    const fwd = _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    const bup = _up.set(0, 1, 0).applyQuaternion(this.quat);
    const right = _right.set(1, 0, 0).applyQuaternion(this.quat);
    let alpha = 0, beta = 0;
    const F = _f.set(0, 0, 0);
    let L = 0, CL = 0;
    const M = V / air.a;
    if (V > 0.5) {
      const vf = this.vel.dot(fwd), vu = this.vel.dot(bup), vr = this.vel.dot(right);
      alpha = Math.atan2(-vu, vf);
      beta = Math.atan2(vr, Math.max(1, Math.abs(vf)));
      const q = 0.5 * air.rho * V * V;
      // lift coefficient: linear, then the stall
      const a = alpha, as = s.alphaStall;
      const CLmax = s.CL0 + s.CLa * as;
      if (Math.abs(a) <= as) CL = s.CL0 + s.CLa * a;
      else CL = Math.sign(a) * CLmax * Math.max(0.3, 1 - (Math.abs(a) - as) * 2.6);
      let CD0 = s.CD0;
      if (this.gearDown) CD0 += 0.012;
      if (this.flaps && s.flaps) { CL += 0.55; CD0 += 0.03; }
      // blown lift: the X-57's high-lift propellers wash the wing when the flaps are down
      if (this.flaps && s.highLift) CL += s.highLift * c.throttle;
      if (this.controls.brakes && !this.onGround) CD0 += 0.025; // speed brakes
      // supersonic blunt bodies (the orbiter) pay far more wave drag than a fighter
      const sup = s.superDrag ? 1 + (s.superDrag - 1) * Math.min(1, Math.max(0, (M - 0.9) / 0.4)) : 1;
      const CD = CD0 * waveDrag(M, s.designMach) * sup + s.k * CL * CL + Math.abs(Math.sin(beta)) * 0.3;
      L = q * s.S * CL;
      const vdir = _v.copy(this.vel).divideScalar(V);
      // lift is square to the airflow, in the plane of the wings' normal
      const liftDir = _a.copy(right).cross(vdir).normalize();
      F.addScaledVector(liftDir, L);
      F.addScaledVector(vdir, -q * s.S * CD);
      // sideforce from sideslip
      F.addScaledVector(right, -q * s.S * 0.5 * Math.sin(beta));
      this._q = q;
    } else this._q = 0;

    // Thrust: military power to full throttle at 90%, afterburner above
    const thr = c.throttle;
    const T0 = thr <= 0.9 ? s.thrustMil * (thr / 0.9) : s.thrustMil + (s.thrustAB - s.thrustMil) * ((thr - 0.9) / 0.1);
    const T = this.noThrust ? 0 : T0 * (s.rocket ? 1 : Math.pow(air.rho / RHO0, 0.7)) * s.mach(M);
    F.addScaledVector(fwd, T);
    this.thrustN = T;
    this.afterburner = !this.noThrust && (s.rocket ? thr > 0.05 : thr > 0.9 && s.thrustAB > s.thrustMil);

    // Catapult: a steam stroke to 75 m/s over the deck
    if (this.cat) {
      this.cat.t += dt;
      F.addScaledVector(fwd, s.mass * 30);
      if (this.cat.t > 2.6) this.cat = null;
    }

    // Gravity
    const accel = _a.copy(F).divideScalar(s.mass).addScaledVector(up, -g);
    this.vel.addScaledVector(accel, dt);
    this.loadG = L / (s.mass * g);

    // Fly-by-wire: commanded body rates, with G and alpha limits
    const qf = Math.min(1, Math.max(0.06, (this._q || 0) / s.qRef));
    let pitchCmd = c.pitch * s.rates.pitch * (0.35 + 0.65 * qf);
    const nz = this.loadG;
    // protections: G limit, and an angle-of-attack ceiling just under the stall
    if (pitchCmd > 0 && nz > s.gMax) pitchCmd = Math.min(pitchCmd, -0.15 * (nz - s.gMax));
    const aMax = s.alphaStall * 0.95;
    // (angle of attack only means something with real airflow over the wing)
    if (V > 20) {
      if (pitchCmd > 0 && alpha > aMax * 0.85) pitchCmd *= Math.max(0, (aMax - alpha) / (aMax * 0.15));
      if (alpha > aMax) pitchCmd = Math.min(pitchCmd, -(alpha - aMax) * 3);
    }
    if (pitchCmd < 0 && nz < s.gMin) pitchCmd = 0;
    // Stick centred: the fly-by-wire holds the flight path angle it had when you let go (to 33° of bank)
    const vUp = V > 1 ? this.vel.dot(up) / V : 0;
    const fpa = Math.asin(Math.max(-1, Math.min(1, vUp)));
    const bankUp = right.dot(up);
    if (Math.abs(c.pitch) < 0.05 && !this.onGround && V > 40 && Math.abs(bankUp) < 0.55) {
      if (this.holdFpa === null) this.holdFpa = fpa;
      pitchCmd += Math.max(-0.15, Math.min(0.15, (this.holdFpa - fpa) * 2.2)) * Math.sqrt(1 - bankUp * bankUp);
      // in a banked turn, pull the extra lift that keeps the nose from dropping
      pitchCmd += (Math.abs(bankUp) > 0.05 ? (G0 / V) * (1 / Math.sqrt(1 - bankUp * bankUp) - 1) : 0);
    } else this.holdFpa = null;
    const rollCmd = -c.roll * s.rates.roll * (0.25 + 0.75 * qf);
    // the fin weathervanes the nose into the airflow; rudder adds yaw
    const yawCmd = -c.yaw * s.rates.yaw * (0.3 + 0.7 * qf) + (V > 20 ? -beta * 2.5 * qf : 0);
    const resp = 1 - Math.exp(-dt * 7);
    this.omega.x += (pitchCmd - this.omega.x) * resp;
    this.omega.y += (yawCmd - this.omega.y) * resp;
    this.omega.z += (rollCmd - this.omega.z) * resp;
    // without airflow there is no control authority to hold an attitude: the nose drops into the flight path
    if (V > 5 && qf < 0.2 && !this.onGround) {
      const drop = Math.min(0.6, (0.2 - qf) * 3);
      this.omega.x += (-alpha * drop - this.omega.x * 0.0) * dt * 2;
    }

    // Integrate attitude
    const w = this.omega;
    const ang = w.length() * dt;
    if (ang > 1e-9) {
      _q.setFromAxisAngle(_v.copy(w).normalize(), ang);
      this.quat.multiply(_q).normalize();
    }

    // Move
    this.pos.addScaledVector(this.vel, dt);

    // Ground contact
    const r2 = this.pos.length();
    const up2 = _u.copy(this.pos).divideScalar(r2);
    const floor = R + surf.height + s.gearHeight;
    if (r2 <= floor) {
      const rel = _v.copy(this.vel);
      if (surf.vel) rel.sub(surf.vel);
      const sink = -rel.dot(up2);
      const ax = this.axes();
      const bank = Math.asin(Math.max(-1, Math.min(1, ax.right.dot(up2))));
      const nosePitch = Math.asin(Math.max(-1, Math.min(1, ax.fwd.dot(up2))));
      const limit = s.crashSink * 1.5;
      const ok = this.gearDown && sink < limit && Math.abs(bank) < 0.38 && nosePitch > -0.12 && nosePitch < 0.4 && ax.up.dot(up2) > 0.7;
      if (!ok && (sink > 1.2 || !this.gearDown || ax.up.dot(up2) < 0.3)) {
        this.crash(sink >= limit ? `Hit the ground at ${sink.toFixed(1)} m/s` : !this.gearDown ? 'Landed with the gear up' : 'Touched down at a bad attitude');
        return;
      }
      // firm but survivable: the gear takes it, the airframe pays
      if (!this.onGround && sink > s.crashSink) {
        this.health -= 20 + (sink - s.crashSink) / (limit - s.crashSink) * 40;
        this.hardLanding = sink;
      }
      this.pos.copy(up2).multiplyScalar(floor);
      // remove the sinking, keep rolling along the surface
      rel.addScaledVector(up2, Math.max(0, sink));
      const rollSpeed = rel.length();
      if (rollSpeed > 0.01) {
        let decel = 0.25 + (c.brakes ? 6.5 : 0);
        if (surf.carrier && this.hook && surf.wires) decel = 28; // caught a wire
        const dv = Math.min(rollSpeed, decel * dt);
        rel.multiplyScalar(1 - dv / rollSpeed);
      }
      // the tyres keep it pointing where it's going
      const ax2 = this.axes();
      const side = rel.dot(ax2.right);
      rel.addScaledVector(ax2.right, -side * Math.min(1, dt * 8));
      this.vel.copy(rel);
      if (surf.vel) this.vel.add(surf.vel);
      // keep the wings level and the nose off the ground on the gear
      const bankNow = ax2.right.dot(up2);
      this.omega.z += bankNow * 6 * dt;
      const pitchNow = ax2.fwd.dot(up2);
      if (pitchNow < 0) this.omega.x += -pitchNow * 8 * dt + 0.02;
      // the tail strikes the runway past ~12 degrees of rotation
      const tailStrike = s.tailStrike ?? 0.21;
      if (pitchNow > tailStrike) this.omega.x = Math.min(this.omega.x, -(pitchNow - tailStrike) * 6);
      // nosewheel steering at taxi speeds
      if (rollSpeed < 40) this.omega.y = -c.yaw * 0.5 + (-c.roll * 0.3);
      this.onGround = true;
    } else this.onGround = false;
  }

  crash(reason) {
    this.crashed = true;
    this.crashReason = reason;
    this.vel.set(0, 0, 0);
    this.health = 0;
  }

  catapult() {
    if (this.onGround && !this.cat) this.cat = { t: 0 };
  }

  updateInfo(ground) {
    const i = this.info;
    const geo = fromECEF(this.pos);
    i.lat = geo.lat; i.lon = geo.lon; i.alt = geo.h;
    i.agl = geo.h - ground(this.pos).height - this.spec.gearHeight;
    const air = atmosphere(Math.max(0, geo.h));
    const V = this.vel.length();
    i.tas = V;
    i.ias = V * Math.sqrt(air.rho / RHO0);
    i.mach = V / air.a;
    i.g = this.loadG || 1;
    const { east, north, up } = enuFrame(geo.lat, geo.lon);
    const ax = this.axes();
    i.heading = ((Math.atan2(ax.fwd.dot(east), ax.fwd.dot(north)) * 180 / Math.PI) + 360) % 360;
    i.pitch = Math.asin(Math.max(-1, Math.min(1, ax.fwd.dot(up)))) * 180 / Math.PI;
    i.roll = Math.atan2(ax.right.dot(up), ax.up.dot(up)) * -180 / Math.PI;
    i.vs = this.vel.dot(up);
    i.fpa = V > 1 ? Math.asin(Math.max(-1, Math.min(1, i.vs / V))) * 180 / Math.PI : 0;
    const vf = this.vel.dot(ax.fwd), vu = this.vel.dot(ax.up);
    i.alpha = V > 1 ? Math.atan2(-vu, vf) * 180 / Math.PI : 0;
    i.track = ((Math.atan2(this.vel.dot(east), this.vel.dot(north)) * 180 / Math.PI) + 360) % 360;
    i.thrust = this.thrustN || 0;
  }
}
