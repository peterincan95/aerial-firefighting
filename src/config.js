// Tunable look & behaviour. Distances are metres, times are seconds of real (data) time.
export const CONFIG = {
  dataPath: `${import.meta.env.BASE_URL}data/`,   // works from any host folder

  // Scene
  background: '#05070a',
  fogColor: '#05070a',
  fogAmount: 0.17,             // fog density × zoom distance, so haze looks the same at every zoom

  // Terrain
  terrainColor: '#7d8a92',
  terrainBrightness: 0.55,     // multiplier on terrainColor
  verticalExaggeration: 1.5,
  terrainTiles: { wide: 12, narrow: 8 },

  // Sentinel-2 imagery, blended into the terrain colour (before lighting)
  imageryStrength: 0.47,       // 0 = plain terrain colour, 1 = full blend
  imageryBlendMode: 'softLight',  // normal, multiply, screen, overlay, softLight, hardLight, color, luminosity
  imageryBrightness: 1.35,        // multiplier on the imagery before blending
  imagerySaturation: 1.17,      // 0 = greyscale imagery, 1 = original colour
  // each level is split into N × N LOD tiles
  terrainLodSteps: [1, 2, 4],  // mesh resolutions per tile: every Nth height sample
  terrainLodError: 1.5,        // px — max on-screen height error before a finer mesh is used
  terrainLodHysteresis: 0.1,   // fraction of the switch distance, stops flicker at the boundary

  // Airports and runways (only the fields the aircraft used)
  runwayColor: '#e8ecef',
  runwayOpacity: 0.85,         // how strongly runways are painted over the terrain
  airportColor: '#ffffff',
  airportMarkerSize: 14,       // px
  airportMarkerOpacity: 0.8,

  // Lighting
  skyColor: '#c4d3e0',
  groundColor: '#2a3036',
  skyIntensity: 2.7,          // hemisphere sky light (occluded by the AO map)
  sunColor: '#e6eef5',
  sunIntensity: 0.65,          // weak key light so relief stays readable
  aoIntensity: 1.35,              // strength of the baked sky-view occlusion
  exposure: 1.35,

  // Trails. Colours by role, in the order of meta.roles (placeholders until roles are settled):
  // Helicopter, Large Air Tanker, Mapping, Super Scooper, Tactical, Tanker, Very Large Air Tanker
  roleColors: ['#8fd3ff', '#ff4a3d', '#7dff8a', '#ffe14a', '#d79bff', '#ff4a3d', '#ff4a3d'],
  headColor: '#ffffff',
  trailWidth: 3.5,             // px
  headWidthBoost: 1.2,         // extra width at the head (multiplier)
  headLength: 35,              // s — length of the bright streak
  fadeTime: 1800,              // s — time for the trail to decay to its floor
  trailFloor: 0.05,            // remaining brightness of old trail (0–1)
  trailHeadIntensity: 0.85,     // extra brightness at the streak head (stacks additively)

  // Head points
  headPointSize: 12,            // px at the attenuation distance
  headPointIntensity: 1,     // HDR brightness of the head point (drives bloom)
  headAttenDistance: 40000,    // m — heads are headPointSize px at this view depth
  headLinger: 120,             // s — head fades out this long after a track's last fix

  // Bloom
  bloomStrength: 0.15,
  bloomRadius: 0.25,
  bloomThreshold: 0.9,
  bloomResolution: 0.5,        // bloom is computed at this fraction of the canvas size

  // Camera — tilt follows zoom: top-down when zoomed out, tiltMax when zoomed in
  tiltMax: 64,                 // degrees off vertical at full zoom
  tiltStartDistance: 150000,   // m — camera starts tilting when closer than this
  tiltFullDistance: 25000,     // m — camera fully tilted when closer than this
  zoomSpeed: 2.2,              // wheel zoom speed at its fastest (middle of the tilt transition)
  zoomSpeedEnds: 0.35,         // zoom speed at the min / max distances, as a fraction of zoomSpeed
  zoomMomentum: 0.3,           // s — how long a wheel flick keeps zooming (decay time constant)
  northLockTilt: 0.35,         // below this tilt amount (0–1) rotation is off and the view turns north
  northReorientTime: 1.5,        // s — time to swing back to north-up
  minZoomDistance: 1500,       // m from the ground point at screen centre
  maxZoomDistance: 600000,
  startZoomDistance: 70000,
  startAzimuth: 0,             // degrees, 0 = looking north
  nearPlaneFactor: 0.005,      // near plane = zoom distance × this
  farPlaneFactor: 30,          // far plane = zoom distance × this

  // Depth of field — focus = terrain at screen centre; strength follows camera tilt
  dofStrength: 4.3,            // blur per unit of relative distance from focus
  dofMaxBlur: 0.012,           // max blur radius, fraction of screen
  dofAutofocusRadius: 0.12,    // focus on traces this close to centre (fraction of half screen height; 0 = off)
  dofFocusSpeed: 11,           // how quickly focus eases to a new distance

  // Motion blur (camera movement only)
  motionBlur: 1.45,            // fraction of each frame's camera motion smeared
  motionBlurMax: 0.06,         // cap on blur length, fraction of screen

  // Playback (data spans 24 h)
  speeds: [60, 300, 900, 1800, 3600],
  defaultSpeed: 300,
  keyboardStep: 600,           // s per arrow-key press
  timeZone: 'America/Los_Angeles',
  locale: 'en-US',
};
