import * as THREE from 'three';
import { CONFIG } from './config.js';

// Helicopter dip sites (public/data/dips.json, from prep_dips.py): a water-droplet marker of
// constant screen size at each, with no label. The droplet stands upright on screen with its
// rounded end on the site, like a map pin, and is drawn over the terrain (no depth test) so
// slopes never cut it off. Droplets fade in as you zoom in (dipFadeStart → dipFadeEnd).

const TEX_PX = 128;
const ANCHOR = (80 + 30 - 64) / 128;   // round end's bottom below the sprite centre, in sprite sizes

// Plain white droplet; the shader tints it
function drawDroplet() {
  const c = document.createElement('canvas');
  c.width = c.height = TEX_PX;
  const ctx = c.getContext('2d');
  const s = TEX_PX / 128;
  const cx = 64 * s, cy = 80 * s, r = 30 * s, top = 14 * s;   // round end and tip
  const theta = Math.acos(r / (cy - top));                      // tangent point from the tip
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.arc(cx, cy, r, -Math.PI / 2 + theta, (3 * Math.PI) / 2 - theta);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  return c;
}

const vertexShader = /* glsl */ `
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uLift;
  uniform float uViewportHeight;   // device px
  uniform float uAnchor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    mv.xyz *= 1.0 - uLift;          // a little toward the camera, so the terrain doesn't cut it
    gl_Position = projectionMatrix * mv;
    float px = uSize * uPixelRatio;
    gl_PointSize = px;
    // Raise the sprite so the droplet's round end, not its centre, sits on the site
    gl_Position.y += uAnchor * px * 2.0 / uViewportHeight * gl_Position.w;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor;
  uniform float uOpacity;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * uOpacity;
    if (a <= 0.001) discard;
    gl_FragColor = vec4(uColor * t.rgb, a);
  }
`;

export function createDips(sites, terrain) {
  const positions = new Float32Array(sites.length * 3);
  sites.forEach((s, i) => positions.set([s.x, terrain.heightAt(s.x, s.z) ?? 0, s.z], i * 3));
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const map = new THREE.CanvasTexture(drawDroplet());
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;                 // gl_PointCoord has y down, like the canvas
  map.premultiplyAlpha = false;

  const uniforms = {
    uMap: { value: map },
    uSize: { value: 0 },
    uPixelRatio: { value: 1 },
    uLift: { value: 0.01 },
    uViewportHeight: { value: 1 },
    uAnchor: { value: ANCHOR },
    uColor: { value: new THREE.Color() },
    uOpacity: { value: 1 },
  };
  const points = new THREE.Points(geom, new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false,
  }));
  points.frustumCulled = false;
  points.renderOrder = 3;             // after the terrain, trails and aircraft

  let zoomFade = 1;
  function refresh() {
    uniforms.uSize.value = CONFIG.dipMarkerSize;
    uniforms.uColor.value.set(CONFIG.dipColor);
    uniforms.uOpacity.value = CONFIG.dipMarkerOpacity * zoomFade;
    points.visible = uniforms.uOpacity.value > 0.003;
  }
  refresh();

  // 0 when zoomed out past dipFadeStart, 1 when closer than dipFadeEnd
  function setZoom(distance) {
    const a = CONFIG.dipFadeStart;
    const b = Math.min(CONFIG.dipFadeEnd, a - 1);
    const t = Math.min(Math.max((a - distance) / (a - b), 0), 1);
    zoomFade = t * t * (3 - 2 * t);
    refresh();
  }

  return {
    points,
    refresh,
    setZoom,
    setViewport(heightPx, pixelRatio) {
      uniforms.uViewportHeight.value = heightPx;
      uniforms.uPixelRatio.value = pixelRatio;
    },
  };
}
