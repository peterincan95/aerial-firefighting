import * as THREE from 'three';
import { CONFIG } from './config.js';

// Airports the firefighting aircraft used (public/data/airports.json, from prep_airports.py).
// Runways are painted into the terrain shader (see terrain.setRunways); each airport also gets a
// marker of constant screen size, an airplane pointing up the screen, so it stays findable when
// the runways are too small to see. Markers are drawn over the terrain rather than into it.

// Airplane, nose up, in a 24-unit box
const PLANE_PATH = 'M12 2c.9 0 1.5.8 1.5 1.8V9l8 4.6v2.2l-8-2.4v5l2.2 1.6V22L12 21l-3.7 1v-1.8l2.2-1.6v-5l-8 2.4v-2.2l8-4.6V3.8C10.5 2.8 11.1 2 12 2z';

// White airplane with a soft dark outline for contrast, as a texture for the point sprites
function planeTexture() {
  const px = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext('2d');
  const path = new Path2D(PLANE_PATH);
  ctx.scale(px / 24, px / 24);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.stroke(path);
  ctx.fillStyle = '#ffffff';
  ctx.fill(path);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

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
  uniform sampler2D uIcon;
  void main() {
    vec4 icon = texture2D(uIcon, vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y));   // point y runs down
    float alpha = icon.a * uOpacity;
    if (alpha <= 0.001) discard;
    gl_FragColor = vec4(uColor * icon.r, alpha);        // icon.r: 1 in the plane, 0 in its outline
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
    uIcon: { value: planeTexture() },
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
