import * as THREE from 'three';
import { atmosphereGLSL } from './scenery.js';

const vertexShader = /* glsl */`
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute vec3 aGeo;
  varying vec2 vUv;
  varying vec3 vGeo, vPosition, vN;
  void main() {
    vUv = uv;
    vGeo = aGeo;
    vN = normal;
    vPosition = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vPosition,1.);
    #include <logdepthbuf_vertex>
  }`;

const fragmentShader = /* glsl */`
  #include <logdepthbuf_pars_fragment>
  ${atmosphereGLSL}
  varying vec2 vUv;
  varying vec3 vGeo, vPosition, vN;
  uniform sampler2D uMap;
  uniform bool uSatellite;
  uniform sampler2D uHills;
  uniform vec4 uPatch;
  // March along the light vector through a small, camera-local relief map.
  // Store UV in degrees so a single patch spans all visible quadtree levels.
  float sunVisibility(float sun) {
    vec2 uv = (vGeo.xy-uPatch.xy) * uPatch.zw + .5;
    float radiusUV = length(uv-.5);
    if (radiusUV > .47 || uPatch.z == 0. || sun < .01 || sun > .96) return 1.;
    vec2 slope = vec2(dot(uSun,uEast),dot(uSun,uNorth))/52000.;
    float vis = 1.;
    float dist = 187.;
    for(int k = 0; k < 10; ++k) {
      vec2 q = uv + dist*slope;
      if (any(greaterThan(abs(q-.5),vec2(.5)))) break;
      float obstacle = texture2D(uHills,q).r * 9500.;
      float gap = vGeo.z + dist * sun - obstacle;
      vis = min(vis,smoothstep(-185.-dist*.02,24.,gap));
      dist *= 1.53;
    }
    return mix(vis,1.,smoothstep(.34,.47,radiusUV));
  }

  vec3 ocean(vec2 p, vec3 v, vec3 up, float sun, float depth, float dist) {
    float day = daylight(sun);
    vec2 move = vec2(1.2,.29) * uWind;
    vec2 wave = texture2D(uNoise, (p + move) / vec2(53.,27.)).gb - .5;
    wave += (texture2D(uNoise, (p.yx - move*.73) / vec2(180.,320.)).gb - .5)*.86;
    wave += (texture2D(uNoise, (p - move*1.5) / vec2(4200.,1720.)).gb - .5)*.76;
    wave += (texture2D(uNoise, (p - move*2.)/vec2(28600.,49000.)).gb-.5)*.41;
    vec3 n = normalize(up + .24*(uEast * wave.x + uNorth * wave.y));
    float grazing = pow(1. - clamp(dot(v,n),0.,1.), 4.);
    vec3 spec = reflect(-v,n);
    float highlight = max(0.,dot(spec,uSun));
    float sunPath = pow(max(0.,dot(normalize(v+uSun),n)), 186.);
    vec3 shelf = vec3(.007,.079,.099);
    vec3 deep = vec3(.003,.026,.066);
    vec3 c = mix(shelf,deep,smoothstep(0.,95.,depth));
    vec3 reflected = mix(vec3(.065,.19,.38), vec3(.39,.62,.87), grazing);
    c = mix(c,reflected,.11 + .74*grazing);
    c *= .82 + .39 * texture2D(uNoise,p / 29700.).r;
    c *= (.041 + .959 * day) * (1. - .47 * storm());
    c += sunlight(sun) * smoothstep(-.04,.11,sun) * (.6*sunPath + 5.*pow(highlight,380.)
      + 34.*pow(highlight,3200.)) * (1.-storm()*.93);
    return c;
  }
  void main() {
    #include <logdepthbuf_fragment>
    float dist = length(vPosition);
    vec3 d = vPosition / max(.001,dist);
    vec3 up = normalize(uUp*(radius+uAlt) + vPosition);
    vec3 n = normalize(vN);
    float sun = dot(up,uSun), mu = max(dot(d,uSun),0.);
    float day = daylight(sun);
    float h = vGeo.z;
    vec2 p = vec2(dot(vPosition,uEast),dot(vPosition,uNorth)) + uOffset;
    // Ground UVs use the same geographic projection for all LODs. The
    // fallback map is equirectangular, downloaded tiles use Mercator.
    vec3 texel = texture2D(uMap,uSatellite ? vUv : vGeo.xy).rgb;
    float nearView = 1. - smoothstep(48000.,360000.,dist);
    float water = 1.-smoothstep(-2.2,.1,h);
    if(uSatellite && h < .5) water = max(water,smoothstep(.002,.018,texel.b - texel.r));
    // At orbital scales the higher resolution image preserves finer
    // coastlines than the coarsest 3D geometry.
    if (!uSatellite) {
      float sea = smoothstep(.003,.022,texel.b-texel.r) * (1.-smoothstep(.013,.06,texel.r));
      sea *= 1.-smoothstep(.006,.028,texel.g-texel.r);
      water = mix(water,sea,smoothstep(54000.,285000.,dist));
    }
    vec3 color = vec3(0.);
    if(water < 1.) {
      vec2 rockUV = p + vec2(.27,.36)*h;
      vec4 rock = texture2D(uNoise,rockUV/4870.);
      vec4 sand = texture2D(uNoise,rockUV.yx/462.);
      float grain = texture2D(uNoise,rockUV / 35.).r;
      float f = (rock.r-.5) + (sand.r-.5)*.5 + (grain-.5)*.28;
      float ridge = 1.-clamp(dot(n,up),0.,1.);
      vec2 perturb = (rock.gb-.5)*.32 + (sand.gb-.5)*.52;
      n = normalize(n + (uNorth*perturb.y + uEast*perturb.x) * nearView);
      float mask = smoothstep(.022,.18,ridge + .036*f);
      float arid = smoothstep(.025,.15,texel.r-texel.b);
      vec2 ll = (vGeo.xy-.5) * vec2(360.,180.);
      float canyon = 1.-smoothstep(.7,2.,length(ll-vec2(-112.17,36.12)));
      arid = max(arid,canyon);
      vec3 field = mix(vec3(.039,.084,.026),vec3(.148,.158,.063),smoothstep(-.25,.29,f));
      field = mix(field,vec3(.39,.211,.109),arid);
      vec3 stone = mix(vec3(.135,.119,.11),vec3(.316,.265,.219),arid);
      float vein = texture2D(uNoise,vec2((h+f*84.)/1330.,dot(p,vec2(.00017,.00011)))).r;
      stone *= .75 + .47 * vein;
      stone += canyon * vec3(.145,.027,.012)*vein;
      stone *= 1. + canyon*(.075*sin(h*.109+f*4.) + .112*sin(h*.29));
      float lat = abs(vGeo.y-.5);
      float line = 7110. - lat*16100.;
      float snow = smoothstep(line-560.,line+90.,h-ridge*3180.+f*1450.);
      vec3 base = mix(field,stone,max(mask,smoothstep(line-1460.,line-610.,h)));
      base = mix(base,vec3(.77,.845,.95),snow);
      float city = 1. - smoothstep(.12,.25,length(ll-vec2(-74.,40.72)));
      city = max(city, 1. - smoothstep(.09,.21,length(ll-vec2(-122.42,37.755))));
      float lights = 0.;
      if(city > 0.) {
        vec2 grid = mat2(.874,.486,-.486,.874)*p / vec2(94.,185.);
        vec2 road = abs(fract(grid)-.5);
        float block = texture2D(uNoise,(floor(grid)+.5)/512.).a;
        vec3 urban = vec3(.10,.097,.088)*(.55 + block);
        urban *= 1. - .41*smoothstep(.39,.44,max(road.x,road.y));
        base = mix(base,urban,city);
        float crossing = smoothstep(.37,.49,min(road.x,road.y));
        lights = city * (crossing*.8 + .38*pow(block,12.) + .018);
      }
      vec3 land = uSatellite ? texel*1.05 : mix(texel*1.55,base,nearView*.94);
      land *= max(.36,1.+f*(uSatellite ? .39 : .97)*nearView);
      float cosSun = max(dot(n,uSun),0.);
      float ambient = .218 + .19 * storm();
      vec3 ambientLight = vec3(.58,.79,1.13) * ambient * (1.-.7*ridge);
      vec3 sunLight = sunlight(sun) * cosSun * smoothstep(-.045,.12,sun) * 1.36;
      color = land * (vec3(.038,.055,.09) * (1.-day) + day * ambientLight + sunLight * sunVisibility(sun));
      color += lights * vec3(1.,.47,.17) * (1.-day);
    }
    if(water > 0.) color = mix(color,ocean(p,-d,up,sun,-h,dist),water);
    if(!uSatellite) {
      float orbitBlend = smoothstep(210000.,950000.,dist);
      vec3 albedo = texel * (vec3(.04,.055,.079) + day*.27 + max(0.,sun)*sunlight(sun)*1.32);
      color = mix(color,albedo,orbitBlend*(1.-water*.56));
    }
    color *= cloudShade(vPosition, max(0.,h),dist);
    float path = dist * .000044 * (1.+storm()*1.05) / (1.+max(0.,uAlt)*.00031);
    float fog = 1. - exp(-path*.74);
    float limb = pow(1.-clamp(dot(up,-d),0.,1.),4.);
    float orbit = smoothstep(16000.,83000.,uAlt);
    fog = mix(fog, .044 + .67*limb,orbit);
    vec3 air = mix(horizonColor(dot(uUp,uSun),mu),vec3(.18,.42,.88)*day,orbit);
    color = mix(color,air,fog);
    gl_FragColor = vec4(clouds(color,d,dist),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function groundMaterial(uniforms, map, satellite) {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uMap: {value:map}, uSatellite: {value:satellite} },
    vertexShader, fragmentShader
  });
}
