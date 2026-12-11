# Data spike report: genre tree, genre dates, artist influence

Generated 2026-12-11 from cached responses (retrieval dates: wikidata 2026-12-11 to 2026-12-11, dbpedia 2026-12-11 to 2026-12-11, musicbrainz 2026-12-11 to 2026-12-11).
Rerun end to end: `cd spike && uv run python -m pipeline` (add `--offline` to prove it runs from the cache alone).

Edge direction everywhere: `from` is the older, parent or influencer node; `to` is the newer, child or influenced node. Source properties that state it the other way round (Wikidata subclass of and influenced by, DBpedia stylisticOrigin, MusicBrainz influenced by and fusion of) are flipped on import.

## Verdicts

| Question | Call | Evidence | Threshold |
|---|---|---|---|
| Connected genre tree | GO | 5,860 genres with an edge; 99.4% of them in the largest component (5,826 of 5,860); 6,649 genre nodes in total | >= 1,500 genres, >= 90% in one component |
| Genre dating | NO-GO | 1,886 of 5,860 connected genres have a date (32.2%; 29.5% before the MusicBrainz dump); Wikidata P571 alone: 22.7% | >= 50% of connected genres dated (my threshold, none was given) |
| Artist influence | NO-GO | 3,956 artists with an influence edge to another musician (6,075 such edges); 5,590 before the musician filter (2,449 with two or more neighbours, 897 with five or more) | >= 5,000 artists |

## Nodes

59,979 nodes: 6,649 genres and 53,330 artists.

| Type | Source | Nodes |
|---|---|---|
| artist | wikidata | 53,330 |
| genre | dbpedia | 3,352 |
| genre | musicbrainz | 2,226 |
| genre | wikidata | 6,434 |

A node counts under every source that supplied it, so rows add up to more than the total. Genre nodes by which sources contain them:

| Sources | Genres |
|---|---|
| wikidata | 2,477 |
| dbpedia+wikidata | 1,805 |
| dbpedia+musicbrainz+wikidata | 1,406 |
| musicbrainz+wikidata | 746 |
| dbpedia | 141 |
| musicbrainz | 74 |

Join methods. MusicBrainz genres (2,230): 2,117 joined on the MusicBrainz genre ID held by Wikidata (P8052), 39 more on an unambiguous exact name, 74 unmatched (kept as their own nodes; the dump relations connect some of them, see the MusicBrainz dump results). DBpedia genres: 2,954 joined on the Wikidata ID in owl:sameAs, 290 more on the English Wikipedia title, 166 more by folding DBpedia infobox-section resources (IRIs like `Heavy_metal_music__Heavy_metal__1`, 175 in all) into their page's genre, 141 DBpedia-only.

## Edges

77,583 edges.

| Type | dbpedia | musicbrainz | wikidata | Distinct edges | In 2+ sources |
|---|---|---|---|---|---|
| artist_genre | 0 | 0 | 49,431 | 49,431 | 0 |
| influence (artist) | 0 | 0 | 8,923 | 8,923 | 0 |
| subclass | 0 | 0 | 8,072 | 8,072 | 0 |
| stylistic_origin | 5,033 | 0 | 0 | 5,033 | 0 |
| subgenre | 769 | 1,608 | 0 | 2,149 | 228 |
| influence (genre) | 0 | 1,764 | 365 | 2,031 | 98 |
| derivative | 1,178 | 0 | 0 | 1,178 | 0 |
| fusion | 643 | 182 | 0 | 766 | 59 |

`artist_genre` is a seventh type added beyond the six asked for (artist to genre, Wikidata P136): it ties artists to the genre tree so artists can serve as examples of a genre. Per-source columns count an edge once for each source that has it.

Dropped on import: 1,042 Wikidata subclass or influenced-by edges whose far end is not an instance of music genre; 499 DBpedia edges whose far end is not a music genre; 59 self loops; 0 unresolved DBpedia endpoints.

## Overlap between sources (genre to genre)

15,078 distinct genre pairs (direction and type ignored), counting the MusicBrainz dump relations as a third source.

| Sources holding the pair | Pairs |
|---|---|
| wikidata | 6,427 |
| dbpedia | 4,657 |
| musicbrainz | 1,483 |
| musicbrainz+wikidata | 1,039 |
| dbpedia+musicbrainz+wikidata | 517 |
| dbpedia+musicbrainz | 511 |
| dbpedia+wikidata | 444 |

Same count with direction kept (parent to child):

| Sources holding the edge | Directed pairs |
|---|---|
| wikidata | 6,450 |
| dbpedia | 4,756 |
| musicbrainz | 1,496 |
| musicbrainz+wikidata | 1,045 |
| dbpedia+musicbrainz+wikidata | 507 |
| dbpedia+musicbrainz | 505 |
| dbpedia+wikidata | 427 |

