# Music Visual: plan

Status: planning. Last updated 11 December 2026.

## Goal

An interactive, endlessly explorable map of music connections: how artists influence each other, how genres descend from one another, and how both move through eras. It should feel crazy but pleasurable to explore. Visitors can listen to albums and open them in their own platform (Tidal, Apple Music or Spotify).

## Core structure

The map is about genres and subgenres and how they connect with each other.

- Hierarchy: genres contain subgenres (for example rock, then punk rock, then pop punk). A subgenre can have more than one parent, so this is a graph with a tree-like backbone, not a strict tree.
- Cross-connections between genres: stylistic origin (what a genre grew out of), derivative forms, fusion (two genres combined) and influence.
- Layout: the hyperbolic view draws the hierarchy as a spanning tree and the cross-connections as arcs between branches. Each connection type has its own look, so descent and fusion are told apart at a glance.
- Artists and albums hang off genres as examples and are the doorway to listening.

## Decisions so far

- Platforms the owner uses: Tidal, Apple Music, Spotify.
- 2D-first interaction, drawn by a 3D-capable engine (three.js) with a tilted, nearly flat camera. A 3D galaxy mode comes later as a camera change.
- Public, free, non-commercial site.
- No backend and no accounts. Platform tokens, if any, stay in the visitor's browser.
- No Apple Developer Program fee for now ($99 a year). Apple MusicKit login is an optional later phase.
- Genre-first (confirmed), with artists as examples of each genre. A lens switch lets the visitor regroup the map by their own platform's categories instead (see Lenses).

## Look and feel

Mood references (Pinterest):

- https://pt.pinterest.com/pin/52706258128731395/ (pale, line-based audio ribbons)
- https://pt.pinterest.com/pin/1123648175809400008/ (dark network of glossy red spheres)
- https://pt.pinterest.com/pin/504614333269461487/ (white particle sphere with glowing filaments)
- https://pt.pinterest.com/pin/239746380152101306/ (multicolour filament mass)
- https://pt.pinterest.com/pin/1147995761299542800/ (cyan and violet burst with instrument panel)
- https://pt.pinterest.com/pin/504403226998868279/ (hyperbolic spherical graph)

Direction:

- Near-black ground by default. Hue marks the genre family. Alternate themes: mono white, pale, and red accent.
- Hairline curved edges, additively blended so dense areas glow, with bright bulbs at the tips. Needs edge bundling and a bloom pass.
- Radial bursts: select a node and its lineage fans out from a core.
- Hyperbolic view for the genre tree: the focus is large and everything else shrinks towards the rim, which gives the endless feeling.
- Instrument panel: corner brackets, readouts and sliders become real controls (era slider, edge-type toggles, family filters).
- Pulses travel along edges from the older influence to the newer artist, showing direction.
- Sparse labels: small monospaced tags with leader lines, only for what is in focus.
- Semantic zoom: eras, genres, artists, albums, tracks, loaded in tiles. A drift mode flies along influence edges and plays a preview at each stop.

## Data layer

The graph is built offline from open, bulk-downloadable sources and served as static files.

| Layer | Source |
|---|---|
| Genre family tree | MusicBrainz genre relations, DBpedia (stylistic origin, derivative, subgenre, fusion), Wikidata subclass of. Joined on MusicBrainz genre ID and Wikipedia page |
| Artists and dates | MusicBrainz (MBIDs, begin and end dates), starting with the few thousand most notable |
| Artist influence | Wikidata P737 and DBpedia influencedBy, between MusicBrainz-linked artists |
| Genre dates | Wikidata inception (about 21% covered), then infobox text, then the earliest release in the genre |
| Gap filler | Derived genre-level edges (labelled "derived"). LLM-proposed edges from Wikipedia text, each with a quoted sentence and a human approving it. ListenBrainz similarity as a separate "related" type |

Researcher counts (live queries, Dec 2026): about 3.5k genre-to-genre edges in MusicBrainz, about 8.4k stylistic-origin, derivative, subgenre and fusion edges in DBpedia, about 8k subclass-of edges in Wikidata, and about 9.9k artist-to-artist influence edges in Wikidata among about 337k MusicBrainz-linked artists. Artist influence is the thin spot and skews towards famous Western acts.

Do not use: AllMusic, Rate Your Music and Musicmap (reuse prohibited), Last.fm (terms bar a baked dataset), Every Noise at Once (frozen since Nov 2023).

