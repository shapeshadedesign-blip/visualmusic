# Music Visual data bundle

Contains data from MusicBrainz (CC0), Wikidata (CC0) and DBpedia and Wikipedia (CC BY-SA); the merged graph is shared under CC BY-SA.

Written by `python -m pipeline.webexport` in `spike/`. Generated 2026-12-11T15:26:49+00:00, seed 20261211.
`manifest.json` is the machine-readable form of this page: read it first, then load the files it lists.

## Files

| File | Bytes | Gzip bytes | Rows |
|---|---|---|---|
| nodes.bin | 1,593,108 | 603,961 | 48,276 |
| edges.bin | 1,060,524 | 229,793 | 96,411 |
| labels.json | 4,655,866 | 2,265,555 | 48,276 |

| Optional file | Bytes | Gzip bytes | Rows |
|---|---|---|---|
| aliases.json | 1,225,231 | 440,405 | 46,982 |

All numbers are little-endian. Every column starts at a multiple of 4 bytes, so a browser can view a
column without copying, for example
`new Float32Array(buffer, col.byteOffset, col.length)` (use `Int32Array`, `Uint16Array` and so on to
match `dtype`). `manifest.files[].sha256` identifies the content (use it as a cache key).

48,276 nodes (6,649 genres first, then 41,627 artists) and 96,411 edges.
Within each kind, nodes are ordered by notability (descending), so the first N of a kind are the N most
notable. `labels.json` is `{"ids": [...], "mbids": [...], "labels": [...]}`, three arrays in node
order; `ids` are stable (`genre:wd:Q...`, `genre:mb:<mbid>`, `genre:wp:<title>`, `artist:mb:<mbid>`),
`mbids` hold `null` for a genre without a MusicBrainz id. Load it lazily: it is the largest file.

### nodes.bin

| Column | Type | Offset | Length | Meaning |
|---|---|---|---|---|
| `x` | float32 | 0 | 48,276 | Map x, in map units; the 99th percentile genre distance from the centre is 1000. |
| `y` | float32 | 193104 | 48,276 | Map y, same units. |
| `z` | float32 | 386208 | 48,276 | Era axis, from year by a nonlinear map (see zMap); bounded by bbox. |
| `size` | float32 | 579312 | 48,276 | Notability 0..1, log scaled; comparable within a kind only. |
| `year` | int16 | 772416 | 48,276 | Display year, or -32768 for none; see yearKind for how reliable it is. |
| `degree` | uint16 | 868968 | 48,276 | Number of edges in this bundle that touch the node (clipped at 65535). |
| `family` | uint8 | 965520 | 48,276 | Index into families. An artist takes the family its genres vote for (see Families). |
| `kind` | uint8 | 1013796 | 48,276 | 0 genre, 1 artist. Genres come first, then artists. |
| `yearKind` | uint8 | 1062072 | 48,276 | 0 none, 1 source (Wikidata or DBpedia date), 2 artist-derived, 3 inferred. |
| `flags` | uint8 | 1110348 | 48,276 | Bit 0: genre with no genre-to-genre edge (placed on the island). |
| `depth` | uint8 | 1158624 | 48,276 | Spanning-tree depth of a genre in the hierarchy (root 0), 255 for none. |
| `parent` | int32 | 1206900 | 48,276 | Spanning-tree parent (node index) of a genre, -1 for none. |
| `anchor` | int32 | 1400004 | 48,276 | Primary genre (node index) of an artist, -1 for none (and for every genre). |

### edges.bin

| Column | Type | Offset | Length | Meaning |
|---|---|---|---|---|
| `pairs` | uint32 | 0 | 192,822 | Node index pairs (from, to), older to newer, flattened row-major. |
| `type` | uint8 | 771288 | 96,411 | Index into edgeTypes. |
| `sources` | uint8 | 867700 | 96,411 | How many source datasets state the edge (1 to 3). |
| `flags` | uint8 | 964112 | 96,411 | Bit 0: edge belongs to the genre spanning tree. |

Edge direction: `from` is the older, parent or influencer end, `to` the newer, child or influenced end.
The exception is `artist_genre`, where `from` is the genre and `to` the artist. Edges are sorted by type,
then `from`, then `to`.

