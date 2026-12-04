import * as THREE from 'three';
import { CONFIG } from './config.js';

// All flight tracks in a single draw call.
//
// traces = Float32Array of [x, y, z, t] per point, tracks concatenated, each sorted by t.
// Each instance is one segment between point i and point i+1, read straight out of a padded
// copy of the interleaved buffer: offset 0 = previous point, 4 = start, 8 = end, 12 = next.
// A second padded buffer holds [trackId, role] per point the same way. Segments whose two
// ends belong to different tracks are collapsed in the vertex shader (one aircraft has
// several tracks in a row, so time alone can't mark the boundary). Neighbouring points give mitered joins, so consecutive segments meet
// without overlapping (overlaps double up under additive blending as bright dots).
//
// Colour is the role colour, or (when colouring by altitude or speed) a lookup in the
// colour ramp from colorBy.js, using a third padded buffer of per-point values.
//
// Scrubbing only changes uTime: the shader hides future segments, clips the segment that
// contains "now" so the head moves smoothly, and fades by age.

const vertexShader = /* glsl */ `
  attribute vec2 corner;              // x: 0 = start, 1 = end;  y: -1 / +1 side
  attribute vec4 instancePrev;         // xyz = position, w = time
  attribute vec4 instanceStart;
  attribute vec4 instanceEnd;
  attribute vec4 instanceNext;
  attribute float instanceIdPrev;      // track ids of the four points
  attribute vec4 instanceIds;          // x = start id, y = role, z = end id
  attribute float instanceIdNext;
  attribute vec4 instanceValStart;     // [altitude, speed, 0, 0] at the two ends
  attribute vec4 instanceValEnd;

  uniform float uTime;
  uniform float uWidth;
  uniform float uHeadWidthBoost;
  uniform float uHeadLength;
  uniform vec2 uResolution;
  uniform vec3 uRoleColors[MAX_ROLES];
  uniform float uUseRamp;              // 0 = role colours, 1 = colour ramp
  uniform vec4 uPick;                  // picks the variable out of the values
  uniform vec2 uRange;                 // value at the ramp's two ends
  uniform sampler2D uRamp;

  varying float vT;
  varying vec3 vColor;
  varying float vSide;

  #include <common>
  #include <fog_pars_vertex>

  vec3 rampColor(float v) {
    float u = clamp((v - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0);
    return texture2D(uRamp, vec2(u, 0.5)).rgb;
  }

  vec2 toScreen(vec4 c) { return c.xy / c.w * uResolution * 0.5; }

  // Miter normal at a joint between incoming direction a and outgoing direction b
  vec2 miterNormal(vec2 a, vec2 b, vec2 fallback) {
    vec2 tng = a + b;
    if (dot(tng, tng) < 1e-4) return fallback;   // hairpin: no sensible miter
    tng = normalize(tng);
    return vec2(-tng.y, tng.x);
  }

  void main() {
    float tA = instanceStart.w;
    float tB = instanceEnd.w;
    float idStart = instanceIds.x;
    float idEnd = instanceIds.z;
    if (idStart != idEnd || tB <= tA || tA > uTime) {   // track boundary, or not reached yet
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float tEndC = min(tB, uTime);
    vec3 pB = mix(instanceStart.xyz, instanceEnd.xyz, (tEndC - tA) / (tB - tA));

    vec4 mvA = modelViewMatrix * vec4(instanceStart.xyz, 1.0);
    vec4 mvB = modelViewMatrix * vec4(pB, 1.0);
    if (mvA.z > -1.0 || mvB.z > -1.0) {     // behind / at the camera: skip rather than smear
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec4 cA = projectionMatrix * mvA;
    vec4 cB = projectionMatrix * mvB;

    vec2 sA = cA.xy / cA.w * uResolution * 0.5;
    vec2 sB = cB.xy / cB.w * uResolution * 0.5;
    vec2 d = sB - sA;
    vec2 dir = dot(d, d) > 1e-8 ? normalize(d) : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);

    bool isEnd = corner.x > 0.5;
    float t = isEnd ? tEndC : tA;
    float head = exp(-(uTime - t) / uHeadLength);
    float w = uWidth * (1.0 + uHeadWidthBoost * head);

    // Join with the neighbouring segment of the same track
    vec2 n = nrm;
    if (!isEnd) {
      vec4 mvP = modelViewMatrix * vec4(instancePrev.xyz, 1.0);
      if (instanceIdPrev == idStart && instancePrev.w < tA && mvP.z < -1.0) {
        vec2 dp = sA - toScreen(projectionMatrix * mvP);
        if (dot(dp, dp) > 1e-6) n = miterNormal(normalize(dp), dir, nrm);
      }
    } else if (tEndC >= tB) {                  // segment fully drawn: join with the next one
      vec4 mvN = modelViewMatrix * vec4(instanceNext.xyz, 1.0);
      if (instanceIdNext == idEnd && instanceNext.w > tB && mvN.z < -1.0) {
        vec2 dn = toScreen(projectionMatrix * mvN) - sB;
        if (dot(dn, dn) > 1e-6) n = miterNormal(dir, normalize(dn), nrm);
      }
    }
    float miterLen = 1.0 / max(dot(n, nrm), 0.5);   // cap spikes at sharp turns

    vec4 c = isEnd ? cB : cA;
    vec2 offsetPx = n * miterLen * corner.y * w * 0.5;
    c.xy += offsetPx / (uResolution * 0.5) * c.w;
    gl_Position = c;

    vT = t;
    vSide = corner.y;
    if (uUseRamp > 0.5) {
      // value at this corner; the clipped end of the newest segment takes the in-between value
      float vA = dot(instanceValStart, uPick);
      float dv = dot(instanceValEnd, uPick) - vA;
      vColor = rampColor(isEnd ? vA + dv * (tEndC - tA) / (tB - tA) : vA);
    } else {
      vColor = uRoleColors[int(instanceIds.y + 0.5)];
    }
    vec4 mvPosition = isEnd ? mvB : mvA;
    #include <fog_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uHeadColor;
  uniform float uTime;
  uniform float uHeadLength;
  uniform float uFadeTime;
  uniform float uFloor;
  uniform float uHeadIntensity;
  uniform float uLifetime;

  varying float vT;
  varying float vSide;
  varying vec3 vColor;

  #include <common>
  #include <fog_pars_fragment>

  void main() {
    float age = max(uTime - vT, 0.0);
    float head = exp(-age / uHeadLength);
    float tail = mix(uFloor, 1.0, exp(-age / uFadeTime));
    // Gone completely after uLifetime, fading out over its last quarter
    tail *= 1.0 - smoothstep(uLifetime * 0.75, uLifetime, age);
    float edge = 1.0 - smoothstep(0.35, 1.0, abs(vSide));

    vec3 col = mix(vColor, uHeadColor, head * 0.85);
    float intensity = tail + head * uHeadIntensity;
    gl_FragColor = vec4(col * intensity * edge, 1.0);

    #ifdef USE_FOG
      #ifdef FOG_EXP2
        float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
      #else
        float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
      #endif
      gl_FragColor.rgb *= 1.0 - fogFactor;   // additive: fade toward nothing, not fog colour
    #endif
  }
`;

const depthFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uLifetime;
  varying float vSide;
  varying float vT;
  void main() {
    if (abs(vSide) > 0.6 || uTime - vT > uLifetime) discard;   // no depth for faded-out trail
    gl_FragColor = vec4(0.0);
  }
`;

// CONFIG.roleColors, indexed like meta.roles, padded to MAX_ROLES
export function roleColorArray() {
  return Array.from({ length: MAX_ROLES }, (_, i) => new THREE.Color(CONFIG.roleColors[i] ?? '#ffffff'));
}

export const MAX_ROLES = 8;

// tracks: [{ start, count, role }] in buffer order; colorBy: from createColorBy
export function createTrails(traces, tracks, colorBy) {
  const pointCount = traces.length / 4;

  const geom = new THREE.InstancedBufferGeometry();
  // Unit quad: 4 corners, 2 triangles
  geom.setAttribute('corner', new THREE.Float32BufferAttribute([0, -1, 0, 1, 1, -1, 1, 1], 2));
  geom.setIndex([0, 2, 1, 1, 2, 3]);

  // One padding point at each end so every segment can read its neighbours.
  // Pad times are chosen so the shader never treats them as part of a track.
  const padded = new Float32Array(traces.length + 8);
  padded.set(traces, 4);
  padded.set(traces.subarray(0, 3), 0);
  padded[3] = 1e9;
  padded.set(traces.subarray(traces.length - 4, traces.length - 1), padded.length - 4);
  padded[padded.length - 1] = -1;

  const ib = new THREE.InstancedInterleavedBuffer(padded, 4, 1);
  const attr = (size, offset) => new THREE.InterleavedBufferAttribute(ib, size, offset);
  geom.setAttribute('instancePrev', attr(4, 0));
  geom.setAttribute('instanceStart', attr(4, 4));
  geom.setAttribute('instanceEnd', attr(4, 8));
  geom.setAttribute('instanceNext', attr(4, 12));
  // [trackId, role] per point, padded like the positions (pad ids never match a track)
  const ids = new Float32Array(pointCount * 2 + 4);
  ids[0] = -1;
  ids[ids.length - 2] = -2;
  tracks.forEach((tr, id) => {
    for (let i = tr.start; i < tr.start + tr.count; i++) {
      ids[(i + 1) * 2] = id;
      ids[(i + 1) * 2 + 1] = tr.role;
    }
  });
  const idb = new THREE.InstancedInterleavedBuffer(ids, 2, 1);
  geom.setAttribute('instanceIdPrev', new THREE.InterleavedBufferAttribute(idb, 1, 0));
  geom.setAttribute('instanceIds', new THREE.InterleavedBufferAttribute(idb, 4, 2));   // start id, role, end id, end role
  geom.setAttribute('instanceIdNext', new THREE.InterleavedBufferAttribute(idb, 1, 6));

  // [altitude, speed, 0, 0] per point, padded like the positions
  const vals = new Float32Array(colorBy.values.length + 8);
  vals.set(colorBy.values, 4);
  const vb = new THREE.InstancedInterleavedBuffer(vals, 4, 1);
  geom.setAttribute('instanceValStart', new THREE.InterleavedBufferAttribute(vb, 4, 4));
  geom.setAttribute('instanceValEnd', new THREE.InterleavedBufferAttribute(vb, 4, 8));

  geom.instanceCount = pointCount - 1;

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uWidth: { value: CONFIG.trailWidth },
      uHeadWidthBoost: { value: CONFIG.headWidthBoost },
      uHeadLength: { value: CONFIG.headLength },
      uFadeTime: { value: CONFIG.fadeTime },
      uFloor: { value: CONFIG.trailFloor },
      uLifetime: { value: CONFIG.trailLifetime },
      uHeadIntensity: { value: CONFIG.trailHeadIntensity },
      uRoleColors: { value: roleColorArray() },
      uHeadColor: { value: new THREE.Color(CONFIG.headColor) },
      uResolution: { value: new THREE.Vector2(1, 1) },
    },
  ]);

  Object.assign(uniforms, colorBy.uniforms);   // the same objects, so ramp changes show at once

  const defines = { MAX_ROLES };
  const mat = new THREE.ShaderMaterial({
    defines,
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.frustumCulled = false; // instanced bounds aren't computed from the interleaved data
  mesh.renderOrder = 1;

  // Depth-only twin: same geometry and uniforms, writes depth (no colour) for the visible
  // core of each line so depth of field and motion blur see the trails. It is "transparent"
  // only so it sorts after the glowing trails and heads (renderOrder 3) and never hides them.
  const depthMat = new THREE.ShaderMaterial({
    defines,
    uniforms,
    vertexShader,
    fragmentShader: depthFragmentShader,
    transparent: true,
    blending: THREE.NoBlending,
    colorWrite: false,
    depthWrite: true,
  });
  const depthMesh = new THREE.Mesh(geom, depthMat);
  depthMesh.frustumCulled = false;
  depthMesh.renderOrder = 3;

  return {
    mesh,
    depthMesh,
    setTime(t) { uniforms.uTime.value = t; },
    setResolution(w, h) { uniforms.uResolution.value.set(w, h); },
    setWidth(px) { uniforms.uWidth.value = px; },
    // Look settings read from CONFIG (for the dev panel)
    refresh() {
      uniforms.uHeadLength.value = CONFIG.headLength;
      uniforms.uFadeTime.value = CONFIG.fadeTime;
      uniforms.uFloor.value = CONFIG.trailFloor;
      uniforms.uLifetime.value = CONFIG.trailLifetime;
      uniforms.uHeadIntensity.value = CONFIG.trailHeadIntensity;
      uniforms.uRoleColors.value = roleColorArray();
    },
  };
}
