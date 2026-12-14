// Offline relief. ETOPO1 downsampled to 20 arc minutes carries the large
// features. Sub-grid relief is illustrative, with surveyed summit positions
// and approximate profiles. The renderer and collision queries share this.
const clamp = (x) => Math.max(0,Math.min(1,x));
const blend = (x) => x*x*(3-2*x);
const mix = (a,b,t) => a+(b-a)*t;
function random(x,y) {
  let n = Math.imul(x,1597334677) ^ Math.imul(y,3812015801);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}
function noise(x,y) {
  const i = Math.floor(x), j = Math.floor(y), u = blend(x-i), v = blend(y-j);
  return mix(mix(random(i,j), random(i+1,j),u),mix(random(i,j+1),random(i+1,j+1),u),v);
}
function ridges(x,y) {
  let h = 0, amp = 1;
  for (let i = 0; i < 7; ++i) {
    const n = 1-Math.abs(noise(x,y));
    h += (n*n-.445) * amp;
    const px = x;
    x = 1.68*x - 1.19*y + 35.12;
    y = 1.19*px + 1.68*y + 19.33;
    amp *= .52;
  }
  return h;
}
const alps = [
  [45.9763, 7.6586, 4478, .92], [45.9369,7.8669,4634,.62],
  [45.91,7.858,4527,.7], [45.924,7.835,4196,.7],
  [46.034,7.59,4357,.81], [46.101,7.716,4545,.74],
  [46.094,7.87,4206,.72], [45.8335,6.865,4809,.69],
  [45.965,7.503,4171,.65], [45.878,7.678,3488,.6]
];
const himalaya = [
  [27.9881,86.925,8849,.92], [27.962,86.933,8516,.93],
  [27.967,86.89,7861,.8], [27.889,87.089,8485,.84],
  [28.094,86.66,8188,.83], [27.862,86.861,6812,.65]
];
function summits(list,lat,lon,cos,h,f) {
  for (const [y,x,peak,slope] of list) {
    const u = (lon-x)*cos, v = (lat-y)*111200;
    const r = Math.sqrt(u*u+v*v);
    if (r > 7400) continue;
    const side = Math.abs(.71*u+.7*v);
    const value = peak - slope*(.63*r + .37*Math.min(side, Math.abs(u)*1.4)) + f*Math.min(450,r*.38);
    h = Math.max(h,Math.min(peak,value));
  }
  return h;
}

// Approximate navigable water outlines for the near-city offline views.
// These are deliberately local. Received terrain tiles always supersede them.
const nyHarbor = [
  [-74.18,40.45],[-74.13,40.53],[-74.076,40.60],[-74.055,40.623],
  [-74.078,40.648],[-74.083,40.671],[-74.046,40.698],[-74.035,40.72],
  [-74.016,40.758],[-73.971,40.82],[-73.955,40.849],[-73.938,40.844],
  [-73.959,40.81],[-73.998,40.756],[-74.018,40.705],[-74.014,40.70],
  [-73.977,40.711],[-73.974,40.733],[-73.939,40.783],[-73.929,40.781],
  [-73.962,40.739],[-73.968,40.71],[-73.991,40.70],[-74.008,40.679],
  [-74.02,40.67],[-74.038,40.642],[-74.03,40.595],[-73.95,40.577],
  [-73.80,40.579],[-73.62,40.583],[-73.47,40.58],[-73.52,40.42]
];
const sfBay = [
  [-123.1,37.44],[-122.5,37.46],[-122.505,37.776],[-122.465,37.806],
  [-122.407,37.808],[-122.382,37.772],[-122.379,37.714],[-122.36,37.618],
  [-122.164,37.49],[-122.07,37.485],[-122.17,37.657],[-122.28,37.77],
  [-122.307,37.81],[-122.374,37.91],[-122.402,37.968],[-122.477,37.92],
  [-122.478,37.829],[-122.525,37.825],[-122.576,37.89],[-122.74,37.9],[-123.1,38.1]
];
function inWater(shape,lat,lon) {
  let inside = false;
  for (let i = 0, j = shape.length-1; i < shape.length; j=i++) {
    const a = shape[i], b = shape[j];
    if ((a[1] > lat) !== (b[1] > lat) &&
        lon < (b[0]-a[0])*(lat-a[1])/(b[1]-a[1])+a[0]) inside = !inside;
  }
  return inside;
}

