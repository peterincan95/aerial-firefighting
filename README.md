# Aerial Firefighting

A 3D playback of the aircraft that fought the Palisades fire, 07:30 Jan 9 to
midnight that night, Jan 9 2025 (Pacific time): flight tracks drawn as glowing trails over
USGS terrain and pre-fire Sentinel-2 imagery, in UTM zone 11N. Vite + three.js,
no framework.

Live site: https://peterincan95.github.io/aerial-firefighting/

## Running

```
npm install
npm run dev
```

The dev server shows a settings panel for tuning the look, imagery blend,
trails, lighting, camera, depth of field and motion blur. **Copy settings**
puts the current values on the clipboard as lines for `src/config.js`. The
panel isn't included in production builds.

## Controls

- **Scroll / pinch:** zoom (the wheel with momentum; a pinch follows the
  fingers). Tilt follows zoom, from top-down when zoomed out to `tiltMax`
  degrees when zoomed in.
- **Left-drag / one finger:** pan.
- **Right-drag / two-finger twist:** orbit around the centre of the view. Only
  when zoomed in; the overview always turns back to north-up.
- **Timeline:** starts playing on load (`autoplay`); play/pause, scrub, playback speed. Space plays/pauses, arrow
  keys step 10 min.
- **Aircraft list:** the aircraft in the air at the current time. Expand a row
  for details; its pin has the camera follow that aircraft. A pinned aircraft
  stays in the list and pinned after it lands; jumping the timeline outside its
  flight unpins it.
- **Visualize menu (top of the list):** colours the trails and aircraft dots by
  aircraft type (default), altitude or speed (`src/colorBy.js`). The
  variables use Fabio Crameri's Scientific Colour Maps
  (`@vizhub/scientific-colormaps`); pick the map for each in the dev panel's
  Colour schemes section or in `config.js`. The list rows keep the type colours. Hovering or focusing a type in the legend
  shows its description (`COPY.roleDescriptions` in `src/strings.js`).
- **Aircraft in the scene:** hovering one rings it in white; a click opens its
  details in the list, a double-click pins it (camera follows).
- **Fire button (top right):** zooms to the fire.
- **Info window:** opens on load with some context and how to use the app
  (`src/info.js`, copy in `src/strings.js`); playback starts when it's closed.
  The info button beside the fire button opens it again.

## How it works

- **Terrain** (`src/terrain.js`) has two levels: a ~396 km wide area from the
  1″ DEM and a ~56 km detailed area around the fire from the 1/3″ DEM, stitched
  without cracks. Each level is split into LOD tiles that switch mesh
  resolution by on-screen error. Shading comes from baked object-space normal
  maps and sky-view (ambient occlusion) maps; Sentinel-2 imagery is blended in
  with a selectable blend mode.
- **Airports** (`src/airports.js`): runways are painted into the terrain
  shader as filtered rectangles, so they sit on the surface at every LOD; each
  airport also has a constant-size airplane marker (pointing up the screen) and a name label
  (`src/labels.js`) that stands upright when the view is tilted and lies flat
  on the ground in the overview. Labels are drawn after post-processing so they
  stay pure white; each is blurred in its own shader to match the depth of
  field at its distance, and labels that would overlap a busier airport's fade out.
- **Dip sites** (`src/dips.js`): a constant-size white droplet at each place
  helicopters filled up, with no label, drawn over the terrain and fading in as
  you zoom in.
- **Background** (`src/background.js`): a radial gradient from the bottom
  middle of the screen. Its colours and the haze colour are run backwards
  through the tone mapping, so they appear on screen exactly as set.
- **Place labels** (`src/labels.js`, always flat on the ground, slightly
  transparent; airport labels use Roboto Condensed to set them apart): the
  most populous cities in the scene always, and more cities near the fire,
  smaller, once zoomed in below `placeMinorDistance`. Overlaps are settled in
  the order big cities, airports, other cities. How many of each show is set
  in `config.js`.
- **Time of day** (`src/daylight.js`): the sun's real position over the
  scene at the playback time sets the sky and sun light brightness and colour
  (night, twilight, golden hour, day; stops in `config.js`) and the sun's
  direction. The baked AO doesn't change.
- **Water**: a mask baked on the terrain map grid lets the shader give the
  ocean its own colour and imagery strength, a smoother surface for sun glint,
  and a Fresnel sheen that reflects the current sky light.
- **Fire perimeters** (`src/perimeters.js`): each perimeter version is a
  signed-distance field draped by the terrain shader. Around the time a new
  version became current the fields blend, so the outline morphs into the
  next one; fill and stroke have their own colour and opacity, a blend mode and
  an optional glow.
- **Trails** (`src/trails.js`) are one instanced draw call coloured by
  aircraft role. The shader hides future segments and fades by age (gone
  completely after `trailLifetime`, 9 h), so scrubbing only changes a uniform.
- **Camera** (`src/camera.js`) is OrbitControls with tilt tied to zoom, a
  zoom-speed ramp, wheel momentum and a north lock when zoomed out.
- **Post effects** (`src/fx.js`): the scene renders once to a target with a
  depth texture that feeds depth of field and camera motion blur; bloom runs
  last at half resolution.

## Data

`public/data/` is built by the scripts in `scripts/`, run with the ArcGIS Pro
Python (GDAL, numpy, scipy, pandas, pyproj, requests). Only
`data/scene_boundary.json` is in git; to rebuild, put these in `data/`:

- `scene_boundary.json`: "Wide" and "Narrow" boxes in EPSG:26911.
- `lo_res_terrain/*.tif` and `hi_res_terrain/*.tif`: USGS 3DEP 1″ and 1/3″
  DEM tiles covering the boxes.
- `aircraft_locations.json`: one GeoJSON point per position report.
- `water_mask.json`: water polygons (Esri JSON, WGS84).
- `fire_perimeter.geojson`: versions of the fire perimeter, each with the
  time it became current (`GDB_FROM_DATE` / `GDB_TO_DATE`).
- `airport_locations.json` and `runway_locations.json`: airport points
  (OurAirports) and FAA runway polygons.
- `InlandWater/Water_Clip.shp`: OpenStreetMap water polygons; open water
  (lakes, reservoirs, rivers) is added to the water mask.
- `dip_points.geojson`: incident map points; the dip sites are kept.
- `incorporated_places.json`: Census incorporated places with population
  (Esri JSON, Web Mercator).

Then run, in order:

1. `scripts/prep_terrain.py`: heights, normal and AO maps for both levels.
2. `scripts/prep_flights.py`: tracks clipped to the time window.
3. `scripts/prep_imagery.py`: cloud-free pre-fire Sentinel-2 composites from
   Microsoft Planetary Computer (downloads several GB on the first run; scenes
   are cached in `scripts/.cache/`).
4. `scripts/prep_airports.py`: the airports with aircraft on the ground during
   the time window, and their runways.
5. `scripts/prep_perimeters.py`: a signed-distance field for each perimeter
   version current during the time window.
6. `scripts/prep_water.py`: a water mask for each terrain level: the ocean,
   plus lakes, reservoirs and rivers of at least 5,000 m² (no wetlands).
7. `scripts/prep_places.py`: label candidates: the most populous cities, and
   the most populous cities within 25 km of the fire.
8. `scripts/prep_dips.py`: the helicopter dip sites.

## Deploying

Every push to `main` builds the site and deploys it to GitHub Pages
(`.github/workflows/deploy-pages.yml`). Work goes into `dev`; a release is a
`dev` → `main` PR.
