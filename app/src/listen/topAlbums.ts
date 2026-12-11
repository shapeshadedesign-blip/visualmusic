import { neighboursOf, type Graph } from '../data/graph';
import { KIND_ARTIST } from '../data/types';
import { planPlaylist } from '../library/playlist/planner';
import { ownerNodes, type AlbumData } from './albumData';

/** How many albums a genre shows. */
export const TOP_ALBUMS = 10;

export interface TopAlbum {
  /** Index into the album data. */
  album: number;
  /** The artist node credited for it here: where it sits on the map. Null when no artist of the data owns it. */
  owner: number | null;
}

/**
 * The genre's top albums: one per artist, the most notable artists first, drawn from the genre and its subgenres (the
 * same choice the playlist builder makes). The album data holds no popularity, and Spotify no longer serves it, so
 * how notable the artist is on the map stands in for "most popular", and an artist's album here is the first of
 * their list. Empty when the genre has no artists with albums.
 */
export function topAlbumsOfGenre(g: Graph, d: AlbumData, genre: number, limit = TOP_ALBUMS): TopAlbum[] {
  const plan = planPlaylist(g, d, [genre], { limit, perArtist: 1 });
  let linked: Set<number> | null = null;
  return plan.items.map((item): TopAlbum => {
    if (g.nodes.kind[item.via] === KIND_ARTIST) return { album: item.album, owner: item.via };
    // A start-here album is found through the genre: credit the owner that is linked to it, else the first owner.
    const owners = ownerNodes(d, item.album);
    linked ??= new Set(neighboursOf(g, genre));
    return { album: item.album, owner: owners.find((o) => linked?.has(o)) ?? owners[0] ?? null };
  });
}
