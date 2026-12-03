import * as THREE from 'three';
import { CONFIG } from './config.js';

// Airports the firefighting aircraft used (public/data/airports.json, from prep_airports.py).
// Runways are painted into the terrain shader (see terrain.setRunways); each airport also gets a
// ring marker of constant screen size so it stays findable when the runways are too small to see,
// drawn over the terrain rather than into it.

const vertexShader = /* glsl */ `
  uniform float uSize;
  uniform float uPixelRatio;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * uPixelRatio;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uSize;
  uniform float uPixelRatio;
  void main() {
    float r = length(gl_PointCoord * 2.0 - 1.0);       // 0 centre, 1 edge
    float aa = 2.0 / (uSize * uPixelRatio);             // one pixel, in r units
    float ring = smoothstep(0.55 - aa, 0.55, r) * (1.0 - smoothstep(0.8 - aa, 0.8, r));
    float dot_ = 1.0 - smoothstep(0.22 - aa, 0.22, r);
    float halo = (1.0 - smoothstep(0.8, 1.0, r)) * 0.55;   // dark outline for contrast
    float shape = max(ring, dot_);
    float alpha = max(shape, halo) * uOpacity;
    if (alpha <= 0.001) discard;
    gl_FragColor = vec4(uColor * shape, alpha);
  }
`;

export function createAirports(airports, terrain) {
  terrain.setRunways(airports.flatMap((a) => a.runways));

  const positions = new Float32Array(airports.length * 3);
  airports.forEach((a, i) => {
    const h = terrain.heightAt(a.x, a.z) ?? a.elevation;
    positions.set([a.x, h, a.z], i * 3);
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const uniforms = {
    uSize: { value: CONFIG.airportMarkerSize },
    uPixelRatio: { value: 1 },
    uColor: { value: new THREE.Color(CONFIG.airportColor) },
    uOpacity: { value: CONFIG.airportMarkerOpacity },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    // Drawn over the terrain, like the labels and dip sites, so the slope around an airport
    // never cuts into the ring
    depthTest: false,
    depthWrite: false,
  });
  const points = new THREE.Points(geom, material);
  points.frustumCulled = false;
  points.renderOrder = 1;

  return {
    points,
    airports,
    setPixelRatio(pr) { uniforms.uPixelRatio.value = pr; },
    refresh() {
      uniforms.uSize.value = CONFIG.airportMarkerSize;
      uniforms.uColor.value.set(CONFIG.airportColor);
      uniforms.uOpacity.value = CONFIG.airportMarkerOpacity;
      terrain.refreshRunways();
    },
  };
}
