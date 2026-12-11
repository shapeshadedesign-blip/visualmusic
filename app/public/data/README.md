# Visual Music data bundle

Contains data from MusicBrainz (CC0), Wikidata (CC0) and DBpedia and Wikipedia (CC BY-SA); the merged graph is shared under CC BY-SA.

Written by `python -m pipeline.webexport` in `spike/`. Generated 2026-12-11T12:21:04+00:00, seed 20261211.
`manifest.json` is the machine-readable form of this page: read it first, then load the files it lists.

## Files

| File | Bytes | Gzip bytes | Rows |
|---|---|---|---|
| nodes.bin | 1,100,824 | 429,467 | 33,358 |
| edges.bin | 819,748 | 183,079 | 74,522 |
| labels.json | 3,129,918 | 1,501,895 | 33,358 |

All numbers are little-endian. Every column starts at a multiple of 4 bytes, so a browser can view a
column without copying, for example
`new Float32Array(buffer, col.byteOffset, col.length)` (use `Int32Array`, `Uint16Array` and so on to
match `dtype`). `manifest.files[].sha256` identifies the content (use it as a cache key).

33,358 nodes (6,649 genres first, then 26,709 artists) and 74,522 edges.
Within each kind, nodes are ordered by notability (descending), so the first N of a kind are the N most
notable. `labels.json` is `{"ids": [...], "mbids": [...], "labels": [...]}`, three arrays in node
order; `ids` are stable (`genre:wd:Q...`, `genre:mb:<mbid>`, `genre:wp:<title>`, `artist:mb:<mbid>`),
`mbids` hold `null` for a genre without a MusicBrainz id. Load it lazily: it is the largest file.

### nodes.bin

| Column | Type | Offset | Length | Meaning |
|---|---|---|---|---|
| `x` | float32 | 0 | 33,358 | Map x, in map units; the 99th percentile genre distance from the centre is 1000. |
| `y` | float32 | 133432 | 33,358 | Map y, same units. |
| `z` | float32 | 266864 | 33,358 | Era axis, from year by a nonlinear map (see zMap); bounded by bbox. |
| `size` | float32 | 400296 | 33,358 | Notability 0..1, log scaled; comparable within a kind only. |
| `year` | int16 | 533728 | 33,358 | Display year, or -32768 for none; see yearKind for how reliable it is. |
| `degree` | uint16 | 600444 | 33,358 | Number of edges in this bundle that touch the node (clipped at 65535). |
| `family` | uint8 | 667160 | 33,358 | Index into families. Artists inherit the family of their primary genre. |
| `kind` | uint8 | 700520 | 33,358 | 0 genre, 1 artist. Genres come first, then artists. |
| `yearKind` | uint8 | 733880 | 33,358 | 0 none, 1 source (Wikidata or DBpedia date), 2 artist-derived, 3 inferred. |
| `flags` | uint8 | 767240 | 33,358 | Bit 0: genre with no genre-to-genre edge (placed on the island). |
| `depth` | uint8 | 800600 | 33,358 | Spanning-tree depth of a genre in the hierarchy (root 0), 255 for none. |
| `parent` | int32 | 833960 | 33,358 | Spanning-tree parent (node index) of a genre, -1 for none. |
| `anchor` | int32 | 967392 | 33,358 | Primary genre (node index) of an artist, -1 for none (and for every genre). |

### edges.bin

| Column | Type | Offset | Length | Meaning |
|---|---|---|---|---|
| `pairs` | uint32 | 0 | 149,044 | Node index pairs (from, to), older to newer, flattened row-major. |
| `type` | uint8 | 596176 | 74,522 | Index into edgeTypes. |
| `sources` | uint8 | 670700 | 74,522 | How many source datasets state the edge (1 to 3). |
| `flags` | uint8 | 745224 | 74,522 | Bit 0: edge belongs to the genre spanning tree. |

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
| 6 | `artist_influence` | 5,862 | Wikidata influenced by (P737), between two musicians. Influencer to influenced. |
| 7 | `artist_genre` | 49,431 | Wikidata genre (P136). Genre to artist (the genre is the older end). |

`edges.flags` bit 0 marks the genre spanning tree: one parent per genre, chosen by the spike's rule
(drop a parent that is an ancestor of another parent, then most sources, most descendants, earliest
date). A pair held by both `subclass` and `subgenre` is flagged once, on the `subclass` edge. The same
tree is in `nodes.parent` and `nodes.depth`.