Pairs present in both sources, by Wikidata type (rows) and DBpedia type (columns):

| Wikidata \ DBpedia | derivative | fusion | stylistic_origin | subgenre |
|---|---|---|---|---|
| influence | 23 | 36 | 118 | 10 |
| subclass | 93 | 132 | 688 | 307 |

## Connectivity of the genre graph

| Edge set | Genres with an edge | Components | Largest | Share in largest | Components incl. isolated genres |
|---|---|---|---|---|---|
| merged | 5,860 | 12 | 5,826 | 99.4% | 801 |
| wikidata only | 5,682 | 11 | 5,658 | 99.6% | 978 |
| dbpedia only | 1,574 | 17 | 1,527 | 97.0% | 5,092 |
| musicbrainz only | 1,958 | 24 | 1,893 | 96.7% | 4,715 |
| wikidata+dbpedia (before the dump relations) | 5,782 | 10 | 5,761 | 99.6% | 877 |
| merged, subclass+subgenre only | 5,774 | 12 | 5,740 | 99.4% | 887 |

Largest five component sizes (merged genre graph): [5826, 7, 6, 5, 2].

Artist influence graph: 5,590 artists in 485 components, largest 4,378 (78.3%). Whole graph (genres and artists, all edges): 25,816 components, largest 33,960 (56.6% of all nodes).

## Genre hierarchy and cross-links

Hierarchy edges are parent to child over `subclass` (Wikidata subclass of) and `subgenre` (DBpedia musicSubgenre and MusicBrainz has subgenre): 8,943 distinct parent-child pairs (8,072 subclass edges, 2,149 subgenre edges, DBpedia and MusicBrainz together). Of 6,649 genre nodes, 5,774 sit in the hierarchy.

### Shape

| Measure | Value |
|---|---|
| Roots (no parent, at least one child) | 74 |
| Maximum depth (longest path from a root, root = 0) | 12 |
| Genres with a parent | 5,701 |
| Genres with 2+ parents | 2,626 (46.1% of genres with a parent; 39.5% of all genres) |
| Cycles (strongly connected groups) | 3, sizes [3, 2, 2] |
| Orphans (no edge of any type) | 789 |
| Genres with edges but none in the hierarchy | 86 (only stylistic origin, derivative, fusion or influence) |

Depth distribution. Longest path counts the deepest route to a genre and is inflated by wrong parent edges (one bad edge adds several levels: the deepest chains below cross unrelated regional genres); the shortest path from any root is the steadier view:

| Depth | Genres by longest path | Genres by shortest path |
|---|---|---|
| 0 | 74 | 74 |
| 1 | 248 | 663 |
| 2 | 573 | 1,939 |
| 3 | 766 | 1,815 |
| 4 | 1,237 | 930 |
| 5 | 1,121 | 300 |
| 6 | 819 | 37 |
| 7 | 502 | 16 |
| 8 | 261 | 0 |
| 9 | 111 | 0 |
| 10 | 45 | 0 |
| 11 | 14 | 0 |
| 12 | 3 | 0 |

Number of parents per genre:

| Parents | Genres |
|---|---|
| 1 | 3,075 |
| 2 | 2,135 |
| 3 | 393 |
| 4 | 80 |
| 5 | 14 |
| 6 | 1 |
| 7 | 1 |
| 8 | 2 |

Cycles found: 3 genres (Latin Christian music, Latin music, contemporary Christian music); 2 genres (music of Cuba, son cubano); 2 genres (pop music, rabiz). Rule to break them: inside each cycle, re-add the edges in priority order (most sources first, then a parent not dated after its child, then id) and refuse any edge that would close a loop. That drops 4 of the 8 edges inside cycles: music of Cuba > son cubano; Latin Christian music > contemporary Christian music; Latin Christian music > Latin music; rabiz > pop music. All numbers above (roots, depth, families, tree rule) use the graph after this step.

### Cross-links that are not parent-child

| Type | Edges | Genres touched | As source | As target | Also a parent-child pair | By source |
|---|---|---|---|---|---|---|
| stylistic_origin | 5,033 | 1,463 | 897 | 1,134 | 873 | dbpedia 5,033 |
| derivative | 1,178 | 686 | 397 | 529 | 108 | dbpedia 1,178 |
| fusion | 766 | 556 | 247 | 409 | 209 | dbpedia 643, musicbrainz 182 |
| influence | 2,031 | 1,416 | 675 | 1,057 | 203 | musicbrainz 1,764, wikidata 365 |

Together the four types touch 2,225 genres; 86 of them have no parent-child edge at all and would be placed only by these links.

### Fifteen largest root families

Descendants are unique genres reachable by parent-child edges; families overlap where a genre has parents in more than one family.

