import * as THREE from 'three';

import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { CONFIG } from './config.js';
import { COPY, PANEL_COPY } from './strings.js';
import { createTerrain, BLEND_MODES } from './terrain.js';
import { createTrails } from './trails.js';
import { createHeads } from './heads.js';
import { createColorBy, schemeOptions } from './colorBy.js';
import { createAirports } from './airports.js';
import { createLabels } from './labels.js';
import { createDips } from './dips.js';
import { createBackground } from './background.js';
import { createDaylight } from './daylight.js';
import { createPerimeters } from './perimeters.js';
import { createTimeline } from './timeline.js';
import { createAircraftList } from './aircraftList.js';
import { createAircraftPicker } from './aircraftPicker.js';
import { createInfo } from './info.js';
import { createCameraFx } from './fx.js';
import { createCameraRig } from './camera.js';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
import '@fontsource/roboto-condensed/500.css';   // airport labels
import './style.css';

document.title = COPY.pageTitle;
// Byline above the data credit
const creditEl = document.getElementById('credit');
for (const text of [COPY.byline, COPY.dataCredit]) {
  const line = document.createElement('span');
  line.textContent = text;
  creditEl.appendChild(line);
}
const loadingEl = document.getElementById('loading');
loadingEl.querySelector('.loading-text').textContent = COPY.loading;