export class Relief {
  async init() {
    const img = new Image();
    img.src = new URL('../assets/elevation.png',import.meta.url).href;
    await img.decode();
    this.w = img.width;
    this.h = img.height;
    const c = document.createElement('canvas');
    c.width = this.w; c.height = this.h;
    const g = c.getContext('2d');
    g.drawImage(img,0,0);
    const pixels = g.getImageData(0,0,this.w,this.h).data;
    this.data = Int16Array.from({length:this.w*this.h},(_,i) => pixels[4*i]*256+pixels[4*i+1]-11000);
  }

  height(lat,lon) {
    if (!this.data) return 0;
    const x = (lon+180)*this.w/360-.5;
    const y = clamp((90-lat)/180)*(this.h)-.5;
    const i = Math.floor(x), j = Math.floor(y);
    const a = (i+this.w)%this.w, b = (a+1)%this.w;
    const c = Math.max(0,j)*this.w, d = Math.min(this.h-1,j+1)*this.w;
    const h = mix(mix(this.data[c+a],this.data[c+b],x-i),mix(this.data[d+a],this.data[d+b],x-i),y-j);
    if (Math.abs(lat-40.67)<.24 && Math.abs(lon+74.)<.30) {
      const edge = blend(clamp(Math.min(.24-Math.abs(lat-40.67),.3-Math.abs(lon+74.))*20));
      return mix(h,inWater(nyHarbor,lat,lon) ? -25 : Math.max(3,h*.44),edge);
    }
    if (Math.abs(lat-37.75)<.235 && Math.abs(lon+122.47)<.43) {
      const edge = blend(clamp(Math.min(.235-Math.abs(lat-37.75),.43-Math.abs(lon+122.47))*18));
      const hills = Math.max(4,82 + 140*noise(lat*23,lon*20) + 37*noise(lon*96,lat*94));
      return mix(h,inWater(sfBay,lat,lon) ? -40 : hills,edge);
    }
    const japan = Math.abs(lon-138.727)<.27 && Math.abs(lat-35.36)<.22;
    if (h < -40 && !japan) return h;
    const u = lon*11.8, v = lat*16.4;
    const f = ridges(u,v);
    let terrain = h + f * Math.min(1080,Math.max(13,h*.38));
    if (lat > 45.25 && lat < 46.65 && lon > 6.5 && lon < 8.5) {
      const w = blend(clamp(Math.min(lat-45.25,46.65-lat,lon-6.5,8.5-lon)*4));
      const alpine = Math.max(1070, h + 280 + f*1190 + 175*noise(u*12,v*12));
      terrain = mix(terrain, summits(alps,lat,lon,77500,alpine,f),w);
    } else if (lat > 27 && lat < 29 && lon > 86 && lon < 88) {
      terrain = summits(himalaya,lat,lon,98300,terrain,f);
    } else if (japan) {
      const r = Math.hypot((lat-35.3606)*111200,(lon-138.7274)*90700);
      const cone = 3776 - 3310*(1-Math.exp(-r/7320)) + Math.min(120,r*.1)*f;
      terrain = mix(terrain, Math.max(terrain,cone),blend(clamp((20300-r)/5400)));
    } else if (Math.abs(lat-36.12)<.43 && Math.abs(lon+112.17)<.9) {
      const dist = Math.abs(lat-36.12-.058*Math.sin(lon*22)-.022*Math.sin(lon*69));
      const w = blend(clamp((.9-Math.abs(lon+112.17))*4));
      let depth = clamp(1-dist*6.2 + f*.24);
      depth = .8*depth + .2*Math.floor(depth*8)/8;
      terrain -= depth*1350*w;
    }
    return terrain;
  }
}
