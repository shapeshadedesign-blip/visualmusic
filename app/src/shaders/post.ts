export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Keeps the bright parts of the scene (soft knee) while downsampling. */
export const PREFILTER_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform float uThreshold;
uniform vec2 uUvScale;   // the scene may fill only the lower left part of its target (dynamic resolution)
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv * uUvScale).rgb;
  float l = max(c.r, max(c.g, c.b));
  float k = clamp((l - uThreshold) / max(1.0 - uThreshold, 0.001) + 0.15, 0.0, 1.0);
  gl_FragColor = vec4(c * k * k, 1.0);
}
`;

/** Separable 5 tap (linear-sampled 9 tap) Gaussian blur; uStep is one texel step along the blur axis. */
export const BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
  c += (texture2D(tSrc, vUv + uStep * 1.3846153846).rgb + texture2D(tSrc, vUv - uStep * 1.3846153846).rgb) * 0.3162162162;
  c += (texture2D(tSrc, vUv + uStep * 3.2307692308).rgb + texture2D(tSrc, vUv - uStep * 3.2307692308).rgb) * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}
`;

export const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloomA;
uniform sampler2D tBloomB;
uniform float uStrength;
uniform float uBloomA;     // 0 when the half resolution bloom is skipped
uniform vec2 uUvScale;
varying vec2 vUv;

// Soft knee: linear up to the knee, then an exponential shoulder towards 1 on the brightest channel.
float shoulder(float m) {
  const float knee = 0.55;
  return m < knee ? m : knee + (1.0 - knee) * (1.0 - exp(-(m - knee) / (1.0 - knee)));
}

void main() {
  vec3 c = texture2D(tScene, vUv * uUvScale).rgb;
  vec3 b = texture2D(tBloomB, vUv).rgb * 0.9;
  if (uBloomA > 0.5) b += texture2D(tBloomA, vUv).rgb * 0.7;
  vec3 hdr = c + b * uStrength;
  // Compress by the brightest channel so overlapping glow keeps its hue instead of clipping towards white,
  // then win back the saturation that overlap removes as intensity rises. A trace of white remains only at the very top.
  float m = max(max(hdr.r, hdr.g), max(hdr.b, 1e-4));
  float k = shoulder(m);
  vec3 col = hdr * (k / m);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(l), col, 1.0 + 0.45 * smoothstep(0.3, 0.9, k)), 0.0);
  col += vec3(0.1) * smoothstep(0.93, 1.0, k);
  gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
}
`;
