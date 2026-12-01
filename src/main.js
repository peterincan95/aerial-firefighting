import * as THREE from 'three';

import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { CONFIG } from './config.js';
import { COPY, PANEL_COPY } from './strings.js';
import { createTerrain, BLEND_MODES } from './terrain.js';
import { createTrails } from './trails.js';
import { createHeads } from './heads.js';
import { createAirports } from './airports.js';
import { createAirportLabels } from './labels.js';
import { createDaylight } from './daylight.js';
import { createTimeline } from './timeline.js';
import { createCameraFx } from './fx.js';
import { createCameraRig } from './camera.js';
import './style.css';

document.title = COPY.pageTitle;
document.getElementById('credit').textContent = COPY.dataCredit;
const loadingEl = document.getElementById('loading');
loadingEl.querySelector('.loading-text').textContent = COPY.loading;

async function init() {
  const json = (file) => fetch(CONFIG.dataPath + file).then((r) => r.json());
  const [meta, airportList] = await Promise.all([json('meta.json'), json('airports.json')]);
  const traces = new Float32Array(
    await fetch(CONFIG.dataPath + meta.flights.file).then((r) => r.arrayBuffer()),
  );

  // ---------- Renderer / scene ----------
  const canvas = document.getElementById('scene');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = CONFIG.exposure;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(CONFIG.background);
  scene.fog = new THREE.FogExp2(CONFIG.fogColor, 0);   // density follows zoom (see loop)

  // Everything geographic sits in one group so vertical exaggeration applies uniformly
  const world = new THREE.Group();
  world.scale.y = CONFIG.verticalExaggeration;
  scene.add(world);

  // Soft sky light does most of the work (occluded by the baked sky-view AO map);
  // a weak, high key light from the north-west keeps the relief readable
  const sky = new THREE.HemisphereLight(CONFIG.skyColor, CONFIG.groundColor, CONFIG.skyIntensity);
  scene.add(sky);
  const sun = new THREE.DirectionalLight(CONFIG.sunColor, CONFIG.sunIntensity);
  sun.position.set(-1, 2, -1);
  scene.add(sun);

  // ---------- Content ----------
  const terrain = await createTerrain(meta.terrain);
  world.add(terrain.mesh);

  const airports = createAirports(airportList, terrain);
  world.add(airports.points);

  const trails = createTrails(traces, meta.tracks);
  world.add(trails.mesh, trails.depthMesh);

  const heads = createHeads(traces, meta.tracks);
  world.add(heads.points);

  // ---------- Camera ----------
  // Opening view: top-down over the region, from CONFIG.startTarget / startZoomDistance
  const startPoint = new THREE.Vector3(CONFIG.startTarget.x, 0, CONFIG.startTarget.z);

  const labels = await createAirportLabels(airportList, terrain, renderer);

  const camera = new THREE.PerspectiveCamera(40, 1, 10, 1e6);
  const rig = createCameraRig(camera, canvas, terrain, startPoint);

  // ---------- Post ----------
  const composer = new EffectComposer(renderer);
  const fx = createCameraFx(scene, camera, terrain, traces);   // its first pass renders the scene
  fx.passes.forEach((p) => composer.addPass(p));
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    CONFIG.bloomStrength,
    CONFIG.bloomRadius,
    CONFIG.bloomThreshold,
  );
  // Bloom is a wide blur of the brightest pixels; computing it from a smaller copy of the
  // frame looks almost the same and costs about a third less
  const setBloomSize = bloom.setSize.bind(bloom);
  bloom.setSize = (w, h) => setBloomSize(
    Math.max(1, Math.round(w * CONFIG.bloomResolution)), Math.max(1, Math.round(h * CONFIG.bloomResolution)));
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // ---------- Timeline ----------
  const daylight = createDaylight(sky, sun, meta.startTime);

  const timeline = createTimeline(document.getElementById('timeline'), {
    duration: meta.duration,
    startTime: meta.startTime,
  });

  let frameMs = 0;                     // smoothed frame time, for the dev readout

  // ---------- Appearance panel (dev server only; stripped from production builds) ----------
  if (import.meta.env.DEV) {
    const { createPanel } = await import('./panel.js');
    const terrainBase = new THREE.Color(CONFIG.terrainColor);
    const noop = () => {};
    createPanel(document.getElementById('panel'), [
      { section: PANEL_COPY.sectionLook },
      { key: 'bloomStrength', label: PANEL_COPY.bloomStrength, min: 0, max: 2, step: 0.01,
        apply: (v) => { bloom.strength = v; } },
      { key: 'trailWidth', label: PANEL_COPY.lineThickness, min: 0.5, max: 8, step: 0.1,
        apply: (v) => trails.setWidth(v) },
      { key: 'terrainBrightness', label: PANEL_COPY.terrainBrightness, min: 0.2, max: 2.5, step: 0.01,
        apply: (v) => terrain.materials.forEach((m) => m.color.copy(terrainBase).multiplyScalar(v)) },
      { key: 'verticalExaggeration', label: PANEL_COPY.verticalExaggeration, min: 1, max: 5, step: 0.1,
        apply: (v) => { world.scale.y = v; terrain.setLodScale(); } },
      { key: 'terrainLodError', label: PANEL_COPY.terrainLodError, min: 0.25, max: 10, step: 0.25,
        apply: () => terrain.setLodScale() },
      { key: 'fogAmount', label: PANEL_COPY.fogAmount, min: 0, max: 1, step: 0.01, apply: noop },
      { key: 'exposure', label: PANEL_COPY.exposure, min: 0.3, max: 3, step: 0.05,
        apply: (v) => { renderer.toneMappingExposure = v; } },
      { section: PANEL_COPY.sectionImagery },
      { key: 'imageryBlendMode', label: PANEL_COPY.imageryBlendMode,
        options: BLEND_MODES.map((m) => ({ value: m, label: PANEL_COPY.blendModes[m] })),
        apply: () => terrain.refreshImagery() },
      { key: 'imageryStrength', label: PANEL_COPY.imageryStrength, min: 0, max: 1, step: 0.01,
        apply: () => terrain.refreshImagery() },
      { key: 'imageryBrightness', label: PANEL_COPY.imageryBrightness, min: 0, max: 3, step: 0.01,
        apply: () => terrain.refreshImagery() },
      { key: 'imagerySaturation', label: PANEL_COPY.imagerySaturation, min: 0, max: 2, step: 0.01,
        apply: () => terrain.refreshImagery() },
      { section: PANEL_COPY.sectionTrails },
      { key: 'headLength', label: PANEL_COPY.headLength, min: 5, max: 900, step: 5, apply: () => trails.refresh() },
      { key: 'fadeTime', label: PANEL_COPY.fadeTime, min: 60, max: 14400, step: 60, apply: () => trails.refresh() },
      { key: 'trailFloor', label: PANEL_COPY.trailFloor, min: 0, max: 1, step: 0.01, apply: () => trails.refresh() },
      { key: 'trailHeadIntensity', label: PANEL_COPY.trailHeadIntensity, min: 0, max: 3, step: 0.05,
        apply: () => trails.refresh() },
      { key: 'headPointSize', label: PANEL_COPY.headPointSize, min: 1, max: 30, step: 0.5, apply: () => heads.refresh() },
      { key: 'headPointIntensity', label: PANEL_COPY.headPointIntensity, min: 0, max: 4, step: 0.05,
        apply: () => heads.refresh() },
      { section: PANEL_COPY.sectionAirports },
      { key: 'runwayOpacity', label: PANEL_COPY.runwayOpacity, min: 0, max: 1, step: 0.01, apply: () => airports.refresh() },
      { key: 'airportMarkerSize', label: PANEL_COPY.airportMarkerSize, min: 4, max: 40, step: 1, apply: () => airports.refresh() },
      { key: 'airportMarkerOpacity', label: PANEL_COPY.airportMarkerOpacity, min: 0, max: 1, step: 0.01,
        apply: () => airports.refresh() },
      { key: 'labelSize', label: PANEL_COPY.labelSize, min: 6, max: 40, step: 0.5, apply: noop },
      { key: 'labelGap', label: PANEL_COPY.labelGap, min: 0, max: 30, step: 1, apply: noop },
      { key: 'labelOpacity', label: PANEL_COPY.labelOpacity, min: 0, max: 1, step: 0.01, apply: noop },
      { key: 'labelStandStart', label: PANEL_COPY.labelStandStart, min: 0, max: 1, step: 0.05, apply: noop },
      { key: 'labelStandEnd', label: PANEL_COPY.labelStandEnd, min: 0, max: 1, step: 0.05, apply: noop },
      { section: PANEL_COPY.sectionLighting },
      // sky / sun lights are set every frame by the time-of-day lighting from these values
      { key: 'skyIntensity', label: PANEL_COPY.skyIntensity, min: 0, max: 5, step: 0.05, apply: noop },
      { key: 'sunIntensity', label: PANEL_COPY.sunIntensity, min: 0, max: 4, step: 0.05, apply: noop },
      { key: 'daylightStrength', label: PANEL_COPY.daylightStrength, min: 0, max: 1, step: 0.05, apply: noop },
      { key: 'sunMinElevation', label: PANEL_COPY.sunMinElevation, min: 0, max: 60, step: 1, apply: noop },
      { key: 'aoIntensity', label: PANEL_COPY.aoIntensity, min: 0, max: 1.5, step: 0.05,
        apply: (v) => terrain.materials.forEach((m) => { m.aoMapIntensity = v; }) },
      { section: PANEL_COPY.sectionCamera },
      { key: 'tiltMax', label: PANEL_COPY.tiltMax, min: 0, max: 80, step: 1, apply: noop },
      { key: 'tiltStartDistance', label: PANEL_COPY.tiltStartDistance, min: 5000, max: 400000, step: 1000, apply: noop },
      { key: 'tiltFullDistance', label: PANEL_COPY.tiltFullDistance, min: 1000, max: 200000, step: 500, apply: noop },
      { key: 'zoomSpeed', label: PANEL_COPY.zoomSpeed, min: 0.1, max: 4, step: 0.05, apply: noop },
      { key: 'zoomSpeedEnds', label: PANEL_COPY.zoomSpeedEnds, min: 0.05, max: 1, step: 0.05, apply: noop },
      { key: 'zoomMomentum', label: PANEL_COPY.zoomMomentum, min: 0.02, max: 1.5, step: 0.02, apply: noop },
      { key: 'northLockTilt', label: PANEL_COPY.northLockTilt, min: 0, max: 1, step: 0.05, apply: noop },
      { key: 'northReorientTime', label: PANEL_COPY.northReorientTime, min: 0.5, max: 15, step: 0.5, apply: noop },
      { key: 'minZoomDistance', label: PANEL_COPY.minZoomDistance, min: 200, max: 20000, step: 100, apply: noop },
      { key: 'maxZoomDistance', label: PANEL_COPY.maxZoomDistance, min: 50000, max: 1000000, step: 10000, apply: noop },
      { key: 'startZoomDistance', label: PANEL_COPY.startZoomDistance, min: 1000, max: 600000, step: 1000,
        apply: (v) => rig.setDistance(v) },
      { key: 'startAzimuth', label: PANEL_COPY.startAzimuth, min: -180, max: 180, step: 1,
        apply: (v) => rig.setAzimuth(v) },
      { section: PANEL_COPY.sectionDof },
      { key: 'dofStrength', label: PANEL_COPY.dofStrength, min: 0, max: 20, step: 0.1, apply: noop },
      { key: 'dofMaxBlur', label: PANEL_COPY.dofMaxBlur, min: 0, max: 0.03, step: 0.001, apply: noop },
      { key: 'dofAutofocusRadius', label: PANEL_COPY.dofAutofocusRadius, min: 0, max: 0.5, step: 0.01, apply: noop },
      { key: 'dofFocusSpeed', label: PANEL_COPY.dofFocusSpeed, min: 0.5, max: 20, step: 0.5, apply: noop },
      { section: PANEL_COPY.sectionMotionBlur },
      { key: 'motionBlur', label: PANEL_COPY.motionBlur, min: 0, max: 2, step: 0.05, apply: noop },
      { key: 'motionBlurMax', label: PANEL_COPY.motionBlurMax, min: 0, max: 0.1, step: 0.005, apply: noop },
    ], [
      { label: PANEL_COPY.zoomReadout, get: () => `${Math.round(rig.distance)} m · ${Math.round(rig.tiltAmount * CONFIG.tiltMax)}° · ${rig.zoomSpeed.toFixed(2)}×` },
      { label: PANEL_COPY.dofFocusReadout, get: () => `${fx.focusSource === 'trace' ? '◆ ' : ''}${Math.round(fx.focus)} m · ${Math.round(fx.dofAmount * 100)}%` },
      { label: PANEL_COPY.terrainReadout, get: () => {
        let tris = 0;
        for (const lod of terrain.tiles) {
          const m = lod.levels[lod.getCurrentLevel()].object;
          tris += m.geometry.index.count / 3;
        }
        return `${(tris / 1e6).toFixed(2)} M tris`;
      } },
      { label: PANEL_COPY.sunReadout, get: () => `${daylight.state.elevationDeg.toFixed(1)}°` },
      { label: PANEL_COPY.frameReadout, get: () => `${frameMs.toFixed(1)} ms${fx.motionActive ? ' · blur' : ''}` },
    ]);
  }

  // ---------- Resize ----------
  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pr = renderer.getPixelRatio();
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    trails.setResolution(w * pr, h * pr);
    terrain.setLodScale(h * pr, camera.fov);
    heads.setPixelRatio(pr);
    airports.setPixelRatio(pr);
    labels.setViewportHeight(h * pr);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  // ---------- Loop ----------
  const timer = new THREE.Timer();
  timer.connect(document);
  renderer.setAnimationLoop((now) => {
    timer.update(now);
    const rawDt = timer.getDelta();
    frameMs += (rawDt * 1000 - frameMs) * 0.05;
    const dt = Math.min(rawDt, 0.1);
    const t = timeline.tick(dt);
    trails.setTime(t);
    heads.setTime(t);
    daylight.update(t);
    rig.update(dt);
    scene.fog.density = CONFIG.fogAmount / rig.distance;
    fx.update(dt, rig.tiltAmount, rig.distance, t);
    composer.render();
    // Labels go on top of the finished frame, untouched by post-processing
    labels.update(camera, rig.tiltAmount, rig.azimuth);
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(labels.scene, camera);
    renderer.autoClear = true;
  });

  loadingEl.hidden = true;

  // Handy for tuning from the dev console (dev server only)
  if (import.meta.env.DEV) {
    window.__viz = { scene, camera, rig, terrain, trails, heads, airports, labels, daylight, timeline, bloom, fx, meta, renderer, composer, world, CONFIG };
  }
}

init().catch((err) => {
  console.error(err);
  loadingEl.querySelector('.loading-text').textContent = COPY.loadError;
});