| # | Root | Descendants |
|---|---|---|
| 1 | regional music | 3,938 |
| 2 | popular music | 2,635 |
| 3 | folk music | 970 |
| 4 | Latin music | 796 |
| 5 | electronic music | 718 |
| 6 | dance music | 662 |
| 7 | art music | 519 |
| 8 | functional music | 517 |
| 9 | ethnic music | 360 |
| 10 | vocal music | 138 |
| 11 | experimental music | 127 |
| 12 | chant | 64 |
| 13 | independent music | 59 |
| 14 | instrumental music | 53 |
| 15 | hymn | 39 |

74 roots in total.

### Ten deepest chains (root to leaf)

1. regional music > music of Asia > music of South Asia > music of India > Indian hip hop > urban contemporary > urbano music > Latin hip-hop > music of the Dominican Republic > merengue > reggaeton > cubaton > reparto
2. popular music > rock music > metal music > heavy metal music > extreme metal > sludge metal > hardcore punk > grindcore > goregrind > gorenoise
3. functional music > stage and screen > musical theater > musical drama > musical play > musical comedy > novelty music > break-in
4. art music > classical music > early music > medieval music > medieval lyric poetry > troubadour song
5. experimental music > industrial music > post-industrial music > dark ambient > black ambient
6. ethnic music > indigenous music > indigenous American music > indigenous American folk music > Mapuche folk music
7. electronic music > electronica > indietronica > chillwave > chillsynth
8. folk music > contemporary folk music > nerd music > nerd-folk > filk
9. field recording > nature sounds > animal sounds > whale song
10. spoken word > speech > sermon

### Ten fusion genres with two or more parents

218 of 409 genres that have a fusion parent have two or more (DBpedia musicFusionGenre, where the listing genre is the parent, and MusicBrainz fusion of, where the linked genre is the parent; the MusicBrainz direction is tested in the build, the DBpedia one only by eye).

| Fusion genre | Parents |
|---|---|
| grindcore | death metal, extreme metal, hardcore punk, heavy metal music, metal music, noise music, speedcore |
| industrial metal | Post-Industrial, electronic body music, heavy metal music, industrial music, industrial rock, metal music |
| metalcore | extreme metal, hardcore punk, heavy metal music, metal music, nu metal, thrash metal |
| reggaeton | Puerto Rican hip-hop, cadence-lypso, calypso, konpa, reggae, soca music |
| acid jazz | Outline of jazz, funk, hip-hop, jazz, soul |
| axé | calypso, forró, frevo, maracatu, reggae |
| black metal | ambient music, dark ambient, extreme metal, indigenous metal music, thrash metal |
| digital hardcore | anarcho-punk, drum and bass, hardcore, hardcore punk, hip-hop |
| folk metal | British folk rock, contemporary folk music, folk music, heavy metal music, indigenous metal music |
| gqom | electro, pop music, tech house, techno, trap music |

### Picking one parent per genre (spanning tree)

Rule, applied in order to a genre with several parents after cycle breaking:

1. Drop any parent that is an ancestor of another of its parents (it is implied; the nearer parent is the more specific).
2. Keep the parent whose pair is backed by the most sources (hierarchy or stylistic-origin edges).
3. Keep the parent with the most descendants.
4. Keep the earliest-dated parent.
5. Anything still tied is ambiguous: it is placed by id for a stable output and flagged for a human.

| Outcome | Genres |
|---|---|
| Single parent, no choice needed | 3,075 |
| Several parents | 2,625 |
| ... settled by rule 1 (transitive) | 391 |
| ... settled by rule 2 (sources) | 566 |
| ... settled by rule 3 (descendants) | 1,635 |
| ... settled by rule 4 (date) | 16 |
| ... left ambiguous | 17 |

The resulting tree spans 5,746 genres with maximum depth 9. Examples left ambiguous: kaskawi (parents Western music, kaseko, kawina); Papuan folk music (parents Oceanic folk music, music of Papua New Guinea); Karlin tunes (parents Hasidic music, nigun); Slonim niggunim (parents Hasidic music, nigun); kyska-kui (parents Bashkir folk music, Tatar folk music); uzun-kui (parents Bashkir folk music, Tatar folk music); koliadka (parents Christmas carol, Slavic rite song); ovsenki (parents Christmas carol, Slavic rite song).

## Genre dates

Candidate date fields found on Wikidata genre items (genres carrying each): P1319 0, P2348 14, P571 1,370, P575 5, P577 0, P580 11. MusicBrainz genres carry no dates. DBpedia has the infobox field `dbp:culturalOrigins`, which holds a year, decade or century for about a fifth of genres; its text is parsed (year, decade, century) by `pipeline/dates.py`.

