export type RGB = [number, number, number];

const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);

function encode(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** OKLCH (lightness 0..1, chroma, hue in degrees) to gamma-encoded sRGB 0..1, clipped to gamut. */
export function oklchToSrgb(l: number, c: number, hueDeg: number): RGB {
  const h = (hueDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3;
  const M = m_ ** 3;
  const S = s_ ** 3;
  return [
    encode(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    encode(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    encode(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
  ];
}

function decode(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Gamma-encoded sRGB to OKLab, for measuring how different two colours look. */
export function srgbToOklab(rgb: RGB): [number, number, number] {
  const r = decode(rgb[0]);
  const g = decode(rgb[1]);
  const b = decode(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Euclidean distance in OKLab; about 0.02 is a just-noticeable difference. */
export function colourDistance(p: RGB, q: RGB): number {
  const a = srgbToOklab(p);
  const b = srgbToOklab(q);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Linear blend of colour stops at position t in 0..1. */
export function ramp(stops: RGB[], t: number): RGB {
  const n = stops.length - 1;
  const x = clamp01(t) * n;
  const i = Math.min(Math.floor(x), n - 1);
  const f = x - i;
  const a = stops[i] as RGB;
  const b = stops[i + 1] as RGB;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Like ramp, but each stop sits at its own position (ascending) on the 0..1 scale. */
export function rampAt(stops: [number, RGB][], x: number): RGB {
  const first = stops[0] as [number, RGB];
  const last = stops[stops.length - 1] as [number, RGB];
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  let i = 0;
  while (i + 2 < stops.length && x > (stops[i + 1] as [number, RGB])[0]) i++;
  const [x0, a] = stops[i] as [number, RGB];
  const [x1, b] = stops[i + 1] as [number, RGB];
  const f = (x - x0) / (x1 - x0);
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
