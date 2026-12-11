import type { Graph } from '../data/graph';
import { KIND_ARTIST } from '../data/types';
import type { RGB } from './color';
import type { Lens } from './lens';
import { familyPalette } from './palette';

export const LIBRARY_LENS_ID = 'library';

export interface LibraryLensOptions {
  /** "My library only": everything outside the library is drawn almost black instead of dim. */
  libraryOnly?: boolean;
}

/** Brightness multipliers. The ground is dark, so scaling a colour towards zero is how a node recedes. */
const OUTSIDE = 0.22;
const OUTSIDE_ONLY = 0.06;
/** A genre with the faintest share of the library, and one with the largest, are drawn at these brightnesses. */
const GENRE_MIN = 0.45;
const GENRE_MAX = 1.1;
/** Artists in the library are lifted towards white by this much so they stand out from their genre. */
const ARTIST_LIFT = 0.35;

function legendColour(base: RGB, k: number): RGB {
  return [Math.min(1, base[0] * k), Math.min(1, base[1] * k), Math.min(1, base[2] * k)];
}

/**
 * Colours the map by how much of your library sits in each place. `weights` holds one intensity per node, 0 to 1
 * (0 = nothing from your library), as made by rollupGenres. Colour only: nodes keep their family hue, and brightness
 * carries the library, so no shader changes are needed. Genres brighten with their share of your artists; artists in
 * the library are lifted towards white; everything else recedes.
 */
export function makeLibraryLens(weights: ArrayLike<number>, opts: LibraryLensOptions = {}): Lens {
  const outside = opts.libraryOnly === true ? OUTSIDE_ONLY : OUTSIDE;
  return {
    id: LIBRARY_LENS_ID,
    label: 'My library',
    prepare(g: Graph) {
      const pal = familyPalette(g.manifest.families);
      const fam = g.nodes.family;
      const kind = g.nodes.kind;
      const fallback: RGB = [0.5, 0.5, 0.5];
      return (i, out) => {
        const base = pal[fam[i] as number] ?? fallback;
        const w = weights[i] ?? 0;
        let k: number;
        let lift = 0;
        if (!(w > 0)) k = outside;
        else if (kind[i] === KIND_ARTIST) {
          k = 1;
          lift = ARTIST_LIFT;
        } else k = GENRE_MIN + (GENRE_MAX - GENRE_MIN) * Math.min(1, w);
        for (let c = 0; c < 3; c++) {
          const v = Math.min(1, (base[c] as number) * k);
          out[c] = v + (1 - v) * lift;
        }
      };
    },
    legend() {
      const grey: RGB = [0.62, 0.64, 0.7];
      return [
        { label: 'An artist you listen to', colour: legendColour([1, 1, 1], 1) },
        { label: 'A genre with a lot of your music', colour: legendColour(grey, GENRE_MAX) },
        { label: 'A genre with a little', colour: legendColour(grey, GENRE_MIN) },
        { label: opts.libraryOnly === true ? 'Not in your library (almost hidden)' : 'Not in your library', colour: legendColour(grey, outside) },
      ];
    },
  };
}