Licensing: DBpedia and Wikipedia data is CC BY-SA, so publish the merged graph under CC BY-SA with an attribution page. Leave out MusicBrainz tags and ratings (CC BY-NC-SA).

## Lenses

The default lens is the open-data genre tree. A visitor can switch to categories from their own platform. A lens is a mapping from artists and albums to categories, used to colour, label, filter and optionally regroup the map. The influence and genre edges and the layout stay fixed, so switching is instant and nothing is lost.

- Default: open-data genre families.
- Apple genres lens (checked 11 Dec 2026): the keyless iTunes API returns one `primaryGenreName` per artist, album and track. The taxonomy is coarse (about 51 subgenres under Music, including regional ones). It works for every visitor with no login, because we match artists and albums to Apple IDs at build time and ship the genre.
- Your playlists lens: Spotify's account-data export includes playlist and library files, so the visitor's own playlists can act as categories. Apple's export has no library file. A Mac Music "Export Library" XML carries a Genre key and could be a later import.
- Not reachable: Spotify's own editorial categories (browse categories removed Feb 2026, editorial playlists closed to new apps Nov 2024) and Tidal's (access tier unverified). Spotify artist `genres` for new apps: unverified.
- Later: a regroup animation where nodes drift into category clusters and back.
- Data model: each lens is a small lookup table (artist or album ID to category), built at import time or shipped in the bundle for keyless sources.

## Listening and connecting

1. Listen, no login:
   - Embeds: Apple Music, Spotify, Tidal and YouTube. Logged-out visitors get previews and signed-in subscribers get full tracks (the Apple and Tidal facts are secondhand). Only Spotify documents JavaScript control (iFrame API: play, pause, seek, events), so the in-page player dock uses the Spotify embed. Apple and Tidal embeds are shown as they are.
   - Apple IDs: the keyless iTunes API (CORS open, about 20 calls a minute, lookup by barcode) is used only to find an Apple album id, at click time and cached for the session. Its 30-second preview files are not used, because the terms restrict them; previews come from the platform embeds instead.
   - "Open in..." buttons: the visitor picks a platform once (stored locally) and the button deep-links to the album. Formats: `open.spotify.com/album/<id>` (opens the app if installed), `music.apple.com/<storefront>/album/<slug>/<id>` (universal link, app handoff in Safari), `tidal.com/album/<id>` (app handoff unverified).
   - Album IDs resolved at build time: MusicBrainz release group, then UPC, then ISRC. Odesli is a fallback only. Ship only the ID map.
2. Your layer from an export file:
   - Spotify: the extended streaming history covers the whole account, one JSON row per play with timestamp, artist, track, album and track URI (no artist IDs, no genre). Account data adds playlist and library files. One real export of 227k plays was about 155 MB, so parse in a worker. Waiting time is unclear: about 4 hours to 30 days reported.
   - Apple: privacy.apple.com, up to 7 days. The CSVs are thin: daily play counts with a combined "Artist - Song" string, no album and no IDs. The detailed play log can omit the artist.
   - Tidal: no confirmed self-service export. Use the paste list.
   - A Last.fm CSV is a possible common format.
   - Read in the browser, never uploaded. Match names to MusicBrainz artists and keep only totals per artist, with a delete button.
   - Your artists glow, and the timestamps let the time scrubber replay your own listening.
   - Instant fallback: paste or type a list of favourite artists.
3. Optional Spotify login for the owner plus up to 5 friends (PKCE, no backend): live top artists, save album and playlist actions. Store nothing from Spotify.
4. Optional, later: Apple MusicKit ($99 a year) and Tidal login, if Tidal approves access.

## Architecture

- Build-time pipeline (Python scripts, DuckDB) turns source data into a static bundle: typed edges, provenance, dates, and a precomputed layout in zoom tiles.
- Front end: TypeScript, Vite, three.js with instanced rendering.
- Static hosting only. No database, no accounts.

## Phases

