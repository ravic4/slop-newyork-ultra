// Sky, sun and atmosphere. The sky dome follows the camera and shades each direction by its height above the local
// horizon and its angle to the sun (a cheap stand-in for Rayleigh and Mie scattering): deep blue overhead, pale at the
// horizon, a warm glow round the sun, and black space as the air thins with altitude. From orbit a fresnel shell
// gives the planet its thin blue limb. Fog carries the haze down to the ground and fades with altitude.

import * as THREE from 'three';
import { R } from './geo.js';

export class Sky {
  constructor(scene) {
    this.sunDir = new THREE.Vector3(0.5, 0.6, -0.3).normalize(); // ECEF direction to the sun
    this.uniforms = {
      uSun: { value: this.sunDir },
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uAlt: { value: 0 },
      uNight: { value: 0 }
    };
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
            gl_Position = p.xyww;
          }`,
        fragmentShader: `
          uniform vec3 uSun; uniform vec3 uUp; uniform float uAlt; uniform float uNight;
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            float space = smoothstep(12000.0, 90000.0, uAlt);       // air thins out
            // the horizon dips below level as you climb
            float dip = sqrt(max(0.0, 1.0 - pow(6371000.0 / (6371000.0 + uAlt), 2.0)));
            float elev = dot(d, uUp) + dip;
            float sunElev = dot(uSun, uUp);
            float day = smoothstep(-0.18, 0.12, sunElev);
            float mu = max(dot(d, uSun), 0.0);
            vec3 zenith = mix(vec3(0.10, 0.28, 0.62), vec3(0.0, 0.01, 0.04), space);
            vec3 horizon = mix(vec3(0.72, 0.82, 0.93), vec3(0.18, 0.36, 0.66), space);
            // low sun: warm horizon
            float low = 1.0 - smoothstep(0.0, 0.35, abs(sunElev));
            horizon = mix(horizon, vec3(0.98, 0.62, 0.36), low * 0.65 * (1.0 - space));
            float t = pow(clamp(elev, 0.0, 1.0), 0.45);
            vec3 col = mix(horizon, zenith, t);
            // below the horizon: the haze over the ground
            col = mix(col, horizon * 0.82, smoothstep(0.0, -0.08, elev) * (1.0 - space));
            col *= day;
            col += vec3(1.0, 0.82, 0.6) * pow(mu, 8.0) * 0.35 * day * (1.0 - space * 0.7);   // glow round the sun
            col += vec3(1.0, 0.96, 0.88) * smoothstep(0.9995, 0.99985, mu) * 30.0;           // the disk
            // stars at night and in space
            vec3 sd = floor(d * 420.0);
            float star = step(0.9985, fract(sin(dot(sd, vec3(12.9898, 78.233, 45.164))) * 43758.5453));
            col += vec3(star) * max(uNight, space) * (1.0 - day * (1.0 - space));
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
      })
    );
    dome.frustumCulled = false;
    dome.renderOrder = -1000;
    dome.name = 'SkyDome';
    this.dome = dome;
    scene.add(dome);

    // The blue limb seen from high up
    const limb = new THREE.Mesh(
      new THREE.SphereGeometry(R + 60000, 128, 64),
      new THREE.ShaderMaterial({
        uniforms: { uSun: this.uniforms.uSun, uCam: { value: new THREE.Vector3() } },
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        vertexShader: `
          varying vec3 vN; varying vec3 vW;
          #include <common>
          #include <logdepthbuf_pars_vertex>
          void main() {
            vN = normalize(position);
            vec4 w = modelMatrix * vec4(position, 1.0);
            vW = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: `
          uniform vec3 uSun;
          varying vec3 vN; varying vec3 vW;
          #include <logdepthbuf_pars_fragment>
          void main() {
            #include <logdepthbuf_fragment>
            vec3 view = normalize(-vW);
            float rim = pow(1.0 - abs(dot(view, vN)), 3.0);
            float lit = smoothstep(-0.3, 0.4, dot(vN, uSun));
            gl_FragColor = vec4(vec3(0.3, 0.55, 1.0) * rim * lit * 1.4, rim);
          }`
      })
    );
    limb.frustumCulled = false;
    limb.name = 'AtmosphereLimb';
    this.limb = limb;
    scene.add(limb);

    this.sun = new THREE.DirectionalLight(0xfff3e6, 3.2);
    this.sun.name = 'Sun';
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xa8c8ff, 0x50483c, 0.9);
    scene.add(this.hemi);

    this.fog = new THREE.FogExp2(0xbfd2e6, 0.00002);
    scene.fog = this.fog;
  }

  // Sun position from UTC hours: rotates the sun round the Earth's axis (no seasons: an equinox)
  setTime(utcHours) {
    const a = ((utcHours - 12) / 24) * Math.PI * 2;
    // at 12:00 UTC the sun is over 0° longitude (ECEF +x); it moves west
    this.sunDir.set(Math.cos(-a), 0.25, -Math.sin(-a)).normalize();
  }

  update(camECEF, camera) {
    const up = camECEF.clone().normalize();
    const alt = camECEF.length() - R;
    this.uniforms.uUp.value.copy(up);
    this.uniforms.uAlt.value = alt;
    const sunElev = this.sunDir.dot(up);
    const day = THREE.MathUtils.smoothstep(sunElev, -0.15, 0.1);
    this.uniforms.uNight.value = 1 - day;
    this.dome.position.copy(camera.position);
    this.limb.position.copy(camECEF).negate();
    this.limb.visible = alt > 20000;
    // light
    this.sun.position.copy(this.sunDir).multiplyScalar(1000);
    this.sun.target.position.set(0, 0, 0);
    this.sun.intensity = 3.2 * THREE.MathUtils.smoothstep(sunElev, -0.08, 0.12) + 0.04;
    const warm = 1 - THREE.MathUtils.smoothstep(sunElev, 0.02, 0.35);
    this.sun.color.setRGB(1, 0.95 - warm * 0.3, 0.9 - warm * 0.5);
    this.hemi.intensity = 0.15 + 0.85 * day;
    this.hemi.position.copy(up);
    // haze: thick at sea level, gone by the stratosphere
    const thin = Math.exp(-Math.max(0, alt) / 7500);
    this.fog.density = 0.000045 * thin * (0.4 + 0.6 * day) + 1e-9;
    const low = 1 - THREE.MathUtils.smoothstep(Math.abs(sunElev), 0, 0.35);
    this.fog.color.setRGB(0.66 + low * 0.2, 0.76 - low * 0.05, 0.88 - low * 0.25).multiplyScalar(0.12 + 0.88 * day);
  }
}
