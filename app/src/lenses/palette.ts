import type { FamilyMeta } from '../data/types';
import { oklchToSrgb, type RGB } from './color';

/**
 * Renderer palette per family, in OKLCH (lightness, chroma, hue). The manifest hues are the starting point
 * (they run around the wheel in the same order), but several pairs sit too close on a near-black ground:
 * Rock 350 and Classical 10, Dance 45 and Latin 65, Metal 130 and Sacred 150. Those are separated by hue,
 * and also by lightness and chroma, so they stay apart for colour-blind viewers and at small sizes.
 */
const OVERRIDES: Record<string, [number, number, number]> = {
  'Rock and punk': [0.66, 0.235, 27],
  'Classical and art': [0.85, 0.1, 58],
  'Dance and club': [0.76, 0.18, 55],
  'Latin': [0.93, 0.19, 105],
  'Soul, funk and R&B': [0.8, 0.2, 135],
  'Metal': [0.62, 0.19, 150],
  'Sacred and functional': [0.87, 0.11, 168],
  'Hip-hop and urban': [0.78, 0.13, 215],
  'Folk and country': [0.68, 0.14, 245],
  'Jazz and blues': [0.55, 0.21, 265],
  'Electronic and experimental': [0.58, 0.26, 295],
  'Regional and world': [0.74, 0.15, 318],
  'Pop': [0.7, 0.24, 345],
};

const OTHER: RGB = [0.5, 0.5, 0.52];

/** Display colour (gamma-encoded sRGB 0..1) for each family, in manifest order. */
export function familyPalette(families: FamilyMeta[]): RGB[] {
  return families.map((f) => {
    const o = OVERRIDES[f.name];
    if (o) return oklchToSrgb(o[0], o[1], o[2]);
    if (f.hue === null) return OTHER;
    // Unknown family: use the manifest hue, mapped roughly from HSL hue to OKLCH hue.
    return oklchToSrgb(0.74, 0.17, (f.hue * 0.85 + 25) % 360);
  });
}
