import * as THREE from 'three';
import { getColormap, paletteNames } from '@vizhub/scientific-colormaps';
import { CONFIG } from './config.js';

// Which flight variable colours the trails and aircraft dots: the aircraft type (role colours,
// CONFIG.roleColors) or altitude or speed on one of Fabio Crameri's Scientific Colour
// Maps (@vizhub/scientific-colormaps). The aircraft list always keeps the role colours.
//
// Altitude and speed are worked out once per track point at load, speed from the movement over
// a ±HALF_WINDOW s window so a jittery fix doesn't flicker the colour. The current ramp is kept
// as a 256-step lookup texture that the trail shader samples (and as a table the dots and
// legend read).

export const VARIABLES = ['type', 'altitude', 'speed'];

const M_TO_FT = 3.28084;
const MPS_TO_KT = 1.943844;
const HALF_WINDOW = 15;              // s
const STEPS = 256;

// Per variable: its CONFIG scheme key, its slot in the per-point values, and its range in
// data units (altitude m, speed m/s). Ranges are read from CONFIG when needed.
const RAMPS = {
  altitude: { scheme: 'altitudeScheme', slot: 0, range: () => [0, CONFIG.colorAltitudeMax / M_TO_FT] },
  speed: { scheme: 'speedScheme', slot: 1, range: () => [0, CONFIG.colorSpeedMax / MPS_TO_KT] },
};

// Scheme choices for the dev panel: the non-cyclic maps (cyclic ones end in O), each also
// reversed ('_r', which the library understands)
export function schemeOptions() {
  return paletteNames.filter((n) => !/O$/.test(n)).flatMap((n) => [n, `${n}_r`]);
}

// [altitude m, speed m/s, 0, 0] per point, in buffer order
function computeValues(traces, tracks) {
  const values = new Float32Array(traces.length);
  for (const tr of tracks) {
    const end = tr.start + tr.count;
    let j0 = tr.start;
    let j1 = tr.start;
    for (let i = tr.start; i < end; i++) {
      const t = traces[i * 4 + 3];
      while (traces[j0 * 4 + 3] < t - HALF_WINDOW) j0++;
      while (j1 + 1 < end && traces[(j1 + 1) * 4 + 3] <= t + HALF_WINDOW) j1++;
      const dx = traces[j1 * 4] - traces[j0 * 4];
      const dz = traces[j1 * 4 + 2] - traces[j0 * 4 + 2];
      const dt = traces[j1 * 4 + 3] - traces[j0 * 4 + 3];
      values[i * 4] = traces[i * 4 + 1];
      values[i * 4 + 1] = dt > 0 ? Math.hypot(dx, dz) / dt : 0;
    }
  }
  return values;
}

export function createColorBy(traces, tracks) {
  const values = computeValues(traces, tracks);
  const data = new Float32Array(STEPS * 4);
  const texture = new THREE.DataTexture(data, STEPS, 1, THREE.RGBAFormat, THREE.FloatType);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  const lut = new Float32Array(STEPS * 3);        // linear rgb, for the dots
  let hexes = [];                                 // sRGB hex, for the legend
  const c = new THREE.Color();

  // Shared with the trail shader (same objects, so changes show without a refresh there)
  const uniforms = {
    uUseRamp: { value: 0 },
    uPick: { value: new THREE.Vector4(1, 0, 0, 0) },
    uRange: { value: new THREE.Vector2(0, 1) },
    uRamp: { value: texture },
  };
  const listeners = new Set();
  let mode = VARIABLES.includes(CONFIG.colorBy) ? CONFIG.colorBy : 'type';

  function rebuild() {
    const ramp = RAMPS[mode];
    uniforms.uUseRamp.value = ramp ? 1 : 0;
    if (ramp) {
      hexes = getColormap(CONFIG[ramp.scheme]);
      hexes.forEach((hex, i) => {
        c.set(hex);                                // sRGB hex → linear
        data.set([c.r, c.g, c.b, 1], i * 4);
        lut.set([c.r, c.g, c.b], i * 3);
      });
      texture.needsUpdate = true;
      uniforms.uPick.value.set(0, 0, 0, 0).setComponent(ramp.slot, 1);
      uniforms.uRange.value.fromArray(ramp.range());
    }
    for (const fn of listeners) fn();
  }

  const api = {
    values,
    uniforms,
    get mode() { return mode; },
    get ramp() { return RAMPS[mode] ?? null; },
    // The current ramp as CSS colour stops (for the legend), and its range in display units
    gradient(stops = 12) {
      return Array.from({ length: stops }, (_, i) => hexes[Math.round(i / (stops - 1) * (STEPS - 1))]);
    },
    displayRange() {
      return [0, mode === 'altitude' ? CONFIG.colorAltitudeMax : CONFIG.colorSpeedMax];
    },
    setMode(m) {
      if (!VARIABLES.includes(m) || m === mode) return;
      mode = m;
      CONFIG.colorBy = m;
      rebuild();
    },
    refresh: rebuild,                              // after a scheme or range change
    onChange(fn) { listeners.add(fn); },
    // Linear colour of `value` (data units) on the current ramp, written into out[o..o+2]
    colorAt(value, out, o) {
      const ramp = RAMPS[mode];
      const [lo, hi] = ramp.range();
      const u = Math.min(Math.max((value - lo) / (hi - lo), 0), 1);
      const i = Math.min(Math.floor(u * STEPS), STEPS - 1) * 3;
      out[o] = lut[i]; out[o + 1] = lut[i + 1]; out[o + 2] = lut[i + 2];
    },
  };
  rebuild();
  return api;
}