| Coverage step | All genres | Genres with an edge |
|---|---|---|
| Wikidata inception (P571) only | 1,370 (20.6%) | 1,332 (22.7%) |
| + other Wikidata fields (P575, P580, P2348) | 1,392 (20.9%) | 1,353 (23.1%) |
| + DBpedia culturalOrigins | 1,753 (26.4%) | 1,710 (29.2%) |
| + MusicBrainz artist career starts (derived, ranked last) | 1,932 (29.1%) | 1,886 (32.2%) |

Headline date by source field (first available in that order): wikidata:P571 1,370, dbpedia:culturalOrigins 361, musicbrainz:artists 179, wikidata:P580 11, wikidata:P2348 6, wikidata:P575 5.
Precision of the headline date: year 1,376, decade 445, century 111.

Where Wikidata P571 and DBpedia both give a date (666 genres) they agree within 10 years for 591 (88.7%) and within 25 years for 645 (96.8%).

Dated genres by half-century of the headline date (1500 onwards):

| From | Genres |
|---|---|
| 1500 | 2 |
| 1550 | 8 |
| 1600 | 23 |
| 1650 | 11 |
| 1700 | 9 |
| 1750 | 20 |
| 1800 | 18 |
| 1850 | 55 |
| 1900 | 178 |
| 1950 | 1,215 |
| 2000 | 362 |
| 2050 | 1 |

## Artists

53,330 artist nodes: every Wikidata artist with a MusicBrainz ID and at least 10 sitelinks (51,900), plus every artist on a Wikidata influenced-by (P737) edge whose both ends have a MusicBrainz ID. Sitelink count is the notability proxy.

Artists with at least one influence edge: **5,590** (>= 2 neighbours: 2,449; >= 5: 897; >= 10: 371). This is inflated by non-musicians who hold a MusicBrainz ID: the best-sitelinked ones on an influence edge are Jesus Christ, William Shakespeare, Adolf Hitler, Albert Einstein, Aristotle, Vladimir Putin. Flagging as a musician anyone with a Wikidata music genre, a musician occupation or an instance of musical group (35,113 artist nodes qualify), **3,956** artists have an influence edge to another musician (6,075 edges). Artists with a genre edge: 26,319; genres with at least one artist: 1,402.

DBpedia as an artist influence source: no. `dbo:influencedBy` has 5,732 pairs in total, but 0 have a musician or band at both ends, 6 at either end, and 0 have a music genre on the source. Musicians in DBpedia (75,919 typed dbo:MusicalArtist) carry influence only as raw infobox text (`dbp:influences`, 8 rows). The `dbo:influencedBy` pairs are philosophers, economists, programming languages and species.

## Twenty best-connected genres

Degree is the number of distinct neighbouring genres over all genre-to-genre edge types.

| # | Genre | Degree | Date | Sources |
|---|---|---|---|---|
| 1 | rock music | 347 | 1948 | wikidata+musicbrainz+dbpedia |
| 2 | hip-hop | 282 | 1973 | wikidata+musicbrainz+dbpedia |
| 3 | pop music | 267 | 1950 | wikidata+musicbrainz+dbpedia |
| 4 | jazz | 237 | 1917 | wikidata+musicbrainz+dbpedia |
| 5 | electronic music | 162 | 1920 | wikidata+musicbrainz+dbpedia |
| 6 | electronic dance music | 157 | 1977 | wikidata+musicbrainz+dbpedia |
| 7 | classical music | 155 | 500 | wikidata+musicbrainz+dbpedia |
| 8 | folk music | 153 | 1928 | wikidata+musicbrainz+dbpedia |
| 9 | music of Latin America | 139 | 1600 | wikidata+dbpedia |
| 10 | house music | 131 | 1982 | wikidata+musicbrainz+dbpedia |
| 11 | punk rock | 129 | 1975 | wikidata+musicbrainz+dbpedia |
| 12 | blues | 129 | 1890 | wikidata+musicbrainz+dbpedia |
| 13 | funk | 116 | 1965 | wikidata+musicbrainz+dbpedia |
| 14 | soul | 111 | 1955 | wikidata+musicbrainz+dbpedia |
| 15 | techno | 111 | 1984 | wikidata+musicbrainz+dbpedia |
| 16 | rhythm and blues | 104 | 1938 | wikidata+musicbrainz+dbpedia |
| 17 | heavy metal music | 100 | 1970 | wikidata+musicbrainz+dbpedia |
| 18 | reggae | 90 | 1961 | wikidata+musicbrainz+dbpedia |
| 19 | country music | 87 | 1920 | wikidata+musicbrainz+dbpedia |
| 20 | hardcore punk | 77 | 1978 | wikidata+musicbrainz+dbpedia |

## Twenty best-connected artists

Degree is the number of distinct artists linked by an influence edge in either direction.

