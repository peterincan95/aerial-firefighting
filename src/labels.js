import * as THREE from 'three';
import { CONFIG } from './config.js';

// Map labels: airport names, and place names (public/data/places.json) in two tiers that
// come in as you zoom: the biggest cities always, and more cities near the fire closer in. Each is a textured quad of constant screen size, hinged
// at its bottom edge: standing upright (a vertical billboard turned to face the camera) when
// the view is tilted, and lying flat on the ground in the top-down overview, with a smooth
// hinge between the two as the tilt changes. Airport labels sit just above their marker; place
// labels are centred on their point.
//
// Labels live in their own scene, drawn straight to the screen after post-processing, so they
// stay crisp and pure white: no tone mapping, bloom, depth of field or motion blur, and never
// hidden by terrain.

const TEXT_PX = 96;          // texture resolution: text height in canvas pixels

function drawLabel(text, family) {
  const font = `${CONFIG.labelFontWeight} ${TEXT_PX}px ${family}`;
  const pad = Math.ceil(TEXT_PX * 0.35);            // room for the shadow
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = font;
  const width = Math.ceil(measure.measureText(text).width) + pad * 2;
  const height = Math.ceil(TEXT_PX * 1.25) + pad * 2;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = `rgba(0, 0, 0, ${CONFIG.labelShadow})`;
  ctx.shadowBlur = TEXT_PX * 0.18;
  ctx.fillText(text, width / 2, height / 2);
  // one unit = the font size, so CONFIG.labelSize is the on-screen font size in px
  return { canvas, aspect: width / height, unitsTall: height / TEXT_PX, padUnits: pad / TEXT_PX };
}

const smoothstep = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / Math.max(b - a, 1e-6), 0), 1);
  return t * t * (3 - 2 * t);
};

// Per kind: font size, how many of the candidates show, and the zoom distance below which they
// show (null = always). Candidates are in priority order within a kind. Airport labels have
// their own typeface and stand up when tilted; place labels always lie flat on the ground.
const PLACE = { font: 'labelFont', opacity: 'placeLabelOpacity', flat: true };
const KINDS = {
  major: { ...PLACE, size: 'placeMajorSize', count: 'placeMajorCount', within: null },
  airport: { font: 'airportLabelFont', opacity: 'labelOpacity', flat: false, size: 'labelSize', count: null, within: null },
  minor: { ...PLACE, size: 'placeMinorSize', count: 'placeMinorCount', within: 'placeMinorDistance' },
};

