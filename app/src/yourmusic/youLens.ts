import type { Graph } from '../data/graph';
import { KIND_GENRE } from '../data/types';
import { familyLens, type Lens } from '../lenses/lens';
import { YOU_LENS_ID, YOU_LENS_LABEL } from '../lenses/youIds';
import { emphasisByte } from '../lenses/youScale';
import type { YouWeights } from '../you/weights';

/**
 * "Your listening": the family hues, with the alpha byte carrying each node's emphasis (see lenses/youScale). Artists and
 * genres are scaled against the largest of their own kind, so a genre's summed plays do not flatten the artists.
 * Building it does no work: the scene calls `prepareEmphasis` once when the lens is applied.
 */
export function createYouLens(weights: YouWeights): Lens {
  return {
    id: YOU_LENS_ID,
    label: YOU_LENS_LABEL,
    prepare: familyLens.prepare,
    legend: familyLens.legend,
    prepareEmphasis(g: Graph) {
      const kind = g.nodes.kind;
      const w = weights.node;
      return (i) => emphasisByte(w[i] as number, kind[i] === KIND_GENRE ? weights.maxGenre : weights.maxArtist);
    },
    note: 'Brighter and larger means more plays. Everything you have not played is dimmed.',
  };
}
