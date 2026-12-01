import * as THREE from 'three';
import { CONFIG } from './config.js';
import { BLEND_MODES, MAX_FIRE_LAYERS } from './terrain.js';

// Fire perimeters through the day (public/data/perimeters.*, from prep_perimeters.py).
// Each version of the perimeter becomes current at its own time; around that time the
// previous version's distance field blends into the new one over CONFIG.perimeterBlendTime,
// so the outline morphs rather than jumping. The terrain shader does the drawing (see
// fireShader in terrain.js); this module loads the fields and sets the per-version weights.

export function createPerimeters(terrain, info, buffer) {
  const u = terrain.fireUniforms;
  const layerBytes = info.cols * info.rows * 4;
  const layers = Math.min(info.layers, MAX_FIRE_LAYERS);
  if (info.layers > MAX_FIRE_LAYERS) console.warn(`only the first ${MAX_FIRE_LAYERS * 4} perimeters are drawn`);

  for (let l = 0; l < layers; l++) {
    const data = new Uint8Array(buffer, l * layerBytes, layerBytes);
    const tex = new THREE.DataTexture(data, info.cols, info.rows, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    u[`uFire${l}`].value = tex;
  }
  u.uFireLayers.value = layers;
  u.uFireBounds.value.set(info.xMin, info.zMin, 1 / (info.xMax - info.xMin), 1 / (info.zMax - info.zMin));
  u.uFireRange.value = info.range;

  const n = Math.min(info.versions.length, layers * 4);
  const weights = new Float32Array(MAX_FIRE_LAYERS * 4);
  const smoothstep = (a, b, x) => {
    const t = Math.min(Math.max((x - a) / Math.max(b - a, 1e-6), 0), 1);
    return t * t * (3 - 2 * t);
  };

  function setTime(t) {
    // Start fully on the first version, then hand over to each later one in turn, the
    // crossfade centred on the time that version became current
    weights.fill(0);
    weights[0] = 1;
    const half = CONFIG.perimeterBlendTime / 2;
    for (let k = 1; k < n; k++) {
      const a = smoothstep(info.versions[k].t - half, info.versions[k].t + half, t);
      if (a <= 0) break;
      for (let j = 0; j < k; j++) weights[j] *= 1 - a;
      weights[k] = a;
    }
    u.uFireW0.value.fromArray(weights, 0);
    u.uFireW1.value.fromArray(weights, 4);
  }

  let pixelRatio = 1;
  function refresh() {
    u.uFireFill.value.set(CONFIG.perimeterFillColor);
    u.uFireFillOpacity.value = CONFIG.perimeterFillOpacity;
    u.uFireStroke.value.set(CONFIG.perimeterStrokeColor);
    u.uFireStrokeOpacity.value = CONFIG.perimeterStrokeOpacity;
    u.uFireStrokeWidth.value = CONFIG.perimeterStrokeWidth * pixelRatio;
    u.uFireMode.value = Math.max(0, BLEND_MODES.indexOf(CONFIG.perimeterBlendMode));
    u.uFireEmissive.value = CONFIG.perimeterEmissive;
  }
  refresh();
  setTime(0);

  return {
    setTime,
    refresh,
    setPixelRatio(pr) { pixelRatio = pr; refresh(); },
    // Dev readout: the version(s) showing at time t, e.g. "2 of 4" or "1 → 2 (40%)"
    describe(t) {
      setTime(t);
      const live = [];
      for (let k = 0; k < n; k++) if (weights[k] > 0.001) live.push(k);
      if (live.length === 1) return `${live[0] + 1} of ${n}`;
      const k = live[live.length - 1];
      return `${live[0] + 1} → ${k + 1} (${Math.round(weights[k] * 100)}%)`;
    },
    versions: info.versions,
  };
}
