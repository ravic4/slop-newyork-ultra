// The same aircraft meshes fly in the simulator and on the selection screen.
// A separate scene avoids streaming the planet or advancing a sortie in the hangar.
import * as T from 'three';
import { AIRCRAFT } from './flight.js';
import { AIRCRAFT_MODELS, animateAircraft } from './aircraft3d.js';

export const fleet = {
  kestrel:    ['Multirole fighter', 'Single-engine stealth jet', 15.4],
  nightglass: ['Reconnaissance', 'High-altitude research jet', 33],
  halcyon:    ['Hypersonic', 'Experimental high-speed aircraft', 25],
  umbra:      ['Flying wing', 'Low-observable heavy aircraft', 45],
  atlas:      ['Commercial', 'Four-engine wide-body airliner', 81],
  x57:        ['Electric', 'Experimental electric aircraft', 12],
  shuttle:    ['Orbital', 'Reusable spaceplane', 37]
};

export class Hangar {
  constructor(canvas, environment) {
    this.models = new Map();
    this.scene = new T.Scene();
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.86;
    const key = new T.DirectionalLight(0xffe2bb, 3.2);
    key.position.set(-3, 6, 6);
    const edge = new T.DirectionalLight(0xffc48b, 3.3);
    edge.position.set(5, 1, 6);
    const fill = new T.DirectionalLight(0xcde3ff, 1.1);
    fill.position.set(-6, 3, -5);
    this.scene.add(key, edge, fill, new T.HemisphereLight(0xd9ebff, 0x646675, 1.15));
    this.camera = new T.PerspectiveCamera(28, 1, 0.1, 1500);
    this.reset();
    this.active = true;
    this.inspection = false;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    canvas.addEventListener('pointerdown', e => {
      if (!this.active) return;
      this.drag = [e.clientX, e.clientY];
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!this.drag || !this.active) return;
      this.yaw -= (e.clientX - this.drag[0]) * .009;
      this.pitch = T.MathUtils.clamp(this.pitch + (e.clientY - this.drag[1]) * .007, -1.44, 1.44);
      this.drag = [e.clientX, e.clientY];
    });
    canvas.addEventListener('lostpointercapture', () => { this.drag = null; });
    canvas.addEventListener('wheel', e => {
      if (!this.active || !this.inspection) return;
      e.preventDefault();
      this.zoom = T.MathUtils.clamp(this.zoom * Math.exp(.001 * e.deltaY), .45, 2);
    }, {passive:false});
  }

  reset() {
    this.yaw = .916;
    this.pitch = .385;
    this.zoom = 1;
    this.gear = false;
    this.drag = null;
  }

  aircraft(id) {
    if (!this.models.has(id)) {
      const model = AIRCRAFT_MODELS[AIRCRAFT[id].model]();
      this.models.set(id, model);
    }
    return this.models.get(id);
  }

  select(id) {
    if (this.model) this.scene.remove(this.model);
    this.reset();
    this.id = id;this.drawn=0;
    this.model = this.aircraft(id);
    this.scene.add(this.model);
  }

  render(renderer, t) {
    const { camera, model, inspection, id } = this;
    const aspect = innerWidth / innerHeight;
    const portrait = innerWidth <= 720 && aspect < 1;
    const phase = this.reduced || this.drag || inspection ? 0 : Math.sin(t * .38);
    const yaw = this.yaw + phase * .033;
    const pitch = this.pitch + phase * .012;
    const w = fleet[id][2];
    const fit = inspection ? .8 : portrait ? .94 : .615;
    // Fix the horizontal field of view when the viewport changes shape.
    const size = Math.max(w / fit, w * aspect * (inspection ? .57 : portrait ? .82 : .72));
    const distance = size * this.zoom / .51;
    camera.fov = 2 * Math.atan(.255 / aspect) * 180 / Math.PI;
    camera.aspect = aspect;
    camera.position.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance);
    camera.lookAt(0, 0, 0);
    const x = inspection || portrait ? .5 : .661;
    const y = inspection ? .5 : portrait ? .555 : .454;
    camera.setViewOffset(innerWidth, innerHeight, (.5 - x) * innerWidth, (.5 - y) * innerHeight, innerWidth, innerHeight);
    model.position.set(0, 0, 0);
    model.rotation.set(0, 0, inspection ? 0 : -.018 + phase * .017);
    model.visible = true;
    if (model.userData.gear) model.userData.gear.visible = this.gear;
    animateAircraft(model, { throttle: .47, gearDown: this.gear }, t);
    renderer.render(this.scene, camera);
  }
}
