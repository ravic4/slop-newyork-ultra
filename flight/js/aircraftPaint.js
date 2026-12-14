// Paint masks are generated once in local airframe coordinates. Positive texture
// U runs aft. A belly seam allows uninterrupted lettering across either side.
import * as THREE from 'three';

const textures = new Map();
const ink = '#182435', flame = '#ff6224', white = '#edf2f6', blue = '#113778', gold = '#ffb328';

function paint(key, width, height, draw, roughness = .46, metalness = .24) {
  if (!textures.has(key)) {
    const canvas = document.createElement('canvas');
    // Preserve hero and airline lettering resolution while keeping the shared
    // fleet atlas small enough for integrated graphics and mobile devices.
    const scale = key.startsWith('viper') || key.endsWith('fin') ? .5 :
      key === 'nightglass' || key === 'halcyon' ? .75 : 1;
    canvas.width = width*scale; canvas.height = height*scale;
    const c = canvas.getContext('2d');
    c.scale(scale,scale);
    draw(c);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = false;
    map.anisotropy = 8;
    textures.set(key, map);
  }
  return new THREE.MeshStandardMaterial({ map: textures.get(key), roughness, metalness });
}
function box(c, color, ...args) {
  c.fillStyle = color;
  c.fillRect(...args);
}
function path(c, color, pts, line = 0) {
  c.beginPath();
  for (const [x,y] of pts) c.lineTo(x,y);
  if (!line) {
    c.fillStyle = color;
    c.fill();
  } else {
    c.strokeStyle = color;
    c.lineWidth = line;
    c.stroke();
  }
}
function text(c, color, str, x, y, h, w, italic = false) {
  c.fillStyle = color;
  c.font = (italic ? 'italic ' : '') + '900 ' + h + 'px Arial, sans-serif';
  c.fillText(str, x, y, w);
}
function badge(c, x, y, size, color, accent) {
  c.save();
  c.translate(x,y);
  c.scale(size/100,size/100);
  path(c,color,[[0,77],[18,46],[99,4],[58,44]]);
  path(c,color,[[8,85],[64,48],[48,73]]);
  path(c,accent,[[15,91],[46,80],[35,93]]);
  c.restore();
}
function panels(c,w,h,n,m) {
  let seed = 79;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const seam = '#0f182657';
  for (let j = 0; j < m; j++) {
    const y = j*h/m;
    for (let i = 0; i < n; i++) {
      const x = (i-(j%3===0 ? .42 : 0))*w/n;
      box(c,rand()>.45?'#0615250a':'#fffffa08',x,y,w/n,h/m);
      box(c,seam,x,y,1.4,h/m);
      for (let k = 6; k < h/m; k += 10) box(c,seam,x+4,y+k,1.8,1.8);
      if (rand() > .7) {
        const a = x+13, b = y+12;
        c.beginPath(); c.roundRect(a,b,36,22,4);
        c.lineWidth = 1.6; c.strokeStyle = seam; c.stroke();
        box(c,seam,a+25,b+4,6,4);
        for (let l=0;l<3;l++) box(c,seam,a,b+27+l*3,24-l*4,1.5);
      }
    }
    box(c,seam,0,y,w,1.4);
  }
  for (let i=0;i<1400;i++) {
    const x = rand()*w, y = rand()*h;
    const grad = c.createLinearGradient(x,y,x+130,y);
    grad.addColorStop(0,'#0c0f1a09'); grad.addColorStop(1,'#0c0f1a00');
    box(c,grad,x,y,130,rand()*6);
  }
}

const styles = {
  kestrel: ['#99a8b6', '#546475', flame, 'K', '027'],
  viper: ['#7b8894','#47505b','#f53829','V','092'],
  nightglass: ['#292f39', '#14171f','#ef9547','NG','113'],
  halcyon: ['#4a535f','#202731','#4fdeda','H','006'],
  umbra: ['#484e5a','#292d37','#bdc4ce','U','045'],
  atlas: [white, blue, gold,'','']
};