## Edge types

| Index | Type | Edges | Meaning |
|---|---|---|---|
| 0 | `subclass` | 8,072 | Wikidata subclass of. Parent genre to child genre (hierarchy). |
| 1 | `subgenre` | 2,149 | DBpedia musicSubgenre and MusicBrainz has subgenre. Parent to child (hierarchy). |
| 2 | `stylistic_origin` | 5,033 | DBpedia stylisticOrigin. The genre it grew out of, to the new genre. |
| 3 | `derivative` | 1,178 | DBpedia derivative. A genre to a form derived from it. |
| 4 | `fusion` | 766 | DBpedia musicFusionGenre and MusicBrainz fusion of. A parent genre to the fusion genre. |
| 5 | `genre_influence` | 2,031 | MusicBrainz has influences of and Wikidata influenced by, between genres. Influencer to influenced. |
| 6 | `artist_influence` | 5,859 | Wikidata influenced by (P737), between two musicians. Influencer to influenced. |
| 7 | `artist_genre` | 71,323 | Wikidata genre (P136). Genre to artist (the genre is the older end). |

`edges.flags` bit 0 marks the genre spanning tree: one parent per genre, chosen by the spike's rule
(drop a parent that is an ancestor of another parent, then most sources, most descendants, earliest
date). A pair held by both `subclass` and `subgenre` is flagged once, on the `subclass` edge. The same
tree is in `nodes.parent` and `nodes.depth`.

## Artists

An artist is in the bundle when it is a musician and has a genre edge to a genre node (Wikidata P136) or an
influence edge to another musician. MusicBrainz offers no open artist-to-genre relationship in the tables used
(tags are non-commercial and not used), so P136 is the only genre source.

- Base candidates: every Wikidata artist with a MusicBrainz id and at least 10 sitelinks, plus every artist on a
  Wikidata influenced-by edge between two MusicBrainz-linked artists.
- Extra candidates: Wikidata artists with 1 to 9 sitelinks that have a MusicBrainz id and a music genre (P136), at least one MusicBrainz release group (Album, EP or Single), no character type and no placeholder name. 73,282 qualified; the 15,000 most notable by the score below are in the bundle (`pipeline/webexport/pool.py`).
- Musician filter: an artist with a genre edge passes, except a person with no Wikidata musician occupation and
  no MusicBrainz release (84 dropped: poets, actors, athletes). Without a genre
  edge the artist needs the occupation flag (or a group instance), a release and a type other than character.
- Notability, which orders the artists and sizes them: 0.55 ln(1 + sitelinks) / ln(401) + 0.25 ln(1 + release
  groups) / ln(501) + 0.2 ln(1 + influence links) / ln(81), computed offline from Wikidata and the MusicBrainz tables.
- Name: the Wikidata English label; when Wikidata has none (it keeps many famous names as a language-neutral label
  only) the MusicBrainz name. When one Wikidata item carries several MusicBrainz ids, the id with the most release
  groups is the artist's id.
- Kept: 41,627 artists (41,236 by a genre edge, 391 by influence only).
  Left out: 8,167 flagged musicians with neither edge.

## Families

Genres belong to the family of their nearest non-geographic ancestor (hops over all parent edges, ties
broken by the order of the list in `pipeline/webexport/families.py`). "music of <place>" genres and
genres that have only geographic ancestors go to Regional and world. Genres with no hierarchy edge take
the weighted majority family of their linked genres. Hues are suggestions, 0 to 360, stepped around
the map so that neighbours differ; Other has none (draw it grey).

An artist takes the family its genres vote for. Each genre of the artist (Wikidata P136) votes for its
own family with weight ln(1 + centrality), where centrality is the genre's number of linked genres plus 0.3
per artist in the bundle; the family with the largest total wins, ties go to the earlier listed family, and
Other wins only when no genre has a real family. The artist is drawn around its primary genre (`anchor`):
the deepest genre of the tree inside the winning family, the rarest among equals. An artist with no
genre edge takes the majority family of its influence neighbours, else Other.