0. Data spike (done 11 Dec 2026, see Spike results): merged genre graph with coverage numbers. The MusicBrainz dump was streamed and merged too. (Export formats, embeds and the iTunes API were also checked on 11 Dec 2026; see above.)
1. Look-and-feel prototype (done 11 Dec 2026): about 100k nodes at 60 fps on a laptop, with the time scrubber and the lens switch (colour only, genre lens first). The hyperbolic genre-tree view is not built yet.
2. Listening (done 11 Dec 2026): album data, album lists, cover art, click-to-load embeds, open-in links and search fallbacks.
3. Your layer. Done 11 Dec 2026: export import (Spotify and Apple files, zip, paste list), name matching with aliases, the "Your listening" lens and the Your music panel. Still to do: listening replay along the time scrubber, platform lenses (the visitor's own platform categories, as far as the data allows), optional Spotify login (a separate plan is in progress in another session).
4. Curation tool: approve LLM-proposed influence edges.
5. Galaxy mode, drift mode, ripples and launch.

## Risks and unverified

- Spotify: new terms bind existing developers from 7 Jan 2027. The policy bans "derived metrics" and use for ML (researcher's reading, not Spotify's). Whether storing platform IDs counts as a persistent database is unverified.
- Spotify caps development-mode apps at the owner plus 5 users, under a "private personal use" licence.
- Audio-reactive visuals: do not plan on analysing DRM playback (Spotify SDK, MusicKit). Apple's preview terms say previews are streamed only, not downloaded or cached, which arguably rules out fetching preview bytes to analyse them (previews do allow cross-origin reads technically). In v1 the ripples are driven by playback state, genre and era, not real audio.
- Export import: large files (parse in a worker), ambiguous names, changing formats, and days of waiting for the export.
- Odesli may stop working (reported no new keys). Tidal facts are secondhand because its developer portal would not load.
- Unverified: MusicBrainz genre relations in the CC0 dump (the spike checks), JavaScript control and terms for Apple and Tidal embeds, whether Tidal links open the native app, Tidal export and genre access, Spotify artist `genres` for new apps, Tidal rate limits and scopes, ListenBrainz similarity licence.

## Spike results (11 December 2026)

Pipeline and full report are in `spike/` (`spike/REPORT.md`). Rerun from the cache: `cd spike && uv run python -m pipeline --offline`.

- Genre graph: 6,649 genres, 5,860 with at least one edge, 99.4% of those in one component (after adding MusicBrainz). Edges from Wikidata and DBpedia: subclass 8,072, stylistic origin 5,083, derivative 1,183, subgenre 771, fusion 645, genre influence 365, plus 3,169 from MusicBrainz. Wikidata and DBpedia overlap little (961 of 13,595 pairs), so all three are needed. Verdict: go.
- Hierarchy: 8,943 parent-child pairs, 74 roots, depth 7 by shortest path (12 by longest), 46.1% of genres that have a parent have two or more, 3 small cycles, 789 orphans. Spanning-tree rule: drop a parent that is an ancestor of another parent, then prefer most sources, then most descendants, then earliest date. 17 genres stay ambiguous.
- Cross-links: stylistic origin touches 1,568 genres, derivative 714, fusion 475, influence 397 (1,769 genres in all).
- The biggest roots are regional music (3,902 descendants), popular music, folk, Latin and dance. Wikidata puts geography in the genre tree, so "music of <place>" should become a separate region dimension (a possible lens), not a parent genre.
- Genre dates: 32.2% of connected genres are dated (artist career starts added 179 genres, labelled with a support count), still short of a 50% target. Next: inherit dates from parents and origins, date the roots by hand, add LLM-proposed dates that you approve, and show confidence.
- Artist influence: 3,956 to 5,590 artists, depending on whether non-musicians are filtered out. Every Wikidata edge between MusicBrainz-linked artists is already in, and DBpedia adds nothing. Treat it as a famous-core layer. The rest connect through genre membership (49,431 artist-to-genre edges, but only 1,402 genres have artists).
- MusicBrainz dump (streamed once, checksum verified, never stored): all 3,555 genre relations merged (3,169 edges, 1,483 genre pairs new to us). Direction agrees with Wikidata and DBpedia on shared pairs. MusicBrainz now supplies most genre-to-genre influence edges. The kept tables (1.71 GB as Parquet in `spike/data/parquet/`) also hold artist dates, release dates and release barcodes and URLs for later dating and album matching. First-release dates are rebuilt from release events, because the ready-made table is in the non-commercial dump.

## Phase 1 and 2 results (11 December 2026)

- Phase 1 renderer: Vite, TypeScript and three.js app in `app/`. Real bundle at 60 fps and 100k synthetic nodes at about 56 fps, measured in the owner's real Chrome on a 120 Hz Retina Mac. The first version was sluggish: a picking bug drew every glow sprite screen-sized while a hover read-back was pending, and the loop ran at 120 fps while idle. Fixed with render on demand, a resolution governor (Auto, High, Low), level of detail and throttled picking. Idle load is now near zero.
- Album data: 27,311 albums for 4,982 of the 5,000 most notable artists (Spotify id on 68%, Apple 70%, Tidal 37%, YouTube 5%, none on 17%), and "start here" lists for 873 genres. Only 1,402 genres have any artist at all, so most of the genre long tail has no listenable examples yet.
- Listening UI: album lists from local data (no third-party request), a dock with cover art from the Cover Art Archive (three hosts: coverartarchive.org, archive.org and its CDN), "Open in" deep links with search fallbacks, and click-to-load embeds. Nothing third-party is requested before a click. Verified embeds: Spotify, Tidal, Apple Music and YouTube (via youtube-nocookie). The embed sandbox needs `allow-same-origin` (Apple stays blank without it) and the browser default referrer policy (YouTube errors with no-referrer). A recommended Content-Security-Policy is in `app/README.md`.
- Known weak spots: an Apple barcode lookup can match a wrong album when the API returns unrelated results (capped at 3 results as a guard); opening an album from a genre list replaces the genre selection; the selection panel is short at 1200 by 800 with the dock open; the Spotify frame leaves a white block under the compact player; audio and signed-in playback were not tested.

## Phase 3 results (11 December 2026)

- Import core (`app/src/you/`): reads Spotify extended and basic history, Apple CSVs, Last.fm-style CSV and pasted lists, in a background worker. A synthetic 227,000-play export (169 MB, 20 files) imports in about 0.9 s with no main-thread gap over 18 ms. Only whitelisted fields are read; zips open only history files; nothing identifying is kept (tested with planted canary strings). Totals per artist are kept in memory; saving to IndexedDB is opt-in and off by default, and a bundle fingerprint drops stale data. Formats come from third-party notes and documented fields, not from a real Apple or Spotify export. Test with real exports when they arrive.
- Panel and lens: Your music panel (files, paste, progress, summary, top genres and artists, remember, delete), a "Your listening" colour lens (brightness and size by square-root of plays; listened nodes ignore level-of-detail cut-offs), and a "You" block for selected nodes. Pan and zoom hold 60 fps with the layer on and idle draws nothing.
- Coverage: matching 538 real artist names went from 91.6% to 99.8%. Causes of the old misses: labels stored as Wikidata ids, wrong merges of items sharing a MusicBrainz id, and name variants. The bundle grew to 48,276 nodes (41,627 artists, 96,411 edges; 7.1 MB raw) with 15,000 more artists admitted by a notability score, plus an optional `aliases.json` (46,985 alternative names, 1.2 MB raw) fetched only when an import starts. Artist family is now a vote over the artist's genres. Albums stay at 5,000 artists.
- Known weak spots: most new artists are obscure; existing artists moved a median of about 25 layout units; 11 ambiguous names resolved by connectivity; some family colours are debatable (Fela Kuti, Taylor Swift); search does not use aliases; Wizkid and other artists without a MusicBrainz id on Wikidata cannot be matched offline; a real-world listening history will match less than the famous-name test list.
- Process note: the swap into the live bundle was applied, rolled back by the owner, then re-applied. Rollback is `git checkout -- app/public/data` (plus removing the untracked `aliases.json`).

## Sources (research, 11 December 2026)

- MusicBrainz relationship types: https://musicbrainz.org/relationships/artist-artist and https://musicbrainz.org/relationships/genre-genre
- MusicBrainz database and licence: https://musicbrainz.org/doc/MusicBrainz_Database
- Wikidata influenced by (P737): https://www.wikidata.org/wiki/Property:P737
- DBpedia: https://dbpedia.org/page/Music_genre
- Spotify access tiers: https://developer.spotify.com/documentation/web-api/concepts/access-tiers
- Spotify terms: https://developer.spotify.com/personal/documentation/terms.md
- Apple developer tokens: https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens.md
- Tidal discussions: https://github.com/orgs/tidal-music/discussions/8
- Prior art: Musicmap, Every Noise at Once, Melodigging, Genregraphy (https://notbigmuzzy.github.io/genregraphy/)