async function init() {
  const json = (file) => fetch(CONFIG.dataPath + file).then((r) => r.json());
  const bin = (file) => fetch(CONFIG.dataPath + file).then((r) => r.arrayBuffer());
  const [meta, airportList, perimeterInfo, places, dipSites] = await Promise.all([
    json('meta.json'), json('airports.json'), json('perimeters.json'), json('places.json'), json('dips.json'),
  ]);
  const perimeterData = bin(perimeterInfo.file);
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
  scene.fog = new THREE.FogExp2(CONFIG.fogColor, 0);   // density follows zoom (see loop)
  const background = createBackground(scene);           // also sets the fog colour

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

  const perimeters = createPerimeters(terrain, perimeterInfo, await perimeterData);

  const airports = createAirports(airportList, terrain);
  world.add(airports.points);

  const dips = createDips(dipSites, terrain);
  world.add(dips.points);

  const colorBy = createColorBy(traces, meta.tracks);
  const trails = createTrails(traces, meta.tracks, colorBy);
  world.add(trails.mesh, trails.depthMesh);

  const heads = createHeads(traces, meta.tracks, colorBy);
  world.add(heads.points);

  // ---------- Camera ----------
  // Opening view: top-down over the region, from CONFIG.startTarget / startZoomDistance
  const startPoint = new THREE.Vector3(CONFIG.startTarget.x, 0, CONFIG.startTarget.z);

  const labels = await createLabels(airportList, places, terrain, renderer);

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
    onSeek: (t) => aircraftList.seek(t),   // user input only, so the list exists by then
  });

  // ---------- Aircraft list, follow camera, zoom to fire ----------
  const followPos = new THREE.Vector3();
  const aircraftList = createAircraftList(document.getElementById('aircraft'), {
    traces,
    tracks: meta.tracks,
    roles: meta.roles,
    colorBy,
    onPin(callsign) {
      if (!callsign) { rig.stopFollowing(); return; }
      rig.follow((out) => {
        aircraftList.positionOf(callsign, timeline.state.time, followPos);
        return out.set(followPos.x, followPos.y * world.scale.y, followPos.z);
      }, CONFIG.followDistance, () => aircraftList.unpin());
    },
  });
  const picker = createAircraftPicker(canvas, document.getElementById('hover-ring'), {
    camera,
    heads,
    tracks: meta.tracks,
    onSelect: (callsign) => aircraftList.open(callsign),
    onDoubleSelect: (callsign) => aircraftList.pin(callsign),
  });
  rig.setKeepOnPress(() => picker.hovered !== null);
  const fireBtn = document.getElementById('fire-btn');
  fireBtn.setAttribute('aria-label', COPY.zoomToFireLabel);
  fireBtn.title = COPY.zoomToFireLabel;
  fireBtn.addEventListener('click', () => {
    aircraftList.unpin();
    rig.flyTo(CONFIG.fireViewTarget.x, CONFIG.fireViewTarget.z, CONFIG.fireViewDistance);
  });

  let frameMs = 0;                     // smoothed frame time, for the dev readout

  // ---------- Appearance panel (dev server only; stripped from production builds) ----------
  if (import.meta.env.DEV) {
    const { createPanel } = await import('./panel.js');
    const terrainBase = new THREE.Color(CONFIG.terrainColor);
    const noop = () => {};
    const P = PANEL_COPY;
    const km = { scale: 0.001, unit: 'km' };
    const pct = { scale: 100, unit: '%' };
    createPanel(document.getElementById('panel'), [
      { id: 'terrain', title: P.groupTerrain, controls: [
        { key: 'verticalExaggeration', label: P.verticalExaggeration, min: 1, max: 5, step: 0.1, unit: '×',
          apply: (v) => { world.scale.y = v; terrain.setLodScale(); } },
        { key: 'terrainBrightness', label: P.terrainBrightness, min: 0.2, max: 2.5, step: 0.01, unit: '×',
          apply: (v) => terrain.materials.forEach((m) => m.color.copy(terrainBase).multiplyScalar(v)) },
        { key: 'aoIntensity', label: P.aoIntensity, min: 0, max: 1.5, step: 0.05, unit: '×',
          apply: (v) => terrain.materials.forEach((m) => { m.aoMapIntensity = v; }) },
        { key: 'terrainLodError', label: P.terrainLodError, min: 0.25, max: 10, step: 0.25, unit: 'px',
          apply: () => terrain.setLodScale() },
      ] },
      { id: 'imagery', title: P.groupImagery, controls: [
        { key: 'imageryBlendMode', label: P.imageryBlendMode,
          options: BLEND_MODES.map((m) => ({ value: m, label: P.blendModes[m] })),
          apply: () => terrain.refreshImagery() },
        { key: 'imageryStrength', label: P.imageryStrength, min: 0, max: 1, step: 0.01, ...pct, apply: noop },
        { key: 'imageryStrengthOverview', label: P.imageryStrengthOverview, min: 0, max: 1, step: 0.01, ...pct,
          apply: noop },
        { key: 'imageryBrightness', label: P.imageryBrightness, min: 0, max: 3, step: 0.01, unit: '×',
          apply: () => terrain.refreshImagery() },
        { key: 'imagerySaturation', label: P.imagerySaturation, min: 0, max: 2, step: 0.01, unit: '×',
          apply: () => terrain.refreshImagery() },
      ] },
      { id: 'water', title: P.groupWater, controls: [
        { key: 'waterColor', label: P.waterColor, color: true, apply: () => terrain.refreshWater() },
        { key: 'waterImageryStrength', label: P.waterImageryStrength, min: 0, max: 1, step: 0.01, ...pct,
          apply: () => terrain.refreshWater() },
        { key: 'waterRoughness', label: P.waterRoughness, min: 0.05, max: 1, step: 0.01,
          apply: () => terrain.refreshWater() },
        { key: 'waterSheen', label: P.waterSheen, min: 0, max: 2, step: 0.01, apply: () => terrain.refreshWater() },
      ] },
      // sky / sun lights are set every frame by the time-of-day lighting, from these values
      { id: 'lighting', title: P.groupLighting, controls: [
        { key: 'exposure', label: P.exposure, min: 0.3, max: 3, step: 0.05, unit: '×',
          apply: (v) => { renderer.toneMappingExposure = v; background.refresh(); } },
        { key: 'backgroundCenter', label: P.backgroundCenter, color: true, apply: () => background.refresh() },
        { key: 'backgroundEdge', label: P.backgroundEdge, color: true, apply: () => background.refresh() },
        { key: 'fogColor', label: P.fogColor, color: true, apply: () => background.refresh() },
        { key: 'skyIntensity', label: P.skyIntensity, min: 0, max: 5, step: 0.05, apply: noop },
        { key: 'sunIntensity', label: P.sunIntensity, min: 0, max: 4, step: 0.05, apply: noop },
        { key: 'daylightStrength', label: P.daylightStrength, min: 0, max: 1, step: 0.05, ...pct, apply: noop },
        { key: 'sunMinElevation', label: P.sunMinElevation, min: 0, max: 60, step: 1, unit: '°', apply: noop },
        { key: 'fogAmount', label: P.fogAmount, min: 0, max: 1, step: 0.01, apply: noop },
      ], readouts: [
        { label: P.sunReadout, get: () => `${daylight.state.elevationDeg.toFixed(1)}°` },
      ] },
      { id: 'trails', title: P.groupTrails, controls: [
        { key: 'trailWidth', label: P.trailWidth, min: 0.5, max: 8, step: 0.1, unit: 'px',
          apply: (v) => trails.setWidth(v) },
        { key: 'headLength', label: P.headLength, min: 5, max: 900, step: 5, unit: 's', apply: () => trails.refresh() },
        { key: 'trailHeadIntensity', label: P.trailHeadIntensity, min: 0, max: 3, step: 0.05,
          apply: () => trails.refresh() },
        { key: 'fadeTime', label: P.fadeTime, min: 60, max: 14400, step: 60, scale: 1 / 60, unit: 'min',
          apply: () => trails.refresh() },
        { key: 'trailFloor', label: P.trailFloor, min: 0, max: 1, step: 0.01, ...pct, apply: () => trails.refresh() },
        { key: 'trailLifetime', label: P.trailLifetime, min: 1800, max: 59400, step: 1800, scale: 1 / 3600, unit: 'h',
          apply: () => trails.refresh() },
        { key: 'headPointSize', label: P.headPointSize, min: 1, max: 30, step: 0.5, unit: 'px', apply: () => heads.refresh() },
        { key: 'headPointIntensity', label: P.headPointIntensity, min: 0, max: 4, step: 0.05,
          apply: () => heads.refresh() },
        { key: 'hoverRadius', label: P.hoverRadius, min: 4, max: 40, step: 1, unit: 'px', apply: () => {} },
        { key: 'hoverRingSize', label: P.hoverRingSize, min: 8, max: 60, step: 1, unit: 'px', apply: () => picker.refresh() },
        { key: 'hoverRingWidth', label: P.hoverRingWidth, min: 0.5, max: 6, step: 0.5, unit: 'px', apply: () => picker.refresh() },
      ] },
      { id: 'aircraftColours', title: P.groupAircraftColours,
        controls: meta.roles.map((role, i) => ({
          key: 'roleColors', index: i, label: role, color: true,
          apply: () => { trails.refresh(); heads.refresh(); aircraftList.refreshColours(); },
        })) },
      { id: 'colourSchemes', title: P.groupColourSchemes, controls: [
        ...['altitude', 'speed'].map((v) => ({
          key: `${v}Scheme`, label: P[`${v}Scheme`],
          options: schemeOptions().map((name) => ({
            value: name, label: name.endsWith('_r') ? `${name.slice(0, -2)} ${P.reversed}` : name })),
          apply: () => colorBy.refresh(),
        })),
        { key: 'colorAltitudeMax', label: P.colorAltitudeMax, min: 2000, max: 40000, step: 1000, unit: 'ft',
          apply: () => colorBy.refresh() },
        { key: 'colorSpeedMax', label: P.colorSpeedMax, min: 50, max: 600, step: 10, unit: 'kt',
          apply: () => colorBy.refresh() },
      ] },
      { id: 'airports', title: P.groupAirports, controls: [
        { key: 'runwayOpacity', label: P.runwayOpacity, min: 0, max: 1, step: 0.01, ...pct, apply: () => airports.refresh() },
        { key: 'airportMarkerSize', label: P.airportMarkerSize, min: 4, max: 40, step: 1, unit: 'px',
          apply: () => airports.refresh() },
        { key: 'airportMarkerOpacity', label: P.airportMarkerOpacity, min: 0, max: 1, step: 0.01, ...pct,
          apply: () => airports.refresh() },
        { key: 'labelSize', label: P.labelSize, min: 6, max: 40, step: 0.5, unit: 'px', apply: noop },
        { key: 'labelGap', label: P.labelGap, min: 0, max: 30, step: 1, unit: 'px', apply: noop },
        { key: 'labelOpacity', label: P.labelOpacity, min: 0, max: 1, step: 0.01, ...pct, apply: noop },
        { key: 'labelStandStart', label: P.labelStandStart, min: 0, max: 1, step: 0.05, ...pct, apply: noop },
        { key: 'labelStandEnd', label: P.labelStandEnd, min: 0, max: 1, step: 0.05, ...pct, apply: noop },
      ] },
      { id: 'dips', title: P.groupDips, controls: [
        { key: 'dipColor', label: P.dipColor, color: true, apply: () => dips.refresh() },
        { key: 'dipMarkerSize', label: P.dipMarkerSize, min: 4, max: 40, step: 1, unit: 'px', apply: () => dips.refresh() },
        { key: 'dipMarkerOpacity', label: P.dipMarkerOpacity, min: 0, max: 1, step: 0.01, ...pct,
          apply: () => dips.refresh() },
        { key: 'dipFadeStart', label: P.dipFadeStart, min: 5000, max: 280000, step: 5000, scale: 1 / 1000, unit: 'km',
          apply: noop },
        { key: 'dipFadeEnd', label: P.dipFadeEnd, min: 1500, max: 280000, step: 500, scale: 1 / 1000, unit: 'km',
          apply: noop },
      ] },
      { id: 'places', title: P.groupPlaces, controls: [
        { key: 'placeLabelOpacity', label: P.placeLabelOpacity, min: 0, max: 1, step: 0.01, ...pct, apply: noop },
        { key: 'placeMajorCount', label: P.placeMajorCount, min: 0, max: places.major.length, step: 1, apply: noop },
        { key: 'placeMajorSize', label: P.placeMajorSize, min: 6, max: 40, step: 0.5, unit: 'px', apply: noop },
        { key: 'placeMinorCount', label: P.placeMinorCount, min: 0, max: places.minor.length, step: 1, apply: noop },
        { key: 'placeMinorSize', label: P.placeMinorSize, min: 6, max: 40, step: 0.5, unit: 'px', apply: noop },
        { key: 'placeMinorDistance', label: P.placeMinorDistance, min: 5000, max: 280000, step: 5000,
          scale: 1 / 1000, unit: 'km', apply: noop },
      ] },
      { id: 'perimeters', title: P.groupPerimeters, controls: [
        { key: 'perimeterFillColor', label: P.perimeterFillColor, color: true, apply: () => perimeters.refresh() },
        { key: 'perimeterFillOpacity', label: P.perimeterFillOpacity, min: 0, max: 1, step: 0.01, ...pct,
          apply: () => perimeters.refresh() },
        { key: 'perimeterStrokeColor', label: P.perimeterStrokeColor, color: true, apply: () => perimeters.refresh() },
        { key: 'perimeterStrokeOpacity', label: P.perimeterStrokeOpacity, min: 0, max: 1, step: 0.01, ...pct,
          apply: () => perimeters.refresh() },
        { key: 'perimeterStrokeWidth', label: P.perimeterStrokeWidth, min: 0, max: 10, step: 0.25, unit: 'px',
          apply: () => perimeters.refresh() },
        { key: 'perimeterEmissive', label: P.perimeterEmissive, min: 0, max: 4, step: 0.05,
          apply: () => perimeters.refresh() },
        { key: 'perimeterBlendMode', label: P.perimeterBlendMode,
          options: BLEND_MODES.map((m) => ({ value: m, label: P.blendModes[m] })),
          apply: () => perimeters.refresh() },
        { key: 'perimeterBlendTime', label: P.perimeterBlendTime, min: 0, max: 21600, step: 300, scale: 1 / 60,
          unit: 'min', apply: noop },
      ], readouts: [
        { label: P.perimeterReadout, get: () => perimeters.describe(timeline.state.time) },
      ] },
      { id: 'tilt', title: P.groupTilt, controls: [
        { key: 'tiltMax', label: P.tiltMax, min: 0, max: 80, step: 1, unit: '°', apply: noop },
        { key: 'tiltStartDistance', label: P.tiltStartDistance, min: 5000, max: 400000, step: 1000, ...km, apply: noop },
        { key: 'tiltFullDistance', label: P.tiltFullDistance, min: 1000, max: 200000, step: 500, ...km, apply: noop },
        { key: 'northLockTilt', label: P.northLockTilt, min: 0, max: 1, step: 0.05, ...pct, apply: noop },
        { key: 'northReorientTime', label: P.northReorientTime, min: 0.5, max: 15, step: 0.5, unit: 's', apply: noop },
      ] },
      { id: 'zoom', title: P.groupZoom, controls: [
        { key: 'startZoomDistance', label: P.startZoomDistance, min: 1000, max: 600000, step: 1000, ...km,
          apply: (v) => rig.setDistance(v) },
        { key: 'minZoomDistance', label: P.minZoomDistance, min: 200, max: 20000, step: 100, ...km, apply: noop },
        { key: 'maxZoomDistance', label: P.maxZoomDistance, min: 50000, max: 1000000, step: 10000, ...km, apply: noop },
        { key: 'zoomSpeed', label: P.zoomSpeed, min: 0.1, max: 4, step: 0.05, unit: '×', apply: noop },
        { key: 'zoomSpeedEnds', label: P.zoomSpeedEnds, min: 0.05, max: 1, step: 0.05, ...pct, apply: noop },
        { key: 'zoomMomentum', label: P.zoomMomentum, min: 0.02, max: 1.5, step: 0.02, unit: 's', apply: noop },
        { key: 'touchZoomSpeed', label: P.touchZoomSpeed, min: 0.25, max: 3, step: 0.05, unit: '×', apply: noop },
        { key: 'touchTwistSpeed', label: P.touchTwistSpeed, min: 0.25, max: 3, step: 0.05, unit: '×', apply: noop },
      ] },
      { id: 'effects', title: P.groupEffects, controls: [
        { key: 'bloomStrength', label: P.bloomStrength, min: 0, max: 2, step: 0.01,
          apply: (v) => { bloom.strength = v; } },
        { key: 'dofStrength', label: P.dofStrength, min: 0, max: 20, step: 0.1, apply: noop },
        { key: 'dofMaxBlur', label: P.dofMaxBlur, min: 0, max: 0.03, step: 0.001, ...pct, apply: noop },
        { key: 'dofAutofocusRadius', label: P.dofAutofocusRadius, min: 0, max: 0.5, step: 0.01, ...pct, apply: noop },
        { key: 'dofFocusSpeed', label: P.dofFocusSpeed, min: 0.5, max: 20, step: 0.5, apply: noop },
        { key: 'motionBlur', label: P.motionBlur, min: 0, max: 2, step: 0.05, ...pct, apply: noop },
        { key: 'motionBlurMax', label: P.motionBlurMax, min: 0, max: 0.1, step: 0.005, ...pct, apply: noop },
      ] },
      { id: 'stats', title: P.groupStats, readouts: [
        { label: P.zoomReadout, get: () => `${(rig.distance / 1000).toFixed(1)} km · ${Math.round(rig.tiltAmount * CONFIG.tiltMax)}° · ${rig.zoomSpeed.toFixed(2)}×` },
        { label: P.dofFocusReadout, get: () => `${fx.focusSource === 'trace' ? '◆ ' : ''}${(fx.focus / 1000).toFixed(1)} km · ${Math.round(fx.dofAmount * 100)}%` },
        { label: P.terrainReadout, get: () => {
          let tris = 0;
          for (const lod of terrain.tiles) {
            const m = lod.levels[lod.getCurrentLevel()].object;
            tris += m.geometry.index.count / 3;
          }
          return `${(tris / 1e6).toFixed(2)} M`;
        } },
        { label: P.frameReadout, get: () => `${frameMs.toFixed(1)} ms${fx.motionActive ? ' · blur' : ''}` },
      ] },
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
    dips.setViewport(h * pr, pr);
    background.setSize(w * pr, h * pr);
    perimeters.setPixelRatio(pr);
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
    perimeters.setTime(t);
    aircraftList.update(t);
    daylight.update(t);
    terrain.update(rig.tiltAmount, sky);
    rig.update(dt);
    scene.fog.density = CONFIG.fogAmount / rig.distance;
    dips.setZoom(rig.distance);
    fx.update(dt, rig.tiltAmount, rig.distance, t);
    composer.render();
    // Labels go on top of the finished frame, untouched by post-processing
    labels.update(camera, rig.tiltAmount, rig.azimuth, rig.distance, fx.dof);
    picker.update(t);
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(labels.scene, camera);
    renderer.autoClear = true;
  });

  loadingEl.hidden = true;
  // The info window opens first; playback starts when it's first closed
  let started = false;
  const info = createInfo(document.getElementById('info'), document.getElementById('info-btn'), {
    onClose() {
      if (started) return;
      started = true;
      if (CONFIG.autoplay) timeline.setPlaying(true);
    },
  });
  info.open();

  // Handy for tuning from the dev console (dev server only)
  if (import.meta.env.DEV) {
    window.__viz = { scene, camera, rig, terrain, trails, heads, colorBy, airports, labels, daylight, perimeters, dips, timeline, aircraftList, picker, bloom, fx, meta, renderer, composer, world, CONFIG };
  }
}

init().catch((err) => {
  console.error(err);
  loadingEl.querySelector('.loading-text').textContent = COPY.loadError;
});
