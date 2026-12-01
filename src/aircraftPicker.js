import * as THREE from 'three';
import { CONFIG } from './config.js';

// Pointing at aircraft in the scene. Each frame the flying aircraft are projected to the
// screen and the one nearest the pointer (within hoverRadius px) gets a white ring. A click
// on it calls onSelect(callsign), a double-click onDoubleSelect(callsign). Picking runs every
// frame, not only on pointer moves, because the aircraft move under a still pointer.

const DRAG_PX = 5;                   // a press that moves further than this is a drag, not a click

export function createAircraftPicker(canvas, ring, { camera, heads, tracks, onSelect, onDoubleSelect }) {
  const v = new THREE.Vector3();
  const pointer = { x: 0, y: 0, inside: false };
  let press = null;                  // { x, y, moved } while a button is down
  let hovered = null;                // index into tracks
  let shown = false;

  function refresh() {
    ring.style.setProperty('--ring-size', `${CONFIG.hoverRingSize}px`);
    ring.style.setProperty('--ring-width', `${CONFIG.hoverRingWidth}px`);
  }
  refresh();

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener('pointermove', (e) => {
    const p = local(e);
    pointer.x = p.x; pointer.y = p.y; pointer.inside = true;
    if (press && Math.hypot(p.x - press.x, p.y - press.y) > DRAG_PX) press.moved = true;
  });
  canvas.addEventListener('pointerleave', () => { pointer.inside = false; });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) press = { ...local(e), moved: false };
  }, { capture: true });
  window.addEventListener('pointerup', () => { setTimeout(() => { press = null; }, 0); });

  const target = () => (hovered !== null && !(press && press.moved) ? tracks[hovered].callsign : null);
  canvas.addEventListener('click', (e) => {
    if (e.button !== 0 || press?.moved) return;
    const cs = target();
    if (cs) onSelect?.(cs);
  });
  canvas.addEventListener('dblclick', () => {
    const cs = target();
    if (cs) onDoubleSelect?.(cs);
  });

  function show(on) {
    if (on === shown) return;
    shown = on;
    ring.classList.toggle('on', on);
    canvas.style.cursor = on ? 'pointer' : '';
  }

  function update(t) {
    // No hover while dragging the map
    if (!pointer.inside || (press && press.moved)) { hovered = null; show(false); return; }
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const m = heads.points.matrixWorld;
    const reach = CONFIG.hoverRadius;
    let best = reach * reach;
    let bx = 0;
    let by = 0;
    hovered = null;
    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i];
      // Only aircraft in the air (the ones in the list), not heads lingering after landing
      if (t < tr.tStart || t > tr.tEnd || heads.alphas[i] <= 0) continue;
      v.fromArray(heads.positions, i * 3).applyMatrix4(m).project(camera);
      if (v.z < -1 || v.z > 1) continue;
      const sx = (v.x + 1) * 0.5 * w;
      const sy = (1 - v.y) * 0.5 * h;
      const d2 = (sx - pointer.x) ** 2 + (sy - pointer.y) ** 2;
      if (d2 < best) { best = d2; hovered = i; bx = sx; by = sy; }
    }
    if (hovered !== null) ring.style.transform = `translate(${bx}px, ${by}px)`;
    show(hovered !== null);
  }

  return {
    update,
    refresh,
    get hovered() { return hovered === null ? null : tracks[hovered].callsign; },
  };
}