export function bodyPaint(geo, id) {
  const uv = geo.attributes.uv, p = geo.attributes.position;
  geo.computeBoundingBox();
  const { min,max } = geo.boundingBox;
  // Work from the polar angle, then unwrap adjacent rows at the belly.
  for(let i=0;i<uv.count;i++) {
    uv.setXY(i,(p.getZ(i)-min.z)/(max.z-min.z),uv.getY(i)+.25);
  }
  const mat = id === 'atlas' ? airliner() : paint(id,2048,1024,c => {
    const [base, dark, accent, letters, num] = styles[id];
    box(c,base,0,0,2048,1024);
    for(const side of [1,-1]) {
      c.save();
      c.translate(0,512);
      c.scale(1,side);
      path(c,dark,[[0,0],[2048,0],[2048,220],[1710,107],[1320,180],[1400,140],[920,110],[750,173],[350,167],[120,64]]);
      path(c,ink,[[0,0],[480,125],[730,124],[1000,27],[1660,10],[1610,0]]);
      path(c,accent,[[365,175],[748,178],[891,126],[754,188]]);
      path(c,'#0914243a',[[0,315],[860,357],[1710,310],[2048,375],[2048,512],[0,512]]);
      c.restore();
    }
    panels(c,2048,1024,18,10);
    box(c,dark,0,0,235,1024);
    box(c,ink,235,0,4,1024);
    box(c,ink,1976,0,72,1024);
    for (const side of [1,-1]) {
      c.save();
      c.translate(side>0?0:2048,512+side*240);
      c.scale(side,side);
      const at=(x,w)=>side>0?x:2048-x-w;
      if(id==='halcyon') c.translate(0,-128);
      const stencil = id==='kestrel'||id==='viper'?ink:'#b5bbbe';
      text(c,stencil,num,at(375,89),14,51,89);
      text(c,stencil,'EXPERIMENTAL',at(375,85),28,11,85);
      const marker=at(526,32);
      path(c,flame,[[marker,-42],[marker+32,-42],[marker+16,-18],[marker,-42]],4);
      box(c,'#ffc44c',at(573,48),-19,48,12);
      text(c,ink,'RESCUE',at(576,42),-9,10,42);
      for (let j=0;j<5;j++) box(c,ink,at(575,34),-3+j*3,34,1.5);
      if(id!=='halcyon') {
        text(c,stencil,letters+'–'+num,at(1480,111),23,38,111);
        text(c,stencil,'FLIGHT TEST',at(1480,110),-8,18,110);
      }
      c.restore();
      for(let j=0;j<9;j++) {
        const x = 1234+j*9, y=512+side*61;
        path(c,'#081320bd',[[x,y],[x+6,y],[x+17,y+side*26],[x+11,y+side*26]]);
      }
      path(c,'#d1d7df87',[[971,512+side*83],[1316,512+side*83],[1534,512+side*46]],2);
    }
  });
  mat.map.wrapT = THREE.RepeatWrapping;
  return mat;
}

// Each wing and all its moving panels share one continuous wrap. Tail lettering
// is reversed on the starboard fin before mirroring, so it reads on both sides.
export function foilPaint(w, id, vertical=false) {
  const [base,dark,accent,letters,num] = styles[id];
  const all = [w.geo,...w.surfaces.map(s=>s.geo)];
  let min=Infinity,max=-Infinity,root=Infinity,tip=-Infinity;
  function each(fn) {
    for(const geo of all) {
      const {position:p,uv} = geo.attributes;
      for(let i=0;i<p.count;i++)
        fn(p.getZ(i), vertical?p.getY(i):Math.abs(p.getX(i)), vertical?geo.attributes.normal.getX(i):p.getX(i),uv,i);
    }
  }
  each((z,y)=>{ min=Math.min(min,z); max=Math.max(max,z); root=Math.min(root,y); tip=Math.max(tip,y); });
  const count = vertical && id !== 'atlas' ? 2 : 1;
  each((z,y,x,uv,i)=>{
    const u=(z-min)/(max-min)*.992+.004;
    uv.setXY(i,(u+(count===2 && x>0 ? 1 : 0))/count,(tip-y)/(tip-root));
  });
  return paint(id+(vertical?'fin':'wing'),1024*count,1024,c=>{
    for (let side=0;side<count;side++) {
      c.save(); c.translate(1024*side,0);
      c.beginPath(); c.rect(0,0,1024,1024); c.clip();
      box(c,base,0,0,1024,1024);
      if (vertical) {
        box(c,id==='atlas'?blue:ink,0,0,1024,1024);
        if(id==='atlas') {
          path(c,'#20519c',[[0,1024],[1024,250],[1024,530]]);
          path(c,gold,[[200,1024],[1024,650],[1024,720]]);
          badge(c,415,175,570,white,gold);
        } else {
          path(c,dark,[[0,1024],[1024,0],[1024,1024]]);
          path(c,base,[[0,1024],[950,729],[1024,1024]]);
          box(c,accent,0,0,1024,52);
          box(c,accent,0,66,1024,7);
          if(id==='viper') {
            path(c,accent,[[513,364],[531,260],[843,113],[592,423]]);
            path(c,white,[[588,292],[719,215],[577,338]]);
          } else badge(c,494,123,335,white,accent);
          const reverse = side ? -1 : 1;
          c.save(); c.translate(500+side*220,526); c.scale(reverse,1);
          text(c,white,letters+' '+num,0,0,78,220);
          text(c,white,'FLIGHT TEST',0,38,28,201);
          c.restore();
          box(c,accent,502,589,113,10);
        }
      } else {
        const start = {kestrel:644,nightglass:831,atlas:905,umbra:925}[id]||655;
        path(c,id==='atlas'?'#bbc4cc':dark,[[0,1024],[start,0],[start+60,0],[83,1024]]);
        if(id!=='atlas') {
          path(c,dark,[[173,1024],[start+140,161],[554,712],[709,534],[487,1024]]);
          path(c,ink,[[0,0],[1024,0],[1024,142],[613,82],[0,82]]);
          box(c,accent,0,44,1024,23);
          box(c,accent,0,79,1024,5);
          if(id==='umbra') {
            c.save();
            c.translate(627,423); c.scale(.71,.71);
            badge(c,-56,-61,122,'#87909b',white);
            c.restore();
            path(c,'#bfc6d1aa',[[320,891],[541,586],[674,586],[669,891],[320,891]],2);
            for(let i=0;i<8;i++) box(c,'#131927',521+i*6,787,2,32);
          }
          if(id==='nightglass') path(c,'#e78540a1',[[67,1020],[843,42],[873,42],[859,975]],3);
          if(id==='viper') {
            path(c,'#bf2924',[[667,356],[708,285],[744,356],[706,412]]);
            path(c,'#ede3d7',[[686,356],[708,319],[727,356]],5);
          }
          if(id==='kestrel') {
            c.save(); c.translate(704,307); c.scale(1,1.31);
            c.strokeStyle=ink; c.lineWidth=7;
            c.beginPath(); c.arc(0,0,78,0,Math.PI*2); c.stroke();
            badge(c,-63,-59,119,ink,accent);
            c.restore();
            path(c,'#f5f8ff9e',[[297,1010],[652,500],[791,500],[777,930]],3);
            for (let i=0;i<6;i++) text(c,ink,'NO STEP',842-i*12,193+i*131,13,64);
          }
        } else {
          path(c,'#dce2e7',[[250,1024],[933,55],[974,77],[600,1024]]);
          path(c,'#5d6572',[[292,960],[863,204],[902,204],[593,960],[292,960]],2.2);
        }
      }
      c.globalAlpha = id==='atlas' ? .58 : 1;
      panels(c,1024,1024,7,8);
      c.restore();
    }
  });
}