| Index | Family | Hue | Genres | Artists | Root genres |
|---|---|---|---|---|---|
| 0 | Latin | 65 | 541 | 885 | Latin music |
| 1 | Metal | 130 | 186 | 2664 | metal music, heavy metal music |
| 2 | Hip-hop and urban | 180 | 367 | 2500 | hip-hop, urban contemporary |
| 3 | Soul, funk and R&B | 95 | 103 | 1557 | rhythm and blues, soul music, funk, Motown, gospel music |
| 4 | Jazz and blues | 235 | 218 | 3936 | jazz, Outline of jazz, blues |
| 5 | Dance and club | 45 | 599 | 1883 | dance music, electronic dance music, club/dance music, bass music, disco |
| 6 | Electronic and experimental | 265 | 223 | 1324 | electronic music, ambient music, new age music, experimental music, Post-Industrial, noise music, industrial music |
| 7 | Classical and art | 10 | 500 | 4608 | art music, classical music, ancient music, polyphony, minimal music |
| 8 | Sacred and functional | 150 | 411 | 322 | religious music, functional music, chant, hymn, stage and screen, film soundtrack, event music |
| 9 | Rock and punk | 350 | 624 | 10112 | rock music, alternative music, psychedelic music, punk rock, hardcore punk, independent music |
| 10 | Pop | 320 | 270 | 8410 | pop music |
| 11 | Folk and country | 200 | 735 | 2031 | folk music, country music, contemporary folk music, singer-songwriter music, acoustic music |
| 12 | Regional and world | 285 | 1077 | 1301 | ethnic music, world music, indigenous music |
| 13 | Other | grey | 795 | 94 | none (no family root) |

## Years

`nodes.year` is the display year. `yearKind` says how much to trust it: 1 source (Wikidata inception or
DBpedia origins), 2 artist-derived (a genre dated from the career starts of its artists, or an artist's
own career start: group formation or first release), 3 inferred (an undated genre placed after the
median of its dated parents and origins, never before the latest of them; failing that before its dated
children; failing that at the median year of its artists), 0 none. Coverage:

| Kind of node | none | source | artist_derived | inferred |
|---|---|---|---|---|
| genre | 1,228 | 1,753 | 180 | 3,488 |
| artist | 3,056 | 0 | 38,571 | 0 |

## Layout

Map units: the genre cloud has radius about 1000 around the origin; the genres with no genre edge sit on
a separate disc to its right (`flags` bit 0), so the renderer can hide or label them as a group.
`z` is the era: t = preShare * ((y - floor) / (pre - floor))^2 for y < pre, else preShare + (1 - preShare) * (y - pre) / (post - pre); y is clamped to [floor, post]; z = (t - 0.5) * span. Undated genres use the year of 1960; an undated artist takes the z of its anchor genre.

Bounding box: min [-1080.0247802734375, -1196.7904052734375, -250.0], max [2157.760498046875, 994.3411865234375, 250.0].

## Aliases (optional file)

`aliases.json` is not needed to draw the map: load it only when names are matched (the "Your music" import),
after `labels.json`. It is one JSON object, `format` "music-visual-aliases", `formatVersion` 1, with
`bundle` (the same `key` and `sha256` shape as the albums manifest: if `bundle.key` differs from the bundle in
use, ignore the file), `keys` (sorted alias keys) and `nodes` (the artist node index of each key, same length).
A key is a name normalised exactly like the app's `normaliseName` (`app/src/you/normalize.ts`; the Python port
is `pipeline/webexport/names.py`, both checked against `tests/fixtures/normalize_cases.json`). Look a name up
after normalising it; try the primary names first, then the aliases. An alias never equals the primary name
of any artist, and each key names exactly one artist.

Sources: Wikidata English and language-neutral aliases, the MusicBrainz name when it differs from the label, the
names of other MusicBrainz ids on the same Wikidata item, names credited to the artist on at least two MusicBrainz
credits (billing strings naming several artists are skipped), and "<leader> & The <band>" artists resolved to
the leader. Kept 46,982 (credit 7,348, leader 373, musicbrainz 5,394, wikidata 33,867); dropped: claimed by several artists 251, collides with other primary 1,232, duplicate 6,215, over per artist limit 1,775, same as primary 26,606, too short 48.

## Licence

