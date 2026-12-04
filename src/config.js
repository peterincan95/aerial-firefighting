// Tunable look & behaviour. Distances are metres, times are seconds of real (data) time.
export const CONFIG = {
  dataPath: `${import.meta.env.BASE_URL}data/`,   // works from any host folder

  // Scene
  // Background: radial gradient from the bottom middle of the screen to the far corners. These
  // and the fog colour are the colours as they appear on screen (tone mapping is undone first).
  backgroundCenter: '#232527',
  backgroundEdge: '#161a1e',
  fogColor: '#161a1e',         // what distant terrain fades into
  fogAmount: 0.17,             // fog density × zoom distance, so haze looks the same at every zoom

  // Terrain
  terrainColor: '#7d8a92',
  terrainBrightness: 0.55,     // multiplier on terrainColor
  verticalExaggeration: 1.5,
  terrainTiles: { wide: 12, narrow: 8 },

  // Sentinel-2 imagery, blended into the terrain colour (before lighting)
  imageryStrength: 0.47,       // 0 = plain terrain colour, 1 = full blend (close up, fully tilted)
  imageryStrengthOverview: 0.04,  // blend strength in the top-down overview; eased with tilt
  imageryBlendMode: 'softLight',  // normal, multiply, screen, overlay, softLight, hardLight, color, luminosity
  imageryBrightness: 1.35,        // multiplier on the imagery before blending
  imagerySaturation: 1.17,      // 0 = greyscale imagery, 1 = original colour

  // Water (from the water mask): own colour, imagery influence, sun glint and sky sheen
  waterColor: '#14334d',
  waterImageryStrength: 0,  // how much of the imagery shows through on the water
  waterRoughness: 0.31,        // lower = tighter, brighter sun glint
  waterSheen: 0.41,             // strength of the sky reflected at grazing angles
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
  // Airport labels: upright billboards when tilted, lying on the ground in the overview
  labelFont: "Roboto, sans-serif",   // place labels; bundled (@fontsource/roboto), like the rest of the UI
  airportLabelFont: "'Roboto Condensed', sans-serif",   // bundled (@fontsource/roboto-condensed)
  labelFontWeight: 500,
  labelSize: 16,               // px — font size
  labelGap: 4,                 // px between the marker and the text
  labelOpacity: 1,
  labelShadow: 0.6,            // opacity of the soft dark shadow behind the text
  labelPadding: 6,             // px — labels closer than this to a busier airport's label hide
  labelFadeTime: 0.4,          // s — fade when a label hides or reappears
  labelStandStart: 0.35,       // tilt amount (0–1) where labels start to stand up…
  labelStandEnd: 0.8,          // …and where they're fully upright

  // Helicopter dip sites (dips.json): droplet markers, no labels
  dipColor: '#ffffff',
  dipMarkerSize: 16,           // px
  dipMarkerOpacity: 0.7,
  dipFadeStart: 70000,         // m — droplets start to appear when zoomed in closer than this…
  dipFadeEnd: 40000,           // m — …and are at full opacity closer than this

  // Place labels (places.json): always flat on the ground, in labelFont. Counts take the first
  // N candidates of each tier; distances are the zoom distance below which a tier shows.
  placeLabelOpacity: 0.7,
  placeMajorCount: 6,          // most populous cities in the scene, always shown
  placeMajorSize: 18,          // px
  placeMinorCount: 8,          // most populous cities near the fire
  placeMinorSize: 14,          // px
  placeMinorDistance: 120000,  // m

  // Fire perimeters, draped on the terrain and morphing from one mapped version to the next
  perimeterFillColor: '#6e1111',
  perimeterFillOpacity: 1,
  perimeterStrokeColor: '#fe8181',
  perimeterStrokeOpacity: 0,
  perimeterStrokeWidth: 0,       // px
  perimeterEmissive: 0.5,        // glow of fill and stroke, independent of lighting
  perimeterBlendMode: 'screen',  // how fill and stroke blend with the terrain (see imageryBlendMode)
  perimeterBlendTime: 19500,      // s — crossfade between versions, centred on each version's time

  // Lighting
  skyColor: '#c4d3e0',
  groundColor: '#2a3036',
  skyIntensity: 2.7,          // hemisphere sky light (occluded by the AO map)
  sunColor: '#e6eef5',
  sunIntensity: 0.65,          // weak key light so relief stays readable
  aoIntensity: 1.35,              // strength of the baked sky-view occlusion
  exposure: 1.4,

  // Time of day: light follows the real sun over the scene at the playback time
  sceneLatitude: 34.07,        // fire area, for the sun position
  sceneLongitude: -118.54,
  daylightStrength: 1,         // 0 = always the daytime look, 1 = full day/night cycle
  sunFollowsTime: true,        // sun light comes from the real sun azimuth
  sunMinElevation: 20,         // degrees — the light's direction never goes lower than this
  // Look by sun elevation (degrees). Intensities multiply skyIntensity / sunIntensity; tints
  // multiply skyColor / sunColor. Interpolated smoothly between stops.
  daylightStops: [
    { elevation: -18, skyIntensity: 0.4, sunIntensity: 0.35, skyTint: '#8fa3d8', sunTint: '#a6b8e8' },   // night
    { elevation: -8, skyIntensity: 0.5, sunIntensity: 0.4, skyTint: '#a0a6d4', sunTint: '#b4aade' },     // nautical twilight
    { elevation: -2, skyIntensity: 0.68, sunIntensity: 0.55, skyTint: '#d0b8cc', sunTint: '#ffa77a' },   // civil twilight
    { elevation: 3, skyIntensity: 0.82, sunIntensity: 0.9, skyTint: '#f6d2b4', sunTint: '#ffb070' },     // sunrise / sunset
    { elevation: 12, skyIntensity: 0.94, sunIntensity: 1, skyTint: '#fcebd8', sunTint: '#ffd8aa' },      // golden hour
    { elevation: 30, skyIntensity: 1, sunIntensity: 1, skyTint: '#ffffff', sunTint: '#ffffff' },         // day
  ],

  // Trails. Colours by role, in the order of meta.roles (placeholders until roles are settled):
  // Helicopter, Large Air Tanker, Mapping, Super Scooper, Tactical, Tanker, Very Large Air Tanker
  roleColors: ['#4dbbff', '#ff4a3d', '#7dff8a', '#ffe74d', '#d79bff', '#ff4a3d', '#ff4a3d'],
  headColor: '#ffffff',
  // What colours the trails and aircraft dots: 'type' (roleColors above), 'altitude' or
  // 'speed'. The variables use Crameri's Scientific Colour Maps by name; add '_r' to reverse
  // one. The aircraft list keeps roleColors.
  colorBy: 'type',
  altitudeScheme: 'imola',
  speedScheme: 'lajolla',
  colorAltitudeMax: 20000,     // ft at the top of the altitude ramp
  colorSpeedMax: 300,          // kt at the top of the speed ramp
  trailWidth: 3.5,             // px
  headWidthBoost: 1.2,         // extra width at the head (multiplier)
  headLength: 35,              // s — length of the bright streak
  fadeTime: 1800,              // s — time for the trail to decay to its floor
  trailFloor: 0.05,            // remaining brightness of old trail (0–1)
  trailLifetime: 32400,        // s — trails are gone completely this long after being flown (9 h),
                               //     fading out over the last quarter
  trailHeadIntensity: 0.85,     // extra brightness at the streak head (stacks additively)

  // Head points
  headPointSize: 12,            // px at the attenuation distance
  headPointIntensity: 1,     // HDR brightness of the head point (drives bloom)
  headAttenDistance: 40000,    // m — heads are headPointSize px at this view depth
  headLinger: 120,             // s — head fades out this long after a track's last fix

  // Hovering an aircraft: white ring around it; click opens its details, double-click follows it
  hoverRadius: 16,             // px — how close the pointer has to be to an aircraft
  hoverRingSize: 26,           // px — ring diameter
  hoverRingWidth: 2,           // px — ring line width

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
  touchZoomSpeed: 1,           // pinch zoom: 1 = the map follows the fingers, higher = faster
  touchTwistSpeed: 1,          // two-finger twist: 1 = the map turns as far as the fingers
  northLockTilt: 0.35,         // below this tilt amount (0–1) rotation is off and the view turns north
  northReorientTime: 1.5,        // s — time to swing back to north-up
  minZoomDistance: 12000,      // m from the ground point at screen centre
  maxZoomDistance: 280000,
  startZoomDistance: 253000,
  startTarget: { x: 19100, z: 92250 },   // world m — ground point at the centre of the opening view
  fireViewTarget: { x: 4000, z: 101500 },  // world m — centre of the "zoom to fire" view
  fireViewDistance: 45000,     // m — zoom distance of the "zoom to fire" view
  followDistance: 12000,       // m — zoom distance when the camera starts following an aircraft
  cameraFlyTime: 2.5,          // s — length of camera moves to the fire / to a followed aircraft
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

  // Playback (data spans 16.5 h, 07:30 Jan 9 – 00:00 Jan 10 Pacific)
  autoplay: true,              // start playing as soon as the app has loaded
  speeds: [60, 120, 240, 600],
  defaultSpeed: 240,
  keyboardStep: 600,           // s per arrow-key press
  timeZone: 'America/Los_Angeles',
  locale: 'en-US',
};
