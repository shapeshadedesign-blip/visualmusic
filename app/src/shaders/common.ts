/** GLSL shared by the node, edge and pick programs: node data is read from textures by node index. */
export const COMMON = /* glsl */ `
uniform sampler2D uPos;    // x, y, z, size
uniform sampler2D uMeta;   // effT, kind, yearKind, island
uniform sampler2D uColA;   // colour before the lens change
uniform sampler2D uColB;   // colour after the lens change
uniform sampler2D uState;  // 0 plain, 1 linked to one selected node, 2 selected, 3 linked to two or more selected nodes
uniform int uTexW;
uniform float uCutoffT;
uniform float uFadeT;
uniform float uMix;
uniform float uHideIsland;
uniform float uPxRatio;
uniform vec2 uViewport;
uniform vec2 uPxToNdc;     // NDC units per device pixel; the one pixel pick view needs a different value
uniform float uZScale;     // stretches the era axis so layers show through a tilt
uniform float uProjY;      // projection scale, kept apart so a one pixel pick view does not change sizes
uniform float uNodeCount;
uniform float uGenreCount;
uniform float uGenreShare;   // level of detail: share of genres drawn, most notable first (nodes are stored in that order)
uniform float uArtistShare;  // the same for artists

vec3 layered(vec4 p) { return vec3(p.xy, p.z * uZScale); }

ivec2 texel(int i) { return ivec2(i % uTexW, i / uTexW); }

float timeFade(float t) { return clamp(1.0 - (t - uCutoffT) / uFadeT, 0.0, 1.0); }

vec3 nodeColour(ivec2 tc) {
  return mix(texelFetch(uColA, tc, 0).rgb, texelFetch(uColB, tc, 0).rgb, uMix);
}

// 1 while the node's rank within its kind is inside the drawn share, fading to 0 just beyond it.
float rankVisible(int id, float kind) {
  float fid = float(id);
  float r = kind < 0.5 ? fid / uGenreCount : (fid - uGenreCount) / max(uNodeCount - uGenreCount, 1.0);
  float share = kind < 0.5 ? uGenreShare : uArtistShare;
  return 1.0 - smoothstep(share - 0.04, share + 0.01, r);
}

// Dimming by how reliable the year is: none, source, artist-derived, inferred.
float yearKindFactor(float k) {
  if (k < 0.5) return 0.55;
  if (k < 1.5) return 1.0;
  if (k < 2.5) return 0.85;
  return 0.6;
}

// Node radius in device pixels from notability, kind and zoom (pixels per map unit).
float nodeRadius(float kind, float s, float pxPerUnit) {
  float worldR = kind < 0.5 ? 1.5 + 12.0 * s : 0.5 + 1.4 * s;
  float rMin = kind < 0.5 ? 1.2 + 2.2 * s : 0.6 + 0.4 * s;
  float rMax = kind < 0.5 ? 2.4 + 8.0 * s : 1.3 + 1.2 * s;
  return clamp(worldR * pxPerUnit, rMin * uPxRatio, rMax * uPxRatio);
}
`;