| # | Artist | Degree | Influenced (out) | Sitelinks |
|---|---|---|---|---|
| 1 | The Beatles | 79 | 70 | 246 |
| 2 | Friedrich Nietzsche | 72 | 35 | 257 |
| 3 | The Clash | 57 | 31 | 76 |
| 4 | Green Day | 56 | 21 | 92 |
| 5 | David Bowie | 54 | 46 | 136 |
| 6 | Ramones | 53 | 21 | 74 |
| 7 | Guns N' Roses | 52 | 18 | 94 |
| 8 | Michael Jackson | 52 | 47 | 325 |
| 9 | Bob Dylan | 49 | 44 | 186 |
| 10 | Sex Pistols | 49 | 24 | 83 |
| 11 | Led Zeppelin | 47 | 43 | 120 |
| 12 | Kiss | 47 | 24 | 86 |
| 13 | Red Hot Chili Peppers | 46 | 17 | 104 |
| 14 | Kate Bush | 45 | 45 | 78 |
| 15 | Pixies | 43 | 13 | 51 |
| 16 | Sum 41 | 42 | 5 | 67 |
| 17 | Stevie Wonder | 41 | 29 | 100 |
| 18 | Smash Mouth | 41 | 5 | 28 |
| 19 | The Stooges | 40 | 19 | 47 |
| 20 | Nirvana | 39 | 31 | 115 |

## MusicBrainz dump results

- Dump folder: `20261210-162346` (the folder named by `LATEST`, the same one the earlier report listed). File: `mbdump.tar.bz2`, 7,838,608,024 bytes, CC0 core data, streamed once and never stored (`pipeline/stream_dump.sh`: curl, tee into `shasum -a 256`, `bzip2 -dc`, `tar -x` of 15 named members).
- Checksum: streamed SHA-256 `4bb84082a932d0732a518b04cfd211373c6f89d50737618fd5a2861eb5870ce7` against `SHA256SUMS` `4bb84082a932d0732a518b04cfd211373c6f89d50737618fd5a2861eb5870ce7`: **match**. Attempts needed: 1.
- Extraction time: 7 min 21 s wall time for download, decompression and extraction together (single-threaded `bzip2`; no `lbzip2` or `pbzip2` installed). Schema sequence in the dump: 31.
- Members kept: `mbdump/genre`, `mbdump/l_genre_genre`, `mbdump/link`, `mbdump/link_type`, `mbdump/artist`, `mbdump/artist_credit_name`, `mbdump/release_group`, `mbdump/release_group_primary_type`, `mbdump/release`, `mbdump/release_country`, `mbdump/release_unknown_country`, `mbdump/url`, `mbdump/l_release_url`, `mbdump/l_release_group_url`, `SCHEMA_SEQUENCE`. Nothing else was extracted (no recordings, tracks, mediums or tag tables). `release_group_meta` was in the brief but is only in the CC BY-NC-SA derived dump, so first release dates are **rebuilt** from `release_country` and `release_unknown_country`: the earliest dated release event per release group, events outside 1860 to 2027 ignored. `artist_credit_name` was added to the brief because release groups reach artists only through it.

Disk used per kept table. Raw is the extracted text file (deleted after conversion); Parquet keeps only the columns the build or album matching needs, zstd compressed, in `data/parquet/`. Row counts were checked equal to the raw files' line counts.

| Table | Rows | Raw text | Parquet |
|---|---|---|---|
| artist | 3,066,646 | 452 MB | 90 MB |
| artist_credit_name | 7,485,532 | 250 MB | 82 MB |
| genre | 2,230 | 193 kB | 56 kB |
| l_genre_genre | 3,555 | 199 kB | 21 kB |
| l_release_group_url | 1,053,032 | 68 MB | 10 MB |
| l_release_url | 11,386,747 | 750 MB | 85 MB |
| link | 1,168,031 | 76 MB | 4 MB |
| link_type | 700 | 210 kB | 33 kB |
| release | 6,006,419 | 815 MB | 239 MB |
| release_country | 13,419,215 | 291 MB | 33 MB |
| release_group | 4,706,147 | 507 MB | 159 MB |
| release_group_primary_type | 5 | 3 kB | 0 kB |
| release_unknown_country | 502,968 | 9 MB | 2 MB |
| url | 24,040,157 | 2.95 GB | 751 MB |
| artist_activity (derived) | 3,066,646 |  | 89 MB |
| release_group_first_release (derived) | 4,504,151 |  | 161 MB |
| **total** |  | 6.17 GB | 1.71 GB |

### Genre relations

Direction, read from `link_type` and tested on known cases. For `entity0 <type> entity1`:

| Link type | Long phrase (entity0 ... entity1) | Edge `from` (older) | Edge `to` | Imported as |
|---|---|---|---|---|
| subgenre | has subgenre | entity0 | entity1 | subgenre |
| influenced by | has influences of | entity1 | entity0 | influence (genre) |
| fusion of | is a fusion of | entity1 | entity0 | fusion |

