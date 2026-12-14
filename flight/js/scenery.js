// Shared atmosphere, wind and surface noise. Distances are in ECEF metres.
// Precomputing periodic noise lets the GPU filter the fine octaves as the
// aircraft climbs and avoids evaluating a noise function on every ray step.
import * as THREE from 'three';

function noiseMap() {
  const N = 512, data = new Uint8Array(N * N * 4);
  let seed = 271828;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const f = new Float32Array(N * N);
  for (let size = 8; size <= N; size *= 2) {
    const v = Float32Array.from({ length: size * size }, () => random() - .5);
    const mask = size - 1;
    const amp = .63 * Math.pow(8 / size, .71);
    for (let y = 0; y < N; ++y) {
      const py = y * size / N, a = Math.floor(py), b = (a + 1) & mask;
      let t = py - a;
      t *= t * (3 - 2 * t);
      for (let x = 0; x < N; ++x) {
        const px = x * size / N, c = Math.floor(px), d = (c + 1) & mask;
        let u = px - c;
        u *= u * (3 - 2 * u);
        const lo = v[a * size + c] * (1 - u) + v[a * size + d] * u;
        const hi = v[b * size + c] * (1 - u) + v[b * size + d] * u;
        f[y * N + x] += (lo * (1 - t) + hi * t) * amp;
      }
    }
  }
  for (let y = 0, i = 0; y < N; ++y) for (let x = 0; x < N; ++x, ++i) {
    data[i * 4] = THREE.MathUtils.clamp(Math.round(127 + 255 * f[i]), 0, 255);
    data[i * 4 + 1] = THREE.MathUtils.clamp(128 + (f[y * N + ((x + 1) % N)] - f[i]) * 2050, 0, 255);
    data[i * 4 + 2] = THREE.MathUtils.clamp(128 + (f[((y + 1) % N) * N + x] - f[i]) * 2050, 0, 255);
    data[i * 4 + 3] = random() * 256;
  }
  const map = new THREE.DataTexture(data, N, N);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearMipMapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

export function atmosphereUniforms(scene) {
  return scene.userData.atmosphere ??= {
    uNoise: { value: noiseMap() },
    uSun: { value: new THREE.Vector3(.5, .6, -.3).normalize() },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uEast: { value: new THREE.Vector3(0, 0, -1) },
    uNorth: { value: new THREE.Vector3(1, 0, 0) },
    uOffset: { value: new THREE.Vector2() },
    uAlt: { value: 0 }, uNight: { value: 0 },
    uWind: { value: 0 }, uWeather: { value: .5 }
  };
}

export const atmosphereGLSL = /* glsl */`
uniform sampler2D uNoise;
uniform vec3 uSun, uUp, uEast, uNorth;
uniform vec2 uOffset;
uniform float uAlt, uNight, uWind, uWeather;
const float radius = 6371000.;
float storm() { return smoothstep(.5, 1., uWeather); }
float daylight(float sun) { return smoothstep(-.135, .095, sun); }
vec3 sunlight(float sun) {
  return mix(vec3(1., .32, .095), vec3(1., .955, .88), smoothstep(-.022, .34, sun));
}
vec3 horizonColor(float sun, float mu) {
  float dawn = exp(-abs(sun) * 7.);
  vec3 h = mix(vec3(.52,.75,1.06),vec3(.44,.50,.59),storm());
  h = mix(h,vec3(1.18,.375,.13),dawn * (.47 + .53 * mu));
  h += sunlight(sun) * pow(mu, 8.) * (.3 + dawn);
  return vec3(.009,.017,.04) + h * daylight(sun);
}
// Slightly warped fractal height field with an eroded edge. Cloud bases are
// comparatively flat and the tops vary by up to 1.8 km.
float cloudField(vec2 p, float lod) {
  vec2 uv = p / 23000.;
  vec2 warp = vec2(textureLod(uNoise, uv * .39, lod).r,
                   textureLod(uNoise, uv.yx * .53 + .12, lod).r) - .5;
  float cover = textureLod(uNoise, uv + .23 * warp, lod).r;
  float detail = textureLod(uNoise, uv.yx * 4.6 + .4 * warp, lod + 1.1).r;
  return cover + .24 * (detail - .5) + .34 * warp.x + storm() * .285;
}
vec2 wind(vec3 p) {
  return vec2(dot(p,uEast), dot(p,uNorth)) + uOffset + vec2(-7.1, -2.2) * uWind;
}
float cloudShade(vec3 p, float h, float dist) {
  if(uWeather < .1 || h > 3350. || dist > 250000.) return 1.;
  vec3 q = p + uSun * ((2350. - h) / max(.24,dot(uSun,uUp)));
  float n = cloudField(wind(q), 1.8);
  return 1. - (.53 + .18 * storm()) * smoothstep(.60,.84,n)
    * (1. - smoothstep(1900.,3300.,h)) * (1. - smoothstep(90000.,250000.,dist));
}
// Curved layer intersections. Subtracting the radii first preserves
// precision when the viewpoint sits just inside the cloud deck.
float rayShell(float b, float height, float side) {
  float disc = b*b + (height-uAlt)*(2.*radius + height + uAlt);
  if(disc < 0.) return -1.;
  return -b + side * sqrt(disc);
}
vec3 clouds(vec3 color, vec3 d, float limit) {
  if(uWeather < .1) return color;
  // Above the troposphere broad, translucent weather systems obscure
  // less of the global albedo than the nearby individual cumulus cells.
  float base = 1640. - 810. * storm();
  float top = base + 1770.;
  float cosine = dot(uUp,d), b = (radius + uAlt) * cosine;
  float start = 0., finish = rayShell(b, top, 1.);
  if (uAlt > top) {
    start = rayShell(b, top, -1.);
    if(start < 0.) return color;
  } else if (uAlt < base) start = rayShell(b, base, 1.);
  float bottom = rayShell(b,base,-1.);
  if(bottom > 0.) finish = min(finish,bottom);
  finish = min(finish,limit);
  if(finish <= start || start < 0.) return color;
  vec3 localUp = normalize(uUp*(radius+uAlt) + d*start);
  float sun = dot(localUp,uSun), mu = max(0., dot(d,uSun));
  vec3 fog = horizonColor(sun,mu);
  vec3 key = sunlight(sun);
  float space = smoothstep(41000., 190000., uAlt);
  float haze = (1. - exp(-start / (31000. + uAlt * 1.95))) * (1. - space);
  vec3 ambient = mix(vec3(.195,.287,.435), vec3(.196,.212,.24),storm());
  vec3 lit = vec3(.011,.021,.052) + daylight(sun) *
    (ambient + key * (1.09 + 1.4 * pow(mu,10.)));
  vec3 dark = vec3(.009,.018,.044) + daylight(sun) * ambient;
  vec2 projected = wind(d*start);
  vec2 slope = vec2(dot(d,uEast),dot(d,uNorth));
  // Distant cells merge into broad fronts when viewed from the stratosphere.
  float scale = 1. + smoothstep(23000.,1400000.,uAlt) * 98.;
  vec2 front = projected/(121000.*scale);
  float weather = textureLod(uNoise,front,1.).r;
  projected += vec2(weather,textureLod(uNoise,front.yx+.23,1.).r) * (4200.*scale*space);
  float region = (weather-.5)*mix(.24,.71,space);
  float stepSize = min(finish - start, 23200.) / 13.;
  // The projected step length grows very quickly at grazing angles.
  // Low-pass the density field before marching to avoid visible slice bands.
  float footprint = stepSize * length(slope) / (69.*scale);
  float lod = clamp(log2(max(1.,max(footprint,start/(33000.*scale)))),0.,5.);
  float jitter = textureLod(uNoise,gl_FragCoord.xy/512.,0.).a - .5;
  vec3 sum = vec3(0.);
  float trans = 1.;
  for(int i=0; i<13; ++i) {
    float advance = (float(i) + .5 + jitter*.155) * stepSize;
    float t = start + advance;
    float height = uAlt + t * (cosine + t*(1.-cosine*cosine)/(2.*(radius + uAlt)));
    float y = (height-base) / (top-base);
    if (uAlt > 50000.) y = mix(1.,0.,advance / max(1.,finish-start));
    vec2 p = (projected + slope * advance) / scale;
    float cover = cloudField(p + vec2(241.,127.)*y, lod);
    float edge = .634 - .055*storm() + .24*y*y;
    float density = max(0.,cover + region - edge) * smoothstep(.0,.12,y);
    if (density <= 0.) continue;
    float a = 1. - exp(-density * min(420.,stepSize) * .013);
    float brightness = clamp(.15 + .96 * y - density * 1.54, 0., 1.);
    brightness += .15 * exp(-22.*density) * (.35 + .65*mu);
    sum += mix(dark,lit,brightness) * trans * a;
    trans *= 1. - a;
    if(trans < .02) break;
  }
  return mix(color*trans + mix(sum, fog * (1.-trans), haze),color,space*.46);
}
`;
