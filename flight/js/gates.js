import * as T from 'three';
import { destination, toECEF } from './geo.js';

// Ring markers stay fixed in the terrain's reference frame, independent of the chase camera.
export class Course {
  constructor(scene) {
    this.group = new T.Group();
    scene.add(this.group);
    const marker = new T.TorusGeometry(1,.014,8,96);
    const marks = new T.BufferGeometry();
    const p = [];
    for (let i=0;i<24;i++) {
      const a=i*Math.PI/12;
      for (const r of [1.02,i%6===0?1.15:1.07]) p.push(r*Math.cos(a),r*Math.sin(a),0);
    }
    marks.setAttribute('position',new T.Float32BufferAttribute(p,3));
    for (let i=0;i<3;i++) {
      const color = i ? 0xffe6b5 : 0xff6c25;
      const mat = new T.MeshBasicMaterial({color, transparent:true, depthWrite:false, opacity:[1,.56,.26][i], toneMapped:false, fog:false});
      const ring = new T.Mesh(marker,mat);
      ring.add(new T.LineSegments(marks,new T.LineBasicMaterial({color:0xffffff,transparent:true,opacity:mat.opacity,toneMapped:false,fog:false})));
      this.group.add(ring);
    }
  }

  update(runner,origin) {
    this.group.visible=!!runner.mission?.circuit;
    if(!this.group.visible)return;
    const next=runner.current()?.wp??Infinity;
    this.group.children.forEach((ring,i)=>{
      const gate=runner.waypoints[next+i];
      ring.visible=!!gate;
      if(!gate)return;
      ring.scale.setScalar(gate.radius);
      ring.position.copy(gate.pos).sub(origin);
      const ahead=destination(gate.lat,gate.lon,gate.hdg,100);
      ring.up.copy(gate.pos).normalize();
      ring.lookAt(toECEF(ahead.lat,ahead.lon,gate.alt).sub(origin));
    });
  }
}