## Families

Genres belong to the family of their nearest non-geographic ancestor (hops over all parent edges, ties
broken by the order of the list in `pipeline/webexport/families.py`). "music of <place>" genres and
genres that have only geographic ancestors go to Regional and world. Genres with no hierarchy edge take
the weighted majority family of their linked genres. Hues are suggestions, 0 to 360, stepped around
the map so that neighbours differ; Other has none (draw it grey).

| Index | Family | Hue | Genres | Artists | Root genres |
|---|---|---|---|---|---|
| 0 | Latin | 65 | 541 | 740 | Latin music |
| 1 | Metal | 130 | 186 | 2089 | metal music, heavy metal music |
| 2 | Hip-hop and urban | 180 | 367 | 1239 | hip-hop, urban contemporary |
| 3 | Soul, funk and R&B | 95 | 103 | 1255 | rhythm and blues, soul music, funk, Motown, gospel music |
| 4 | Jazz and blues | 235 | 218 | 2080 | jazz, Outline of jazz, blues |
| 5 | Dance and club | 45 | 599 | 1330 | dance music, electronic dance music, club/dance music, bass music, disco |
| 6 | Electronic and experimental | 265 | 223 | 528 | electronic music, ambient music, new age music, experimental music, Post-Industrial, noise music, industrial music |
| 7 | Classical and art | 10 | 500 | 3809 | art music, classical music, ancient music, polyphony, minimal music |
| 8 | Sacred and functional | 150 | 411 | 474 | religious music, functional music, chant, hymn, stage and screen, film soundtrack, event music |
| 9 | Rock and punk | 350 | 624 | 5710 | rock music, alternative music, psychedelic music, punk rock, hardcore punk, independent music |
| 10 | Pop | 320 | 270 | 5162 | pop music |
| 11 | Folk and country | 200 | 735 | 1121 | folk music, country music, contemporary folk music, singer-songwriter music, acoustic music |
| 12 | Regional and world | 285 | 1077 | 1085 | ethnic music, world music, indigenous music |
| 13 | Other | grey | 795 | 87 | none (no family root) |

## Years

`nodes.year` is the display year. `yearKind` says how much to trust it: 1 source (Wikidata inception or
DBpedia origins), 2 artist-derived (a genre dated from the career starts of its artists, or an artist's
own career start: group formation or first release), 3 inferred (an undated genre placed after the
median of its dated parents and origins, never before the latest of them; failing that before its dated
children; failing that at the median year of its artists), 0 none. Coverage:

| Kind of node | none | source | artist_derived | inferred |
|---|---|---|---|---|
| genre | 1,247 | 1,753 | 179 | 3,470 |
| artist | 3,505 | 0 | 23,204 | 0 |

## Layout

Map units: the genre cloud has radius about 1000 around the origin; the genres with no genre edge sit on
a separate disc to its right (`flags` bit 0), so the renderer can hide or label them as a group.
`z` is the era: t = preShare * ((y - floor) / (pre - floor))^2 for y < pre, else preShare + (1 - preShare) * (y - pre) / (post - pre); y is clamped to [floor, post]; z = (t - 0.5) * span. Undated genres use the year of 1960; an undated artist takes the z of its anchor genre.

Bounding box: min [-1080.0247802734375, -1196.7904052734375, -250.0], max [2157.760498046875, 994.3411865234375, 250.0].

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
| albums/albums.json | 3,556,559 | 1,672,305 |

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
- Type: primary type Album; an artist with no Album at all falls back to EP (31 artists do).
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

In this build the patterns match 57 compilation, 29 soundtrack, 38 remix, 76 live (of 27,311 albums).

### Coverage (this build)

4,982 of 5,000 artists have at least one album; 27,311 albums in total; 873
of 874 genres with example artists have a start-here list.
Share of albums with: UPC/EAN 86.9%, Spotify id 68.4%, Apple id 70.4%,
Tidal id 36.6%, YouTube id 4.7%; with no platform id at all 17.2%.
5,426 albums have no Apple id but a barcode (a runtime lookup by UPC can find one).

<!-- albums:end -->

<!-- origins:begin -->
## Genre origins (where a genre began)

