import { COMMON } from './common';

/**
 * One instance per edge, a short polyline per instance. Endpoints come from the node textures, so
 * hiding, fading and colouring all happen here. Define SELECTED for the highlight layer (pulses).
 */
export const EDGE_VERT = /* glsl */ `
${COMMON}
uniform vec4 uTypeStyle[8];   // curvature (signed), alpha, dash count, whiten
uniform float uTypeOn[8];
uniform float uArtistInf;     // 0..1, how much artist influence edges show at this zoom
uniform float uDimEdges;
uniform float uSelGain;
uniform float uEdgeDensity;   // lowers brightness as the drawn edge count grows
uniform float uEdgeGain;      // grows with zoom: fewer edges overlap per pixel, so each can be brighter
uniform float uHasSel;
uniform float uMono;
uniform float uTime;
uniform float uPulse;         // 1 when pulses animate, 0 for the static direction ramp
uniform float uPxPerUnit;     // css pixels per map unit, for edge length on screen
uniform float uMinEdgePx;

attribute vec4 aEdge;         // from, to, type, spare

varying vec3 vCol;
varying float vA;
varying float vT;
varying float vDash;

float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

void main() {
  int ty = int(aEdge.z + 0.5);
  vec4 style = uTypeStyle[ty];
  float on = uTypeOn[ty];
  int ia = int(aEdge.x);
  int ib = int(aEdge.y);
  vec4 pa = texelFetch(uPos, texel(ia), 0);
  vec4 pb = texelFetch(uPos, texel(ib), 0);
  vec4 ma = texelFetch(uMeta, texel(ia), 0);
  vec4 mb = texelFetch(uMeta, texel(ib), 0);
  vec4 ca4 = nodeCol4(texel(ia));
  vec4 cb4 = nodeCol4(texel(ib));
  float fade = timeFade(max(ma.r, mb.r));
  float a = style.y * on * fade;
  vec3 A = layered(pa);
  vec3 B = layered(pb);
  vec2 d = B.xy - A.xy;
  float len = length(d);
  float lenPx = len * uPxPerUnit;
#ifdef SELECTED
  a = (ty == 7 ? 0.5 : 0.9) * on * fade * (ty == 7 || ty == 6 ? uSelGain : 1.0);
#else
  a *= uEdgeGain * uEdgeDensity;
  if (ty == 6) a *= uArtistInf;
  if (uHasSel > 0.5) a *= uDimEdges;
  // Level of detail: an edge needs both ends drawn, and short ones only pile up as haze. A listened end counts as drawn.
  // With the listening lens on, an edge fades unless one of its ends is listened.
  a *= max(rankVisible(ia, ma.g), youListened(youBoost(ca4))) * max(rankVisible(ib, mb.g), youListened(youBoost(cb4)));
  a *= mix(1.0, YOU_EDGE_DIM, min(youDim(ca4), youDim(cb4)));
  a *= smoothstep(uMinEdgePx, uMinEdgePx * 2.0 + 3.0, lenPx);
  // Long arcs carry the web and read as hairlines; short ones stay faint.
  a *= mix(0.5, 1.7, smoothstep(10.0, 260.0, lenPx));
#endif
  if (a < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float t = position.x;
  vec2 n = vec2(-d.y, d.x) / max(len, 1e-3);
  vec3 C = 0.5 * (A + B);
  C.xy += n * style.x * len;
  vec3 P = mix(mix(A, C, t), mix(C, B, t), t);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(P, 1.0);

  vec3 col = mix(ca4.rgb, cb4.rgb, smoothstep(0.0, 1.0, t));
  float mid = sin(3.14159 * t);
  col = mix(col, vec3(1.0), style.w * (0.35 + 0.65 * mid));
  float luma = dot(col, vec3(0.3, 0.59, 0.11));
  col = mix(col, vec3(0.55 + 0.45 * luma), uMono);

  float ramp = mix(0.55, 1.0, t);
#ifdef SELECTED
  float h = hash(float(gl_InstanceID) + 1.0);
  float u = fract(h + uTime * 0.28 - t * 1.4);
  float pulse = pow(1.0 - u, 10.0);          // bright head, a tail of about a tenth of the edge behind it
  ramp = uPulse > 0.5 ? 0.4 + 2.8 * pulse : mix(0.5, 1.2, t);
  // A hub with thousands of artist edges would fuse into one solid blob where they meet: thin the edges out near the hub.
  if (ty == 7) { float away = smoothstep(0.0, 0.7, t); ramp *= mix(away * away, 1.0, uSelGain); }
#endif
  vCol = col;
  vA = a * ramp;
  vT = t;
  vDash = style.z;
}
`;

export const EDGE_FRAG = /* glsl */ `
varying vec3 vCol;
varying float vA;
varying float vT;
varying float vDash;

void main() {
  if (vDash > 0.5 && fract(vT * vDash) > 0.55) discard;
  gl_FragColor = vec4(vCol * vA, 1.0);
}
`;
