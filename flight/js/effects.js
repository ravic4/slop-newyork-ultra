// Particles for fire, smoke, flares, tracers and explosions: one instanced draw of camera-facing quads, each with its
// own colour, opacity and size, positioned in ECEF and drawn relative to the floating origin. Plus fireball flashes.

import * as THREE from 'three';

const MAX = 6000;

export class Effects {
  constructor(scene) {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.color = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    this.color.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aColor', this.color);
    const mk = (blending) => new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending,
      vertexShader: `
        attribute vec4 aColor;
        varying vec4 vColor; varying vec2 vUv;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vColor = aColor; vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `
        varying vec4 vColor; varying vec2 vUv;
        #include <logdepthbuf_pars_fragment>
        void main() {
          #include <logdepthbuf_fragment>
          float r = length(vUv - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.0, r);
          a *= a;
          gl_FragColor = vec4(vColor.rgb, vColor.a * a);
        }`
    });
    // two layers: glowing (additive) and smoke (alpha-blended)
    this.glow = new THREE.InstancedMesh(geo, mk(THREE.AdditiveBlending), MAX);
    this.smoke = new THREE.InstancedMesh(geo.clone(), mk(THREE.NormalBlending), MAX);
    this.smokeColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    this.smokeColor.setUsage(THREE.DynamicDrawUsage);
    this.smoke.geometry.setAttribute('aColor', this.smokeColor);
    for (const m of [this.glow, this.smoke]) {
      m.frustumCulled = false;
      m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(m);
    }
    this.smoke.renderOrder = 5;
    this.glow.renderOrder = 6;
    this.parts = [];
    this.dummy = new THREE.Object3D();
    this.tmp = new THREE.Vector3();
  }

  // kind: 'glow' (additive) or 'smoke'. rgb 0..1, size grows from s0 to s1 over life seconds
  add(pos, vel, { kind = 'smoke', rgb = [0.4, 0.4, 0.4], alpha = 0.6, s0 = 1, s1 = 4, life = 2, drag = 0.6, rise = 0, fadeIn = 0.1 } = {}) {
    if (this.parts.length >= MAX * 2 - 4) return;
    this.parts.push({ p: pos.clone(), v: vel ? vel.clone() : new THREE.Vector3(), kind, rgb, alpha, s0, s1, life, age: 0, drag, rise, fadeIn });
  }

  explosion(pos, size = 1, up = null) {
    const u = up || pos.clone().normalize();
    for (let i = 0; i < 14 * size; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      this.add(pos, dir.multiplyScalar(6 + Math.random() * 18 * size), { kind: 'glow', rgb: [1, 0.55 + Math.random() * 0.3, 0.15], alpha: 1, s0: 4 * size, s1: 14 * size, life: 0.6 + Math.random() * 0.5, drag: 2.5 });
    }
    for (let i = 0; i < 16 * size; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize();
      const shade = 0.12 + Math.random() * 0.15;
      this.add(pos, dir.multiplyScalar(3 + Math.random() * 9 * size).addScaledVector(u, 2), { kind: 'smoke', rgb: [shade, shade, shade], alpha: 0.75, s0: 6 * size, s1: 30 * size, life: 5 + Math.random() * 5, drag: 0.8, rise: 2.5 });
    }
    this.add(pos, null, { kind: 'glow', rgb: [1, 0.9, 0.7], alpha: 1, s0: 20 * size, s1: 45 * size, life: 0.25, drag: 0 });
  }

  update(dt, origin, camera) {
    const { dummy, tmp } = this;
    let g = 0, s = 0;
    const gc = this.color.array, sc = this.smokeColor.array;
    let w = 0;
    for (let i = 0; i < this.parts.length; i++) {
      const q = this.parts[i];
      q.age += dt;
      if (q.age >= q.life) continue;
      q.v.multiplyScalar(Math.max(0, 1 - q.drag * dt));
      if (q.rise) q.v.addScaledVector(tmp.copy(q.p).normalize(), q.rise * dt);
      q.p.addScaledVector(q.v, dt);
      const t = q.age / q.life;
      const size = q.s0 + (q.s1 - q.s0) * Math.sqrt(t);
      const a = q.alpha * Math.min(1, q.age / Math.max(0.001, q.fadeIn * q.life)) * (1 - t) ** 1.4;
      dummy.position.copy(q.p).sub(origin);
      dummy.quaternion.copy(camera.quaternion);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      if (q.kind === 'glow') {
        if (g < MAX) { this.glow.setMatrixAt(g, dummy.matrix); gc.set([q.rgb[0], q.rgb[1], q.rgb[2], a], g * 4); g++; }
      } else if (s < MAX) {
        this.smoke.setMatrixAt(s, dummy.matrix); sc.set([q.rgb[0], q.rgb[1], q.rgb[2], a], s * 4); s++;
      }
      this.parts[w++] = q;
    }
    this.parts.length = w;
    this.glow.count = g;
    this.smoke.count = s;
    this.glow.instanceMatrix.needsUpdate = true;
    this.smoke.instanceMatrix.needsUpdate = true;
    this.color.needsUpdate = true;
    this.smokeColor.needsUpdate = true;
  }
}
