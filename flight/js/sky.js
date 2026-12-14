// The sky is drawn at the far plane after opaque terrain. Its atmospheric limb
// follows the tangent to the actual globe, including at orbital altitudes.
import * as THREE from 'three';
import { R } from './geo.js';
import { atmosphereGLSL, atmosphereUniforms } from './scenery.js';

export class Sky {
  constructor(scene) {
    this.uniforms = atmosphereUniforms(scene);
    this.sunDir = this.uniforms.uSun.value;
    this.scene = scene;
    this.setWeather('scattered');
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = position;
            vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
            gl_Position = p.xyww;
          }`,
        fragmentShader: `
          ${atmosphereGLSL}
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            float sine = dot(d, uUp);
            float dip = sqrt(max(0., 1. - pow(radius / (radius + uAlt), 2.)));
            float horizon = max(0.,sine + dip);
            float sun = dot(uSun, uUp);
            float mu = max(dot(d, uSun), 0.);
            float day = daylight(sun);
            float space = smoothstep(11000., 69000., uAlt);
            float atmosphere = exp(-max(uAlt,0.) / 15100.);
            float dawn = exp(-abs(sun)*8.);
            vec3 zenith = mix(vec3(.008,.017,.04),
                mix(vec3(.028,.165,.472),vec3(.205,.25,.325),storm()), day);
            vec3 sky = horizonColor(sun,mu);
            float falloff = pow(clamp(horizon,0.,1.),.64);
            sky = mix(sky, zenith, 1. - exp(-3.85*falloff));
            sky += vec3(.16,.033,.044)*dawn * exp(-abs(horizon-.095)*17.);
            sky *= atmosphere;
            // Tangent height is measured at the closest approach of the ray.
            float tangent = (radius + uAlt) * sqrt(max(0.,1.-min(0.,sine)*min(0.,sine))) - radius;
            vec3 nearUp = normalize(uUp - min(0.,sine)*d);
            float limbDay = daylight(dot(uSun,nearUp));
            vec3 limb = vec3(.035,.255,1.) * exp(-max(tangent,0.) / 15400.)
                      + vec3(.51,.6,.61) * exp(-max(tangent,0.) / 4300.);
            sky += limb * limbDay * (1.-atmosphere);
            vec3 stars = d * 615.;
            vec3 grid = floor(stars);
            float random = fract(sin(dot(grid,vec3(12.9898,78.233,45.164))) * 43758.5453);
            float spark = step(.9965,random) * exp(-7.*dot(fract(stars)-.5,fract(stars)-.5));
            sky += vec3(.7,.84,1.) * spark * max(space, uNight);
            float glow = (.18 * pow(mu,7.) + .46*pow(mu,68.) + 1.35*pow(mu,730.))
              * (1.-storm()*.9) * atmosphere * day;
            float disc = smoothstep(.99994,.999984,mu);
            sky += sunlight(sun) * (glow + disc*24.);
            float highCloud = rayShell((radius+uAlt)*sine, 10300., 1.);
            if (uWeather > .1 && uAlt < 10100. && highCloud > 0.) {
              vec2 cr = wind(d * highCloud) / vec2(96500.,33000.);
              float n = texture2D(uNoise,cr).r;
              float wisps = texture2D(uNoise, cr*vec2(2.,5.7) + .5*n).r;
              float cover = smoothstep(.55,.94,n+.27*(wisps-.5)) * .41;
              sky = mix(sky, vec3(.33,.45,.65)*day + sunlight(sun)*day,
                     cover * smoothstep(.02,.22,horizon) * smoothstep(0.,1000.,10100.-uAlt));
            }
            vec3 col = clouds(sky,d,1.e8);
            gl_FragColor = vec4(col, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            gl_FragColor.rgb += (fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))))-.5)/255.;
          }`
      })
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 1000;
    this.dome.name = 'SkyDome';
    scene.add(this.dome);
    this.sun = new THREE.DirectionalLight(0xfff3e6, 3.2);
    this.sun.name = 'Sun';
    this.hemi = new THREE.HemisphereLight(0xc3dbff, 0x9c917f, 1.1);
    scene.add(this.sun, this.sun.target, this.hemi);
    this.fog = new THREE.FogExp2(0xbfd2e6, 0.00002);
    scene.fog = this.fog;
    this.reflection = scene.environmentIntensity;
  }

  setWeather(mode) {
    this.weather = ['clear','scattered','overcast'].includes(mode) ? mode : 'scattered';
    this.uniforms.uWeather.value = this.weather === 'overcast' ? 1 : this.weather === 'clear' ? 0 : .5;
  }

  setTime(utcHours) {
    const a = (utcHours - 12) / 24 * Math.PI * 2;
    this.sunDir.set(Math.cos(a), .25, Math.sin(a)).normalize();
  }

  update(camECEF, camera) {
    const u = this.uniforms;
    const up = u.uUp.value.copy(camECEF).normalize();
    const alt = camECEF.length() - R;
    const lon = Math.atan2(-up.z,up.x);
    const lat = Math.asin(up.y);
    u.uEast.value.set(-Math.sin(lon), 0, -Math.cos(lon));
    u.uNorth.value.crossVectors(up,u.uEast.value);
    // Integrate camera travel in the local tangent plane to avoid the
    // longitude convergence term sliding textures during northbound flight.
    if (!this.lastCam || this.lastCam.distanceTo(camECEF) > 50000) {
      u.uOffset.value.set(R*lon*Math.cos(lat),R*lat);
      this.lastCam = camECEF.clone();
    } else {
      const step = this.lastCam.subVectors(camECEF,this.lastCam);
      u.uOffset.value.x += step.dot(u.uEast.value);
      u.uOffset.value.y += step.dot(u.uNorth.value);
      this.lastCam.copy(camECEF);
    }
    u.uAlt.value = alt;
    u.uWind.value = performance.now() * .001;
    const sunElev = this.sunDir.dot(up);
    const smooth = THREE.MathUtils.smoothstep;
    const day = smooth(sunElev, -.135, .095);
    const cloudy = this.weather === 'overcast' ? 1 - smooth(alt,950,2450) : 0;
    u.uNight.value = 1 - day;
    this.dome.position.copy(camera.position);
    this.sun.position.copy(this.sunDir).multiplyScalar(1000);
    this.sun.intensity = 3.42 * smooth(sunElev, -.045,.21) * (1.-.82*cloudy) + .045;
    const warm = 1 - smooth(sunElev, .02,.37);
    this.sun.color.setRGB(1, .966-warm*.46, .894-warm*.73);
    this.hemi.intensity = .24 + (1.13+.27*cloudy)*day;
    this.hemi.position.copy(up);
    this.scene.environmentIntensity = this.reflection * (.17+.83*day);
    const thin = Math.exp(-Math.max(0,alt)/7900);
    this.fog.density = (.000034 + .000052*cloudy)*thin + 1e-9;
    const low = Math.exp(-Math.abs(sunElev)*7);
    this.fog.color.setRGB(.52+low*.4, .75-low*.28, 1.06-low*.71).multiplyScalar(.012+.988*day);
  }
}