`origins.json` gives a place of origin for a subset of the genres, so the app can put a genre at a point on a
globe. It holds, for each genre, the most precise place any source names, with its English label and coordinate
(always a Wikidata P625 coordinate; none is estimated). Sources: Wikidata (CC0), the "Cultural origins" line of the
English Wikipedia infobox (CC BY-SA), and where a genre's earliest artists come from (Wikidata, CC0). Written by
`cd spike && uv run python -m pipeline.origins` (read-only requests: SPARQL SELECTs against query.wikidata.org
batched by id, at most 5 in parallel, and the MediaWiki API at en.wikipedia.org, 50 titles to a request, one at a
time; responses are cached in `spike/cache/`, so a rerun is quick and `--offline` proves it needs no network). The
Wikipedia part is rate limited for a client without contact details: expect a first run to take several minutes
of waiting. Rerunning `pipeline.webexport` rewrites this whole README, so rerun this step afterwards to restore
this section.

| File | Bytes | Gzip bytes |
|---|---|---|
| origins.json | 55,171 | 19,629 |

### Which bundle it belongs to

Entries are keyed by bundle node index, so they are only valid for the bundle they were built from.
`bundle.sha256` holds the checksums of `nodes.bin` and `labels.json`, and `bundle.counts` the node, genre and
artist counts. If they differ from `manifest.json`, the origins are stale: do not use them, rebuild.

### Format

One compact JSON object (`format` "music-visual-origins", `formatVersion` 1, plus `attribution`):

- `places`: unique English place labels, in order of first use.
- `genres`: five parallel arrays, one entry per genre that has an origin. `nodes` are bundle node indices
  (ascending, unique, all below the genre count); `lat` and `lon` are degrees rounded to 3 decimals; `place` is an
  index into `places`; `via` says which source named the place:
  - 0: location of formation (Wikidata P740) of the genre.
  - 1: country of origin (Wikidata P495), at the country's coordinate. A few of these name a city (Wikidata
    holds a city in P495).
  - 2: a city linked from the infobox "Cultural origins" line of the genre's English Wikipedia article.
  - 3: the city its earliest artists come from (Wikidata place of formation or birth of the artists in this
    bundle).

  Values 0 and 1 are the original ones; a reader that knows only those must refuse 2 and 3 (the app accepts 0 to 3).
  `via` is not a ranking: when several sources name a place the most precise wins, in the order 0, 2, 3, 1.

### Rules and limits

- A genre is included only when its Wikidata id is the stable id (`genre:wd:Q...`) and the place has an English
  label and a valid coordinate (latitude -90 to 90, longitude -180 to 180, finite). Other places are skipped and
  the run prints how many rows were skipped and why.
- Order of precedence: P740 (0), then the Wikipedia infobox city (2), then the artists' city (3), then P495 (1).
  With several places for the same property, the one with the lowest Wikidata item number wins, so a rerun gives
  the same answer.
- Infobox city (2): only places that are linked in the line count (a link names exactly one item; free text such
  as "Detroit" could be many places). A linked place is a city when its Wikidata type is a human settlement or
  municipality, so regions, states and countries never qualify. The first linked city wins, unless another linked
  city lies more than 100 km from it (a scene in several cities: no city is chosen), or the city is in a country
  other than the genre's country of origin (P495, when known).
- Artists' city (3): the genre's artists in this bundle (artist_genre edges) with a career-start year and a city
  place in Wikidata vote, the 8 earliest by year. Places within 40 km count as one city, named for the place with
  most votes, then the largest population. The city needs at least 3 votes, at least half of the votes and strictly
  more than any other city, and must be in the genre's country of origin when that is known. This keeps a global
  city such as London from taking a genre whose early artists are spread over many places. Older, wide genres
  (jazz, blues, house, techno) never reach agreement this way and keep their other source.
- Coverage in this build: 2,301 of 6,649 genres (6,539 have a Wikidata id). 8 have a location of formation, 200 an
  infobox city, 64 an artists' city and 2,029 a country only, so 272 genres sit at a city. The remaining 4,238
  genres with a Wikidata id (and the 110 without one) have no origin. Before the city sources: 2,217 genres, 8 at a
  place and the rest at a country.
- Known doubtful results: a few places are small or odd for a genre (for example drill at "Parkway Gardens
  Apartment Homes" in Chicago, which Wikipedia names); the artists' rule disagreed with Wikipedia for 3 of the 31
  genres where both exist (trap, old-school hip-hop, freestyle), where Wikipedia won. Genres whose line names only
  a country, a region ("Deep South") or a district that is not a city (bossa nova: "South Zone" of Rio de Janeiro)
  stay at their country.

<!-- origins:end -->