Checks that run on every build (`pipeline/checks.py`): punk rock > pop-punk (subgenre), garage rock > punk rock (influence), hardcore punk > grindcore (fusion parent to fusion genre), and rock music is an ancestor of punk rock through the hierarchy edges and not the reverse.

Independent check of the direction: for pairs MusicBrainz shares with another source's relation, how many point the same way (parent to child) and how many the opposite way:

| MusicBrainz type | Other source | Other type | Same direction | Opposite |
|---|---|---|---|---|
| subgenre | wikidata | subclass | 1,174 | 0 |
| subgenre | dbpedia | subgenre | 228 | 0 |
| fusion | dbpedia | fusion | 59 | 0 |
| influence | wikidata | influence | 98 | 0 |
| influence | dbpedia | stylistic_origin | 486 | 5 |

| Type | Relations in dump | Endpoint not in the graph | Edges added | Pairs new | Pairs also in Wikidata or DBpedia |
|---|---|---|---|---|---|
| subgenre | 1,609 | 0 | 1,380 | 362 | 1,246 |
| influenced by | 1,764 | 0 | 1,666 | 1,082 | 682 |
| fusion of | 182 | 0 | 123 | 42 | 140 |
| all | 3,555 | 0 | 3,169 | 1,483 | 2,067 |

The statistics page listed 3,555; the dump holds 3,555. 0 relations had an endpoint outside the genre nodes (the 2,230-genre API list used for node creation). As unordered genre pairs, 1,483 are new and 2,067 were already held by Wikidata or DBpedia (by direction: 1,496 new, 2,057 known). 3,169 edges were added to the graph (an edge MusicBrainz shares with another source only adds provenance).

MusicBrainz-only genres (in no other source): 74; now with at least one edge 67, in the largest component 54.

### Change in connectivity and hierarchy

Before is the same graph with the MusicBrainz dump relations removed.

| Measure | Before | After |
|---|---|---|
| Genres with an edge | 5,782 | 5,860 |
| Components (genres with an edge) | 10 | 12 |
| Largest component share | 99.64% | 99.42% |
| Components including isolated genres | 877 | 801 |
| Orphans (no edge of any type) | 867 | 789 |
| Hierarchy pairs (subclass + subgenre) | 8,537 | 8,943 |
| Genres in the hierarchy | 5,701 | 5,774 |
| Roots (no parent, at least one child) | 75 | 74 |
| Maximum depth (longest path) | 12 | 12 |
| Genres with 2+ parents | 2,448 (43.5% of genres with a parent) | 2,626 (46.1% of genres with a parent) |
| Cycles | 3 | 3 |
| Spanning tree: genres left ambiguous | 22 | 17 |

### Dating gain

Artist records come from `artist` (begin and end year), the first release year per artist from the rebuilt release group dates over Album, EP and Single release groups, joined through `artist_credit_name`. 52,760 of the 53,330 artist nodes matched a dump artist by MBID; 49,921 have a begin year and 31,925 a first release year. A genre's date comes from the career starts of the artists linked to it by Wikidata `P136`.

Guarding against reissues and errors:

- The first release of a release group is the earliest dated event over all its releases, so a later reissue or remaster cannot move it; only Album, EP and Single groups count (no compilations or broadcasts). Release years outside 1860 to 2027 are dropped.
- A person's begin date is a birth date, so it is never used as a career start; it only rejects a first release before age 10. A group's begin date is its formation; a release more than 2 years before it is treated as one side being wrong and the later year is used.
- One artist cannot date a genre: the date is the earliest career start that has at least 2 artists starting within 10 years of it, and genres with a single artist stay undated. The naive earliest year is kept only for the comparison below.
- Artist-genre links resolved as: person release 31,302, group both 12,113, none 4,817, artist not in dump 452, group release only 397, person release before age 10 163, group begin only 108, group release before formation 79.

| Measure | Before | After |
|---|---|---|
| Genres with a date (all genres) | 1,753 (26.4%) | 1,932 (29.1%) |
| Genres with a date (genres with an edge) | 1,708 of 5,782 (29.5%) | 1,886 of 5,860 (32.2%) |

**179 more genres get a date** (dated by no other source; 1,361 genres have at least one artist with a usable career start, 826 pass the support rule, 535 are held back by it).

Comparison with the existing dates where both exist (difference = artist-derived year minus reference year):