Contains data from MusicBrainz (CC0), Wikidata (CC0) and DBpedia and Wikipedia (CC BY-SA); the merged graph is shared under CC BY-SA.

<!-- albums:begin -->
## Albums (listening data)

Album data comes from MusicBrainz core data (CC0). Spotify, Apple, Tidal and YouTube ids are kept only so the
app can link out to those services; no other platform data is stored. Cover art is not shipped: it comes from the
Cover Art Archive by release group id at runtime. Written by
`cd spike && uv run python -m pipeline.albums` (offline, reads the MusicBrainz tables in `spike/data/parquet/`;
the output is identical on every rerun). Rerunning `pipeline.webexport` rewrites this whole README, so rerun the
albums step afterwards to restore this section.

Files (`albums.manifest.json` is the machine-readable form; read it first):

| File | Bytes | Gzip bytes |
|---|---|---|
| albums/albums.json | 3,569,824 | 1,679,231 |

Also `albums/albums.manifest.json` (counts, coverage, the bundle fingerprint and the checksum of `albums.json`).

### Which bundle they belong to

Album lists are keyed by bundle node index, so they are only valid for the bundle they were built from.
`albums.manifest.json` has `bundle.key` (a short hash over the three bundle file checksums) and `bundle.sha256`
(`nodes.bin`, `edges.bin`, `labels.json`). If these differ from `manifest.files[].sha256` of the bundle in use, the
album data is stale: do not show it, rebuild it. `albums.json` repeats the key as `bundleKey`.

### Format of albums.json

One JSON object (`format` "music-visual-albums", `formatVersion` 1):

- `albums`: the album table, one array per column, all the same length; an album index is a position in these
  arrays. Columns: `mbid` (MusicBrainz release group id; the Cover Art Archive serves art for it), `title`,
  `year` (first release year or null), `upc` (12 digit UPC or 13 digit EAN, or null), `spotify` (22 character
  album id or null), `apple` (Apple Music or iTunes album id as a number, or null), `tidal` (album id as a
  number, or null), `youtube` (YouTube Music or YouTube auto-generated album playlist id, `OLAK5uy_...`, or null).
- `artists`: `firstNode`, `start`, `albums`. Artist slot `i` is bundle node `firstNode + i`, the
  5,000 most notable artists. Its album indices are
  `albums[start[i] : start[i + 1]]`, best first (see ranking); an empty range means no albums.
- `genres`: `nodes`, `start`, `albums`. For the k-th genre node `nodes[k]` (a bundle node index, ascending)
  the "start here" album indices are `albums[start[k] : start[k + 1]]`, ordered early to late. Genres not in
  `nodes` have no example artists among the artists above.

To open an album: Spotify `https://open.spotify.com/album/<spotify>`; Apple Music
`https://music.apple.com/<storefront>/album/<apple>` (the visitor's storefront; the slug is optional); Tidal
`https://tidal.com/album/<tidal>`; YouTube Music `https://music.youtube.com/playlist?list=<youtube>`. For an
album with no Apple id and a `upc`, the app can look the id up by UPC at click time (keyless iTunes lookup).
Cover art: `https://coverartarchive.org/release-group/<mbid>/front` at runtime (not shipped here).

### Rules

- Artists: the first 5,000 artist nodes of the bundle (it orders artists by notability, most
  notable first). Release groups are those credited to the artist through MusicBrainz `artist_credit_name`; a
  credit naming several artists counts for each of them.
- Type: primary type Album; an artist with no Album at all falls back to EP (27 artists do).
- Ranking, best first: not guessed to be live, compilation, soundtrack or remix (see heuristic); has at least one
  of the four platform ids; earliest first-release year (rebuilt from release events as in the spike; undated
  last); title; release group id. At most 6 per artist.
- De-duplication: two groups of one artist with the same normalised title count as one and the better-ranked one
  stays. Normalisation ignores case, accents, punctuation and "&" versus "and", and drops edition qualifiers
  such as "(Deluxe Edition)", "[Remastered]" or " - Remastered 2009". "(Part 2)" or "(Live)" are kept.
- Barcode: of the group's releases, the most common valid barcode (12 or 13 digits, GS1 check digit correct; a
  leading-zero EAN-13 is stored as the UPC), ties to the earlier release. Invalid ones are ignored.
