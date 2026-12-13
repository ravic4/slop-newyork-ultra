// Geodesy for the world map: a spherical Earth in Earth-centred, Earth-fixed (ECEF) metres, Web Mercator tile maths,
// local east-north-up frames, and the International Standard Atmosphere.
//
// All world positions are ECEF doubles held in plain JS (THREE.Vector3 uses doubles in JS too). Rendering subtracts a
// floating origin (the camera) so the GPU only ever sees small float32 offsets.

import * as THREE from 'three';

export const R = 6371000; // mean Earth radius, m
export const G0 = 9.80665;
export const DEG = Math.PI / 180;

// Latitude / longitude (degrees) and height above the sphere (m) to ECEF
export function toECEF(lat, lon, h = 0, out = new THREE.Vector3()) {
  const phi = lat * DEG, lam = lon * DEG, r = R + h;
  const c = Math.cos(phi);
  return out.set(r * c * Math.cos(lam), r * Math.sin(phi), -r * c * Math.sin(lam));
}

// ECEF to { lat, lon, h }. The axes: +y through the north pole, +x through (0°, 0°), -z through (0°, 90°E), so the
// frame is right-handed with y up like three.js.
export function fromECEF(p, out = {}) {
  const r = p.length();
  out.lat = Math.asin(Math.max(-1, Math.min(1, p.y / r))) / DEG;
  out.lon = Math.atan2(-p.z, p.x) / DEG;
  out.h = r - R;
  return out;
}

// The local east, north and up unit vectors at (lat, lon)
export function enuFrame(lat, lon, east = new THREE.Vector3(), north = new THREE.Vector3(), up = new THREE.Vector3()) {
  const phi = lat * DEG, lam = lon * DEG;
  const sp = Math.sin(phi), cp = Math.cos(phi), sl = Math.sin(lam), cl = Math.cos(lam);
  up.set(cp * cl, sp, -cp * sl);
  east.set(-sl, 0, -cl);
  north.set(-sp * cl, cp, sp * sl);
  return { east, north, up };
}

// A quaternion turning a local frame (x = east, y = up, z = south) at (lat, lon) into ECEF: objects modelled
// with +y up and -z forward point north
export function enuQuaternion(lat, lon, out = new THREE.Quaternion()) {
  const { east, north, up } = enuFrame(lat, lon);
  const m = new THREE.Matrix4().makeBasis(east, up, north.clone().negate());
  return out.setFromRotationMatrix(m);
}

// ---------------------------------------------------------------------------------------------------------------
// Web Mercator tiles

export const MAX_LAT = 85.05112878;

export function tileLon(x, z) {
  return (x / 2 ** z) * 360 - 180;
}
export function tileLat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return Math.atan(Math.sinh(n)) / DEG;
}
export function lonToTileX(lon, z) {
  return ((lon + 180) / 360) * 2 ** z;
}
export function latToTileY(lat, z) {
  const l = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG;
  return ((1 - Math.log(Math.tan(l) + 1 / Math.cos(l)) / Math.PI) / 2) * 2 ** z;
}

// ---------------------------------------------------------------------------------------------------------------
// International Standard Atmosphere (to 86 km; thin exponential tail above)

export function atmosphere(h) {
  const T0 = 288.15, P0 = 101325, Rg = 287.053;
  let T, P;
  if (h < 11000) {
    T = T0 - 0.0065 * h;
    P = P0 * (T / T0) ** 5.25588;
  } else if (h < 20000) {
    T = 216.65;
    P = 22632.1 * Math.exp((-G0 * (h - 11000)) / (Rg * T));
  } else if (h < 32000) {
    T = 216.65 + 0.001 * (h - 20000);
    P = 5474.89 * (T / 216.65) ** (-G0 / (Rg * 0.001));
  } else if (h < 86000) {
    T = 228.65 + 0.0028 * Math.min(h - 32000, 15000) - 0.0028 * Math.max(0, h - 51000);
    P = 868.02 * Math.exp((-(h - 32000)) / 7000);
  } else {
    T = 186.87;
    P = 0.3734 * Math.exp((-(h - 86000)) / 6000);
  }
  const rho = P / (Rg * T);
  const a = Math.sqrt(1.4 * Rg * T); // speed of sound
  return { T, P, rho, a };
}

// Great-circle distance (m) between two lat/lon points
export function distance(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG, p2 = lat2 * DEG, dp = p2 - p1, dl = (lon2 - lon1) * DEG;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Initial bearing (degrees from north) from point 1 to point 2
export function bearing(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG, p2 = lat2 * DEG, dl = (lon2 - lon1) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) / DEG) + 360) % 360;
}

// The point `dist` m from (lat, lon) along `brg` degrees
export function destination(lat, lon, brg, dist) {
  const d = dist / R, b = brg * DEG, p1 = lat * DEG, l1 = lon * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / DEG, lon: (((l2 / DEG) + 540) % 360) - 180 };
}