| Artist-derived vs reference | Genres | Median difference (years) | Within 10 years | Within 25 years | More than 10 later | More than 10 earlier |
|---|---|---|---|---|---|---|
| earliest vs dbpedia:culturalOrigins | 654 | 3 | 403 (61.6%) | 566 (86.5%) | 185 | 66 |
| earliest vs wikidata:P571 | 775 | 0 | 493 (63.6%) | 653 (84.3%) | 189 | 93 |
| supported vs dbpedia:culturalOrigins | 499 | 2 | 346 (69.3%) | 443 (88.8%) | 113 | 40 |
| supported vs wikidata:P571 | 579 | -1 | 384 (66.3%) | 491 (84.8%) | 130 | 65 |

A genre usually exists before its first notable artist is credited with it, so a late bias is expected. Against Wikidata P571 the supported artist-derived year is more than 10 years later for 130 genres and more than 10 years earlier for 65, with a median difference of -1 years: the bias is small on the median, but the spread is wide (about two thirds within 10 years). The dates rank after Wikidata and DBpedia and are labelled `musicbrainz:artists`, with a `date_support` count on the node.

Tables kept for album matching later: `release` (barcode, release group), `release_group` with `release_group_first_release`, `artist_credit_name`, `url`, `l_release_url` and `l_release_group_url` (joined to relationship names through `link` and `link_type`).

## MusicBrainz genre relationships (what the spike first found)

- Statistics page: 3,555 genre-to-genre relationships (`Genre-Genre relationships: 3,555 0.0% has influences of 1,764 1,946 54.7% is a fusion of 182 182 9.4% has subgenre 1,609 1,609 45.3%`).
- Web API: not reachable. `/ws/2/genre/all` lists 2,230 genres (id and name only). A genre lookup with `inc=genre-rels` returned zero relations for 6 of 6 well-connected probe genres (rock, heavy metal, house, hip hop, jazz, techno); the response holds only disambiguation, id, name. The API documentation says `genre-rels` loads only genre-to-genre relations, and the genre resource does not serve them. The relations appear on each genre's HTML page, which this spike does not scrape. They are now read from the dump instead.
- Database dump: yes, and in the CC0 core dump. `lib/MusicBrainz/Server/Constants.pm` lists `l_genre_genre` (plus `genre`, `link`, `link_type`) in `@CORE_TABLE_LIST`: genre yes, l_genre_genre yes, link yes, link_type yes; none are in the CC BY-NC-SA derived dump.
- File: `mbdump.tar.bz2` in `https://data.metabrainz.org/pub/musicbrainz/data/fullexport/20261210-162346/`, listed at **7G** (one bzip2 tar of all core tables; over the 100 MB limit, so the first run did not fetch it; the owner approved one stream of it for the run described under MusicBrainz dump results). Relationship type names come from `link_type` joined through `link`.
- No JSON dump covers genres: `json-dumps` offers only area, artist, event, instrument, label, place, recording, release, release-group, series, work.

## Reproducibility and checks

- Every raw response is cached under `cache/<source>/<sha256 of method, URL and parameters>.json` with its fetch time; cached entries never expire on their own (delete the folder or pass `--refresh`).
- Limits: Wikidata at most 5 parallel queries and a 60 s client timeout; DBpedia and MusicBrainz one request at a time, one second apart; DBpedia pages of 5,000 rows against its 10,000 cap; User-Agent `music-visual-spike/0.1` with no contact details.
- Sanity assertions (`pipeline/checks.py`) run on every build and again on the written `out/graph.json`: unique node IDs, no edge to a missing node, no self loops, no duplicate edges, known edge types with the right endpoint kinds, provenance on every edge.
- MusicBrainz dump tables live in `data/parquet/` (written by `python -I pipeline/dump.py convert`, after `pipeline/stream_dump.sh <folder>` extracted the named members into `data/mbdump/`); the build reads them like a cached source, so `uv run python -m pipeline --offline` needs no network. Without `data/parquet/` the build skips the dump relations and the artist-derived dates. The raw text files were deleted after the row counts matched; rerunning the stream is not needed unless the dump is refreshed.
- The dump checks also run on every build: the direction of the MusicBrainz relations is asserted on known cases, and artist-derived dates must be plausible years with at least two supporting artists.
- Source status this run: wikidata ok, dbpedia ok, musicbrainz ok.

## Interpretation and next steps

### Connected genre tree: GO