- Platform ids: from URL relationships on the release group and on its releases, link types "streaming" and
  "free streaming" (all four platforms) and "purchase for download" (Apple only in practice; the other stores are
  not extracted). Release groups in MusicBrainz carry none of these types, so ids come from releases. Several ids
  on one group: the most common, ties to the smaller. Patterns: `open.spotify.com/album/<id>` (also
  `intl-xx/` and `embed/` forms), `music.apple.com/<cc>/album/<slug>/<id>`, `itunes.apple.com/<cc>/album/<slug>/id<id>`,
  the slug-less and `geo.` forms, `viewAlbum?id=<id>`, `tidal.com/album/<id>`, `tidal.com/browse/album/<id>`,
  `listen.tidal.com/album/<id>`, `store.tidal.com/<cc>/album/<id>`, `tidal.com/<cc>/store/album/<id>`, and
  `list=OLAK5uy_...` on `music.youtube.com` or `www.youtube.com` (`playlist` or `watch`). Tracks, videos, artists,
  podcasts, audiobooks and ordinary YouTube playlists are ignored.
- Start here, per genre with example artists (artists with a Wikidata genre edge to it, among the artists
  above): walk them most notable first, take each artist's earliest 2 albums (from the
  artist's list; guessed secondary types skipped unless that is all there is), up to
  6, one album per normalised title, then sort the result early to late.

### Live and compilation albums may slip in

MusicBrainz `release_group_secondary_type` (Live, Compilation, Soundtrack, Remix, ...) was not extracted, so the
type is guessed from the title. A match demotes an album (it appears only after the plain ones) and keeps it out of
start-here lists when anything else is available; it never removes one, so such albums can still show up, and
live albums with ordinary titles will not be caught. Case-insensitive patterns:

- live:
  - `\blive (?:at|in|from|on|@|aux|en|au|im|bei)\b`
  - `^live\s*[:,]`
  - `\blive:`
  - `^live[!.]?$`
  - `\blive[!.]*\)?$`
  - `[\(\[\-:]\s*live\b`
  - `\brecorded [\W]?live\b`
  - `\bin concert\b`
  - `\bunplugged\b`
  - `\blive (?:album|recording|recordings|session|sessions|set|sets|performance|bootleg)\b`
  - `\b(?:bbc|peel|radio) sessions?\b`
  - `\blive\s+(?:'\d\d|\d{4})\b`
- compilation:
  - `\bgreatest (?:hits|beats|moments|performances)\b`
  - `\b(?:the )?(?:very )?best of\b`
  - `\bthe very best\b`
  - `^(?:the )?best(?:\s*[“\"‘(\[:\-\u2013]|\s*$)`
  - `\bbest (?:hits|remixes|selection)\b`
  - `\bcomplete best\b`
  - `\b(?:biggest|top|all[- ]time) hits\b`
  - `^(?:the )?hits$`
  - `\bcollections?\b`
  - `\banthology\b`
  - `\bretrospective\b`
  - `\bthe essential\b`
  - `\bcomplete (?:studio )?(?:albums|recordings|works|singles)\b`
  - `\bthe singles\b`
  - `\bb-?sides\b`
  - `\brarities\b`
  - `\bbox ?set\b`
- soundtrack and remix:
  - `\boriginal (?:motion picture |television series |tv |cast |game |film |series )?(?:soundtrack|score|recording)\b`
  - `\bmusic from the (?:motion picture|film|series)\b`
  - `\bremix(?:es)?\b`

In this build the patterns match 57 compilation, 29 soundtrack, 37 remix, 76 live (of 27,393 albums).

### Coverage (this build)

4,989 of 5,000 artists have at least one album; 27,393 albums in total; 872
of 873 genres with example artists have a start-here list.
Share of albums with: UPC/EAN 87.2%, Spotify id 68.7%, Apple id 70.6%,
Tidal id 36.8%, YouTube id 4.9%; with no platform id at all 17.0%.
5,452 albums have no Apple id but a barcode (a runtime lookup by UPC can find one).

<!-- albums:end -->