function airliner(){
  return paint('atlas',4096,1024,c=>{
    box(c,'#f8fbff',0,0,4096,1024);
    c.globalAlpha=.18;
    panels(c,4096,1024,31,8);
    c.globalAlpha=1;
    for(const side of [1,-1]) {
      c.save(); c.translate(0,512); c.scale(1,side);
      for (const [y,col] of [[24,blue],[42,gold],[48,'#bbc6d1']]) {
        c.beginPath(); c.moveTo(0,256+y);
        c.bezierCurveTo(2400,256+y,2910,300+y,3500,220+y);
        c.lineTo(4096,50+y); c.lineTo(4096,512); c.lineTo(0,512);
        c.fillStyle = col; c.fill();
      }
      c.restore();
      c.save(); c.translate(side>0?0:4096,512+side*227); c.scale(side,side);
      const at=(x,w)=>side>0?x:4096-x-w;
      const doors=[485,1230,1950,2530,3210];
      for(let x=558; x<3260; x+=34) {
        if(doors.some(d=>Math.abs(d-x)<60))continue;
        c.beginPath(); c.roundRect(x,-10,15,21,7);
        c.fillStyle=ink; c.fill(); c.strokeStyle='#8995a2'; c.lineWidth=2; c.stroke();
        box(c,'#477094',x+3,-6,9,6);
      }
      for(const d of doors) {
        c.strokeStyle='#778291'; c.lineWidth=2;
        c.beginPath(); c.roundRect(d-29,-45,58,98,10); c.stroke();
        box(c,ink,d-6,-19,12,14);
        box(c,'#d83d32',d-12,-33,24,5);
        box(c,'#788692',d-7,11,20,5);
      }
      const x=at(540,784);
      badge(c,x,-147,125,blue,gold);
      text(c,blue,'SLOP AIR',x+142,-42,132,639,true);
      text(c,blue,'SA–728',at(2980,151),-32,42,151);
      text(c,blue,'ATLAS HEAVY',at(3300,227),28,35,227,true);
      c.restore();
      // Individually shaped wraparound windscreen panes.
      c.save(); c.translate(0,512); c.scale(1,side);
      for(const pane of [
        [[162,4],[225,4],[245,68],[191,78]],
        [[193,83],[249,73],[293,110],[225,138]],
        [[232,140],[300,113],[346,127],[311,154],[259,156]]
      ]) {
        path(c,'#778492',pane,7);
        path(c,'#13263a',pane);
      }
      c.restore();
    }
  },.31,.09);
}