- Wikidata's subclass-of edges alone connect 5,682 genres, 99.6% of them in one component. DBpedia adds about 100 genres and 5,168 genre pairs Wikidata does not have, mostly stylistic origin, derivative and fusion links. The MusicBrainz dump adds 78 more connected genres (5,860 in all, 99.4% in the largest component) and 1,483 genre pairs neither of the others had, so the three sources stay complementary: only 2,511 of 15,078 pairs (17%) are held by two or more of them.
- The MusicBrainz relations are the biggest source of genre-to-genre influence (1,764 of 2,031 edges; Wikidata has 365), and they add 1,380 subgenre and 123 fusion edges to the hierarchy and fusion layers. Their direction was read from `link_type` and agrees with the other sources everywhere they overlap: 1,174 of 1,174 subclass pairs, 228 of 228 DBpedia subgenre, 59 of 59 DBpedia fusion (which also confirms the DBpedia fusion convention the earlier report only checked by eye), 98 of 98 Wikidata influence, and 486 of 491 DBpedia stylistic-origin pairs.
- The tree is dense but noisy, and the new edges make it denser: 39.5% of all genres (46.1% of those with a parent, up from 43.5%) have two or more parents, there are still three small cycles, and a few Wikidata parent edges are plain wrong (a Dominican genre under an Indian hip hop line, for example). Treat the data as a graph and draw a spanning tree with the parent rule in the hierarchy section. That rule now leaves 17 genres to a human (22 before).
- 789 genres (12% of the 6,649) still have no edge at all, down from 867. Of the 74 genres only MusicBrainz has, 67 now connect and 54 join the main component; the rest stay isolated. What would reduce the remainder: the gap filler from the plan (LLM edges with a quoted sentence and a human approving), and dropping genres that are really place or form labels ("music of ...").

### Genre dating: NO-GO as a complete layer, workable as a partial one

- 32.2% of connected genres (29.1% of all genres) have a date, up from 29.5% (26.4%). Wikidata inception gives 22.7%; the other Wikidata date fields add 0.4 points; DBpedia's cultural-origins field adds about 6 points; the MusicBrainz artist-derived dates add 179 genres (about 3 points). Where both sources give a date, Wikidata and DBpedia agree within 10 years 89% of the time.
- The artist-derived dates are a weaker signal than the other two: against Wikidata inception 66% are within 10 years and 85% within 25, against DBpedia 69% and 89%, median difference about zero, but many genres differ by more than 10 years in either direction. They are kept because they need no text parsing and cover genres that have artists but no encyclopedic date, and they rank last. Requiring two artists within ten years of each other (so one wrong date cannot date a genre) removes 535 of 1,361 candidates and raises agreement by 3 to 8 points.
- Dates cluster in 1950 to 2000, so an era slider would look right for modern genres and thin for the older folk and regional families.
- To reach the 50% line I would, in order: (1) inherit a labelled "derived" date range from dated parents and stylistic origins (a genre is not older than its origin); (2) date the root families coarsely by hand (about 75 roots); (3) have the LLM gap filler propose a year from each Wikipedia lead with a quoted sentence, human approved. MusicBrainz genre tags on releases are CC BY-NC-SA and stay excluded; the artist route above uses only core, CC0 tables, and first release dates are rebuilt from release events because `release_group_meta` lives in the non-commercial derived dump.

### Artist influence: NO-GO against 5,000, with a caveat on the count

- All 9,851 Wikidata influenced-by rows between two MusicBrainz-linked artists are already in. Raising the sitelink threshold or fetching more artists will not add edges; the edges are the limit.
- 5,590 artists sit on an influence edge, but 1,492 of them carry no musician flag, and the best-sitelinked of those are plainly not musicians (Jesus Christ, Shakespeare, Einstein, Aristotle, Putin). Requiring both ends to be flagged musicians gives 3,956. That filter is a lower bound, because some real musicians lack a genre or occupation statement, so the true figure lies between 3,956 and 5,590. Only 897 artists have five or more links, so the connected core is thin.
- DBpedia gives nothing here: musicians carry influence only as free infobox text.
- Options: allow edges where one end has no MusicBrainz ID and resolve it through other IDs on the Wikidata item; add ListenBrainz similarity as a separate "related" type (plan); use the LLM-proposed edges with human approval; or accept a smaller, famous-act-first artist layer and say so in the interface. The best-connected artists are the Beatles, Bowie, Dylan, the Clash and similar Western acts, as the plan expected.

### Data quality items found

- DBpedia mints extra resources for infobox sections (`Heavy_metal_music__Heavy_metal__1`). They were duplicates of real genres; 166 were folded into their page's node and the rest are kept.
- Wikidata mixes geography into the genre tree ("music of ..." items are instances of music genre), which makes "regional music" the largest root (about 3,900 descendants).
- The fusion direction follows DBpedia's property (the listing genre is the parent). I checked a few cases by eye; it has not been verified against Wikipedia infoboxes.
- The core dump is the practical way to get MusicBrainz genre relations: the web API does not serve them. One 7.8 GB stream took 7 minutes 21 seconds, the kept tables are 1.7 GB as Parquet (the `url` table alone is 0.75 GB and is the first thing to drop if disk matters), and a rebuild from the cache and Parquet takes about five seconds.
- Wikidata's SPARQL endpoint was the slow part: deep OFFSET paging over the 52,000 notable artists timed out, so that set is fetched by sitelink-count ranges instead. The first full fetch took about 25 minutes of wall time; reruns from the cache take about three seconds.