export async function createLabels(airports, places, terrain, renderer) {
  // The canvas needs the font loaded before drawing
  try {
    await Promise.all([CONFIG.labelFont, CONFIG.airportLabelFont]
      .map((f) => document.fonts.load(`${CONFIG.labelFontWeight} ${TEXT_PX}px ${f}`)));
  } catch { /* use fallback */ }

  const scene = new THREE.Scene();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  // Overlaps are settled in this order: big cities, airports, other cities
  const items = [
    ...places.major.map((p, rank) => ({ ...p, kind: 'major', rank })),
    ...airports.map((a, rank) => ({ ...a, kind: 'airport', rank })),
    ...places.minor.map((p, rank) => ({ ...p, kind: 'minor', rank })),
  ];
  const labels = items.map((a) => {
    const { canvas, aspect, unitsTall, padUnits } = drawLabel(a.name, CONFIG[KINDS[a.kind].font]);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = maxAniso;
    const material = new THREE.MeshBasicMaterial({
      map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      opacity: 0,
    });
    // Quad sized in font-size units; its bottom edge (less the shadow padding) on the hinge
    const geom = new THREE.PlaneGeometry(aspect * unitsTall, unitsTall);
    geom.translate(0, unitsTall / 2 - padUnits, 0);
    const mesh = new THREE.Mesh(geom, material);
    const hinge = new THREE.Object3D();
    hinge.rotation.order = 'YXZ';
    hinge.add(mesh);
    hinge.userData.anchor = new THREE.Vector3(a.x, terrain.heightAt(a.x, a.z) ?? a.elevation ?? 0, a.z);
    scene.add(hinge);
    // Corners of the text itself (inside the shadow padding), for overlap tests
    const hw = aspect * unitsTall / 2 - padUnits;
    const corners = [[-hw, 0], [hw, 0], [-hw, unitsTall - 2 * padUnits], [hw, unitsTall - 2 * padUnits]]
      .map(([x, y]) => new THREE.Vector3(x, y, 0));
    const textUnits = unitsTall - 2 * padUnits;
    return { hinge, mesh, material, corners, kind: KINDS[a.kind], marker: a.kind === 'airport', rank: a.rank,
      textUnits, shown: 0, wanted: false };
  });

  let viewportPx = 1;
  let last = performance.now();
  const v = new THREE.Vector3();
  const placed = [];

  return {
    scene,
    setViewportHeight(px) { viewportPx = px; },
    // tilt: 0 top-down … 1 fully tilted; azimuth: camera heading (radians); distance: zoom
    // distance (m). Labels are in priority order. A label that would overlap one already placed
    // fades out, and fades back in when there's room.
    update(camera, tilt, azimuth, distance) {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const stand = smoothstep(CONFIG.labelStandStart, CONFIG.labelStandEnd, tilt);
      const lay = -(1 - stand) * Math.PI / 2;
      const pxToWorld = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / viewportPx;
      const pr = renderer.getPixelRatio();
      // gap from the marker centre to the text, in font-size units
      const gap = (CONFIG.airportMarkerSize * 0.45 + CONFIG.labelGap) / CONFIG.labelSize;
      for (const label of labels) {
        const { hinge, mesh, kind } = label;
        label.wanted = (!kind.count || label.rank < CONFIG[kind.count])
          && (!kind.within || distance <= CONFIG[kind.within]);
        if (!label.wanted && label.shown < 0.003) continue;
        const anchor = hinge.userData.anchor;
        hinge.position.set(anchor.x, anchor.y * CONFIG.verticalExaggeration, anchor.z);
        const depth = v.copy(hinge.position).applyMatrix4(camera.matrixWorldInverse).z;
        hinge.scale.setScalar(Math.max(-depth, 1) * pxToWorld * CONFIG[kind.size] * pr);
        hinge.rotation.set(kind.flat ? -Math.PI / 2 : lay, azimuth, 0);
        mesh.position.y = label.marker ? gap : -label.textUnits / 2;
      }

      placed.length = 0;
      const pad = CONFIG.labelPadding;
      const fade = 1 - Math.exp(-dt / Math.max(CONFIG.labelFadeTime / 3, 1e-3));
      for (const label of labels) {
        // Labels of a tier that's off at this zoom fade out and take no room
        if (!label.wanted) {
          label.shown += (0 - label.shown) * fade;
          label.material.opacity = label.shown * CONFIG[label.kind.opacity];
          label.hinge.visible = label.material.opacity > 0.003;
          continue;
        }
        label.hinge.updateMatrixWorld(true);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, behind = false;
        for (const c of label.corners) {
          v.copy(c).applyMatrix4(label.mesh.matrixWorld).project(camera);
          if (v.z > 1) behind = true;
          x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x);
          y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
        }
        // NDC → px (y scale uses the same px so padding is uniform)
        const sx = viewportPx * camera.aspect / 2, sy = viewportPx / 2;
        const box = [x0 * sx - pad, y0 * sy - pad, x1 * sx + pad, y1 * sy + pad];
        const hit = behind || placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
        if (!hit) placed.push(box);
        label.shown += ((hit ? 0 : 1) - label.shown) * fade;
        label.material.opacity = label.shown * CONFIG[label.kind.opacity];
        label.hinge.visible = label.material.opacity > 0.003;
      }
    },
  };
}
