import { COMMON } from './common';

export const NODE_VERT = /* glsl */ `
${COMMON}
uniform float uHover;
uniform float uHasSel;
uniform float uDim;
uniform float uMono;
uniform float uSelGain;    // dims neighbour artists and selection edges when a hub has thousands
uniform float uDust;       // artist brightness: low zoomed out, full zoomed in
uniform float uNodeGain;   // lowers brightness as the node count grows, so dense maps do not clip to a flat blob

varying vec2 vUv;
varying vec3 vCol;
varying float vA;
varying float vHot;

void main() {
  int id = gl_InstanceID;
  ivec2 tc = texel(id);
  vec4 p = texelFetch(uPos, tc, 0);
  vec4 m = texelFetch(uMeta, tc, 0);
  float kind = m.g;
  float fade = timeFade(m.r);
  if (m.a > 0.5 && uHideIsland > 0.5) fade = 0.0;
  float state = floor(texelFetch(uState, tc, 0).r * 255.0 + 0.5);

  vec4 c4 = nodeCol4(tc);
  float yb = youBoost(c4);
  float yl = youListened(yb);
  // A listened node is never cut by level of detail and is not faint dust, whatever its rank.
  float lod = max(rankVisible(id, kind), yl);
  float base = kind < 0.5 ? 0.55 : mix(0.12, YOU_ARTIST_BASE, yl);
  float a = fade * lod * yearKindFactor(m.b) * base * uNodeGain * (kind < 0.5 ? 1.0 : mix(uDust, 1.0, yl));
  a *= (1.0 + YOU_GAIN * yb) * mix(1.0, YOU_DIM, youDim(c4));
  float scale = 1.0;
  float hot = 1.0;
  if (uHasSel > 0.5) {
    if (state > 1.5) { scale = 1.9; hot = 1.6; a = fade; }
    else if (state > 0.5) { scale = 1.3; hot = 1.2; a = max(a, fade * (kind < 0.5 ? 0.6 : 0.3 * uSelGain)); }
    else a *= uDim;
  }
  if (float(id) == uHover) { scale = max(scale, 1.7); hot = 1.5; a = max(a, fade * 0.8); }
  if (a < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  vec4 mv = modelViewMatrix * vec4(layered(p), 1.0);
  float pxPerUnit = uViewport.y * 0.5 * uProjY / -mv.z;
  float r = nodeRadius(kind, p.w, pxPerUnit) * (1.0 + YOU_SIZE * yb) * scale;
  r = max(r, yl * (YOU_MIN_PX + YOU_MIN_PX_GAIN * yb) * uPxRatio);
  if (uHasSel > 0.5 && state > 0.5) r = max(r, (state > 1.5 ? 4.5 : (kind < 0.5 ? 2.4 : 1.4)) * uPxRatio);
  // The glow sprite is capped in pixels: a few huge hubs would otherwise overdraw thousands of pixels each.
  float extent = min(r * 2.4, 24.0 * uPxRatio);
  vec4 clip = projectionMatrix * mv;
  clip.xy += position.xy * extent * uPxToNdc * clip.w;
  gl_Position = clip;

  vec3 col = c4.rgb;
  float luma = dot(col, vec3(0.3, 0.59, 0.11));
  col = mix(col, vec3(0.5 + 0.5 * luma), uMono);
  vUv = position.xy;
  vCol = col;
  // Mono has no hue to keep apart, so dense cores are kept from burning out to flat white.
  vA = a * (1.0 - 0.4 * uMono);
  vHot = hot;
}
`;

export const NODE_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vCol;
varying float vA;
varying float vHot;

void main() {
  float d = length(vUv);
  if (d > 1.0) discard;
  float halo = exp(-d * d * 14.0);
  float body = smoothstep(0.4, 0.2, d);
  float hot = exp(-d * d * 60.0);
  vec3 c = vCol * (halo * 0.5 + body * 0.5) + mix(vCol, vec3(1.0), 0.65) * hot * vHot;
  gl_FragColor = vec4(c * vA, 1.0);
}
`;

export const PICK_VERT = /* glsl */ `
${COMMON}
varying vec2 vUv;
varying vec3 vId;
varying float vBase;

void main() {
  int id = gl_InstanceID;
  ivec2 tc = texel(id);
  vec4 p = texelFetch(uPos, tc, 0);
  vec4 m = texelFetch(uMeta, tc, 0);
  float kind = m.g;
  float fade = timeFade(m.r);
  if (m.a > 0.5 && uHideIsland > 0.5) fade = 0.0;
  float yb = youBoost(nodeCol4(tc));
  if (fade < 0.2 || (max(rankVisible(id, kind), youListened(yb)) < 0.5 && texelFetch(uState, tc, 0).r < 0.001)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  vec4 mv = modelViewMatrix * vec4(layered(p), 1.0);
  float pxPerUnit = uViewport.y * 0.5 * uProjY / -mv.z;
  float r = max(nodeRadius(kind, p.w, pxPerUnit) * (1.0 + YOU_SIZE * yb), (kind < 0.5 ? 7.0 : 4.5) * uPxRatio);
  vec4 clip = projectionMatrix * mv;
  clip.xy += position.xy * r * uPxToNdc * clip.w;
  gl_Position = clip;
  float k = float(id + 1);
  vId = vec3(mod(k, 256.0), mod(floor(k / 256.0), 256.0), floor(k / 65536.0)) / 255.0;
  vUv = position.xy;
  vBase = kind < 0.5 ? 0.05 : 0.55;
}
`;

export const PICK_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vId;
varying float vBase;

void main() {
  float d = length(vUv);
  if (d > 1.0) discard;
  // Genres win over artists; within a kind, the node whose centre is nearest wins.
  gl_FragDepth = vBase + d * 0.4;
  gl_FragColor = vec4(vId, 1.0);
}
`;
