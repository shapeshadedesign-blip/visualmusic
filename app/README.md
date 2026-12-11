# Music Visual app

Browser prototype of the genre and artist map (phase 1 of `../PLAN.md`): about 48k nodes (6.6k genres, 41.6k artists) and 96k typed edges drawn with three.js, with a time scrubber, a colour lens switch, selection with travelling pulses, search, an about panel, album listening (phase 2: album lists, a listen dock, open-in links and click-to-load players) and a layer for the visitor's own listening history (phase 3: the "Your music" panel and the "Your listening" colour lens). Static files only: no backend, no network fonts, no analytics.

## Commands

Run from `app/`.

| Command | What it does |
|---|---|
| `npm install` | Installs the pinned dependencies |
| `npm run dev` | Dev server on http://localhost:5173 |
| `npm run typecheck` | `tsc --noEmit`, TypeScript strict |
| `npm run test` | Vitest unit tests |
| `npm run build` | Typecheck, then a production build in `dist/` |
| `npm run preview` | Serves `dist/` |

Query parameters: `?debug` shows a frame-rate, draw-call, pixel-ratio and render-scale readout (it says "idle, no frames" when the map is still) and exposes `window.__mv` (scene, graph, selection, scrubber, label layer, profiler) for scripted checks, including `__mv.scene.benchmark(n)`, which times n frames back to back with a GPU read-back, independent of the frame scheduler. `?stress=100000` replaces the bundle with synthetic clustered data of that size (about 2.5 edges per node, same edge-type mix and year coverage as the real bundle; capped at 500,000). Both can be combined. On the real bundle (not `?stress`), `__mv.you` drives the history importer from the console (see "Your layer").

## Controls

- Drag: pan. Wheel or trackpad pinch: zoom towards the cursor. Two-finger pinch on touch screens.
- Right-drag, or drag with Shift, Alt or Ctrl held: tilt and turn (limited range). Era depth shows through the tilt.
- Hover: highlight and label. Click: select. Click empty space, press Escape, or use Clear to deselect.
- `/` focuses the search box. Arrow keys and Enter pick a result; the camera flies to it.
- Bottom bar: Play runs through time; the slider sets the latest year shown. Later nodes fade out on the GPU.
- Right panel: colour lens (Genre family, Era, Your listening once data is loaded), Your music (open the panel, readout, layer toggle, delete), your platform (Tidal, Apple Music, Spotify, YouTube Music), quality (Auto, High, Low), unconnected genres, bloom, mono white theme, edge types, About and data.
- Quality: Auto (default) draws at a pixel ratio of at most 1.5, with 2x multisampling, and draws a lower share of that resolution (0.8, then down to 0.5 if frames run over budget) while the camera moves, returning to full when the view settles. High draws at the full pixel ratio up to 2 with 4x multisampling and full bloom. Low draws at ratio 1 without multisampling and with the cheaper quarter-resolution bloom. The choice is not stored.

## Listening

- Selecting an artist lists its albums, oldest first; selecting a genre lists "Start here" albums with artist and year. This is local data only. An album with no known platform id carries a "no link" mark.
- Clicking an album opens the listen dock (bottom left, in the same column as the selection panel and above the scrubber), selects its artist on the map and requests the cover from the Cover Art Archive. Escape closes the dock (a second Escape clears the selection); Hide collapses it and leaves a loaded player running; Close removes the player. Focus moves to the album title on open and back to the album row on close.
- Your platform is chosen in the dock the first time and can be changed in the Controls panel. It is kept between visits in `localStorage` (key `music-visual.platform`). The only other thing that can be kept is the visitor's own listening totals, and only after they tick "Remember on this device" (IndexedDB, see "Your layer").
- Open: "Open in <platform>" (a deep link in a new tab) when the album has an id there, "Search in <platform>" otherwise. For Apple Music with a barcode but no id, pressing Open first looks the id up (see below), then the button becomes the direct link; it is a second press because a browser may block a tab opened after a network wait. The Apple Music link carries no country code (`https://music.apple.com/album/<id>`); Apple redirects it to a storefront page (checked once: a 301 to the `us` storefront; what a visitor in another country gets was not checked).
- Play here: click-to-load. Until pressed, the dock says which host will be contacted and that it may set cookies. The player is a sandboxed iframe (`allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox`; without `allow-same-origin` the Apple Music player stays blank) with `allow` limited to `encrypted-media` (Apple Music also `autoplay`, from its own embed snippet; unverified, as audio was not played). The frame uses the browser's default referrer policy, because YouTube answers error 153 without a referrer.
- Fallback when the chosen platform has no id: Apple Music tries the barcode lookup first; then any other platform with an id, in the order Spotify, Tidal, YouTube Music, Apple Music, and the dock says so; otherwise only the search link. In this data, with Tidal chosen 12,613 albums use another platform and 4,710 have no id anywhere (4,710 is also the figure for Spotify and YouTube Music); with Apple Music chosen 19,239 have an id, 5,426 need the lookup, 385 fall back to another platform and 2,261 have only search.
- Apple lookup: `https://itunes.apple.com/lookup?upc=<barcode>&entity=album`, only on a click (Open or Play here) and only when Apple Music is chosen, the album has a barcode and no Apple id. Limited to 12 calls a minute in the page (the API allows about 20), cached in memory and in `sessionStorage` (cleared when the tab closes). Only the collection id is read; preview URLs are not used. The API answers a barcode it does not know with nothing or, for some, a list of 14 to 24 unrelated albums, so a response of more than 3 results is treated as no match.
- Ids are validated before they reach a URL or frame (digits for Apple and Tidal, 22 base62 characters for Spotify, `OLAK5uy_` plus 33 URL-safe characters for YouTube); text in search links is URL-encoded; the data never goes into `innerHTML`.
- Album data (`public/data/albums/`) loads only when a node is first selected, as a separate chunk plus the albums manifest and file. The manifest is compared with the bundle's checksums and node counts first; on a mismatch the large file is not fetched, listening is hidden (including the platform choice in Controls) and the console warns. The check compares the albums manifest with the checksums that `manifest.json` claims; it never hashes `nodes.bin`, `edges.bin` or `labels.json` itself and does not require all three to be listed. It protects against a stale albums file, not against a partially deployed bundle.

## Data bundle

`public/data/` is produced by the Python pipeline (see `public/data/README.md`; this app only reads it). Current files, raw sizes: `nodes.bin` 1.59 MB, `edges.bin` 1.06 MB, `labels.json` 4.66 MB (7.3 MB together, about 3.1 MB gzipped; the map draws from the first two, labels load after the first frame), `manifest.json` 14 kB, `albums/albums.json` 3.6 MB for the 5,000 most notable artists, and the optional `aliases.json` (1.23 MB, 0.44 MB gzipped). Counts: 48,276 nodes (6,649 genres, 41,627 artists) and 96,411 edges, 1,607 genres with artists. Artists with no influence edge are included when Wikidata gives them a music genre.

- `aliases.json` holds 46,985 alternative names (another spelling, a former name, a band billed under its leader) as normalised name to artist node. It is fetched from the same site only when an import starts, never at page load and never for a visitor who does not use "Your music". Before it is used, its size and SHA-256 are compared with `manifest.optionalFiles` and its bundle fingerprint (checksums of the three main files, and the short key they give) with the bundle in use. On any failure the console gets one plain warning, the summary says that only the names on the map were matched, and the import carries on. Names on the map are matched first; an alias is tried only when the primary lookup fails and can never replace a primary name. It is posted to the import worker with the matcher data (`src/you/aliases.ts`, `matcher.ts`).
- Selecting an artist or genre flies the camera to the node as it is drawn, lifted by its era (`z` times `Z_SCALE`), with the camera kept clear above it. Before, the camera aimed at the node's x and y on the ground, which left late-era nodes off the screen.

## Content-Security-Policy

Recommended for deployment (a response header; adjust the origin list if a host changes). It was checked against the production build with album lists, the cover and a YouTube Music player. Do not add it to `index.html` or the Vite dev server, whose client needs inline scripts and a WebSocket.

```
default-src 'self';
script-src 'self';
style-src 'self';
style-src-attr 'unsafe-inline';
img-src 'self' data: https://coverartarchive.org https://archive.org https://*.archive.org;
connect-src 'self' https://itunes.apple.com;
frame-src https://open.spotify.com https://embed.music.apple.com https://embed.tidal.com https://www.youtube-nocookie.com;
font-src 'self';
object-src 'none';
base-uri 'self';
form-action 'none';
frame-ancestors 'none';
worker-src 'self'
```

- `img-src`: the Cover Art Archive redirects to archive.org and then to a numbered `*.archive.org` host, so all three are needed.
- `connect-src`: the iTunes lookup. Everything else is read from this origin.
- `style-src-attr`: the interface sets colours with `style` attributes.
- `worker-src 'self'`: the history importer runs in a same-origin module worker (`assets/worker-*.js`, a separate lazily loaded chunk). Without the line, workers fall back to `script-src 'self'`, which also allows it; the explicit line documents the need. No `blob:` and no new `connect-src` entry is needed: the importer's only request is `aliases.json` from the same site (see "Data bundle"), which `connect-src 'self'` already covers, so the policy below needs no change and no third-party request is added. Checked against the production build served with this exact policy.
- Also send `Referrer-Policy: strict-origin-when-cross-origin` and `X-Content-Type-Options: nosniff`.

## Your layer

Phase 3, steps 1 and 2: the import core (`src/you/`), the "Your music" panel and the map layer. Everything is read in the browser; nothing is uploaded and no request is made with the visitor's data. The core's entry point `src/you/index.ts` (usage comment at the top):

```
const you = await import('./you');                              // lazy chunk; the worker is another chunk
const matcher = you.createMatcherData(graph, labels);          // labels.json `labels`, node order
const job = you.importFiles(files, { matcher, onProgress });   // or importPastedText(text, { matcher })
const aggregate = await job.done;                              // job.cancel() terminates the worker; job.stats afterwards
const w = you.buildYouWeights(aggregate, graph);               // w.node (Float32Array, every node), w.genres
await you.youStorage.save(aggregate);                          // opt-in; load(bundleKeyOf(manifest)); clear()
```

- `YouAggregate`: `bundleKey`, `artists[]` (`node`, `plays`, `minutes` or null, `firstMs`/`lastMs` UTC or null, sparse `years`) and `summary` (`plays`, `playsMatched`, `playsUnmatched`, `ignored` by reason, `artistsMatched`, `artistsUnmatched`, `ambiguousArtists`, `playsViaAlias`, `artistsViaAlias`, `range` or null, `sources`, `filesSkipped`, `warnings`, and `topUnmatched`, the 20 unmatched names with most plays, memory only). Absent data is `null`, never 0: a pasted list has no dates or minutes.
- Errors are `ImportError` with a `code` (`too-large`, `bad-archive`, `unsupported`, `no-data`, `cancelled`, `failed`) and fixed text that never quotes a file.
- Matching (`normalize.ts`, `matcher.ts`): NFKD, Latin accents stripped (plus ø æ œ ß đ ð þ ł ı ħ), lower case, `&` as "and", apostrophes and full stops dropped (`D.M.C.` is `dmc`), other punctuation a space, leading "the" dropped. Exact match on that key, no fuzzy matching. Same key on several artists: most connections wins (ties: lower node index) and the match is counted as ambiguous. A different spelling ("2Pac" for "Tupac Shakur", "Jorge Ben Jor" for "Jorge Ben") is found through `aliases.json` (`aliases.ts`, see "Data bundle"), only after the primary lookup fails; those plays are counted separately (`playsViaAlias`) and the summary says so ("x plays matched through alternative names, such as another spelling or a former name"). `normalize.ts` is the one definition of the key: the pipeline's Python port is checked against it with `spike/tests/fixtures/normalize_cases.json` (asserted by `aliases.test.ts` here and by the Python tests).
- Formats read (matched on the last path segment): Spotify extended history `Streaming_History_Audio_*.json` and the older `endsong_N.json` (`ts`, `ms_played`, `master_metadata_album_artist_name`, `master_metadata_track_name` only for a hashed de-duplication key, episode and audiobook markers to skip podcasts); account-data `StreamingHistory0.json` / `StreamingHistory_music_0.json` (`endTime` as UTC, `artistName`, `trackName`, `msPlayed`); Apple Music "Play History Daily Tracks" (`Track Description` as "Artist - Song", `Date Played`, `Play Count`, `Play Duration Milliseconds`) and "Play Activity" (needs an artist column; plays are `Event Type` rows containing END); a CSV with an `artist` column (Last.fm style: `uts`, `utc_time`, `playcount` optional); a pasted or `.txt` list, one play per line, "Artist - something" gives the artist, a leading "1." or "-" is dropped. A play counts at 30 s or more (Spotify's own rule, applied to Spotify and to Apple rows that carry a duration). The same play in overlapping files is dropped (key: time, artist and track, held as a 53-bit hash and discarded at the end).
- Zip (`zip.ts`, no dependency, `DecompressionStream('deflate-raw')`): central directory only until an entry is whitelisted; stored and deflate; unsafe paths (`..`, absolute, drive letters, NUL), encrypted entries, other compression methods, ZIP64, split and nested archives are refused; declared size and ratio checked before reading, actual size held to the declared size while reading. Other entries (identity, payment, playlist files) are never opened: a test records every byte range read and asserts none of theirs is touched. No CRC check.
- Limits (`limits.ts`): 200 files, 300 MB per file or entry, 600 MB in all, 10,000 zip entries, 100,000 characters per JSON row or CSV field, 1,000 per list line, 5 million characters pasted, 100,000 distinct unmatched names kept.
- Worker: `worker.ts` is a module worker built as its own chunk; the main chunk only gains the dynamic imports (about 0.1 kB). Cancel terminates the worker. A 169 MB synthetic export (20 files, 232,700 rows, 183,434 counted plays) imports in about 0.9 s in Chrome with no main-thread task over 18 ms (measured with a message-loop probe); the same code in Node peaks at 66 MB of heap. Dev scripts: `node scripts/you-match-check.mjs` (matching quality on the real bundle, aliases included; 537 of 538 names in `scripts/you-match-names.txt`), `node scripts/you-match-staging.mjs` (the same check on live and staging bundles side by side), `node scripts/normalize-crosscheck.mjs` (the normaliser against the shared fixture) and `node scripts/you-gen-export.mjs <dir> [plays] [files]` (synthetic export, also written as a zip; keep it outside the repository).
- Genre weights (`weights.ts`): artist node = its plays; genre node = the sum of the plays of matched artists with an artist-to-genre edge (edge type 7) to it. An artist with several genres counts in full in each, so genre weights add up to more than the total plays; nothing is passed up to parent genres. Plain counts: scaling (for example a square root) is the map layer's job. `buildYouWeights` throws when the aggregate was matched against another bundle.
- Storage (`storage.ts`): off by default. IndexedDB database `music-visual-you`, one record holding the totals (without `topUnmatched`) and the bundle key (manifest file checksums plus node counts). `load` drops the record when the key differs ("stale") and never creates the database just by looking (an upgrade that finds none is aborted, so a visitor who never opts in has no database); `clear` deletes it. Nothing is written to `localStorage` or `sessionStorage`.
- Not verified against a real export: the Apple column names and date format (taken from third-party descriptions, not from Apple and not from a file), whether the Apple play log has an artist column, the exact Spotify account-data file names, and the `audiobook_*` fields. Sources used: Spotify's "Understanding your data" support page (basic history fields, UTC end time; the extended field list is in the "Read Me First" file of the export, which was not seen), the `@kellnerd/listenbrainz` Spotify parser types on jsr.io (extended field names), and third-party Apple notes (a ListenBrainz-import issue in `agatte/home-hub` listing the Play Activity and Daily Tracks columns, converter READMEs naming the files).

### The "Your music" panel and the layer (`src/yourmusic/`)

- Entry: the Controls panel has a "Your music" section (a button; once data is loaded a readout of plays and artists, a "Show on the map" toggle and "Delete my data") and a third colour option, "Your listening", disabled until data exists. The panel is a larger non-modal dialog in the style of About: Escape closes it when focus is inside, focus goes in on open and back to the opener on close, the map stays usable while a file is read. Its code, its CSS and the importer glue are a lazily loaded chunk; the main chunk only holds `host.ts`, the Controls section, the "You" block renderer and the shader constants.
- States (`panelState.ts`, pure and tested): import form (choose files or drop them, paste a list, steps for requesting exports), importing (progress bar, bytes over bytes, file and play counts, Cancel, an `aria-live` line that changes only when the file changes), summary (plays and artists on the map, share of plays matched, date range, source, a line on plays matched through alternative names (only when there were some), warnings as the importer gave them, an honest coverage note, "Not on the map yet" with the top 20 unmatched names, top 10 genres and artists that select and fly to the node, "Remember on this device", "Delete my data"). Every `ImportError` code has a plain sentence; `no-data` says what was looked for. A failed or cancelled import keeps any data already loaded.
- Counting, as the panel says: an artist glows by its plays; a genre by the summed plays of the visitor's artists linked to it, in full per genre (genre totals add up to more than the plays), and nothing is passed up to parent genres.
- The lens (`lenses/youScale.ts`, `yourmusic/youLens.ts`): listened nodes keep their family hue and gain brightness and radius with the square root of their weight against the largest weight of their kind (artists and genres are scaled separately); everything else is dimmed to 0.28 of its brightness; an edge with no listened end keeps 0.35 of its brightness. The weights travel in the alpha byte of the existing per-node colour textures as an emphasis code (128 means "no emphasis", above it listened, below it dimmed), so the lens cross-fade also fades the effect, nothing is added per frame and the textures are refilled once per lens change or new data. Listened nodes ignore the level-of-detail rank cut-offs and the artist dust factor (shaders `node.ts`, `edge.ts` and the pick pass; the rule is `rankWithListening` in `scene/lod.ts`), so they stay drawn and pickable at overview zoom. A listened node has a minimum on-screen radius.
- Selection: with data loaded the panel gains a "You" block. Artist: plays, time listened, first and last year, rank among the visitor's artists (rows with no data, such as hours for a pasted list, are left out, not shown as zero). Genre: plays through the visitor's artists, how many, and their top three there. A node with no listening says so in one line.
- Stored data: nothing is written unless "Remember on this device" is ticked (it is off by default, and is hidden where IndexedDB is unavailable). After the map has drawn, the host looks for saved totals (`youStorage.load`); looking never creates the database. `ok` restores them silently (the layer stays off, the panel says "Loaded from this device"); `stale` is dropped without a message; `unavailable` hides the option. A later import while the box is ticked saves the new totals over the old. Untick, or "Delete my data" (which also clears memory, takes the layer off and cancels a running import), deletes the database.
- Replay later: `YouArtist` already carries `firstMs`, `lastMs` and plays per year. A replay would feed per-node values for a given year into the same alpha path (a lens rebuild per step is linear in node count, so it needs a cheaper update of the colour B texture or a dedicated texture), keyed to the scrubber's cut-off.
- Tested only with synthetic data: the importer and this panel have been run on exports made by `scripts/you-gen-export.mjs`, never on a real Spotify or Apple Music export. Formats, file names and Apple column names come from third-party descriptions (see above).

## File layout

```
src/
  main.ts, app.ts        bootstrap, loading and failure states, wiring of state to scene and interface
  params.ts              ?debug and ?stress parsing
  data/                  types, decode (binary to typed arrays), load, graph (adjacency, effective years),
                         years (timeline mapping, visibility, histogram), labels (lazy names, search index),
                         stress (synthetic data), rng
  listen/                platforms (ids, links, embeds, fallback order), albumData (decode, lists), fingerprint and loadAlbums
                         (bundle match), itunes and rateLimiter (Apple id by barcode), preference (the stored platform), cover,
                         host (main chunk, loads the rest on first selection), controller and dock (lazy chunk; DOM)
  lenses/                lens interface and the two lenses, family palette, OKLCH colour helpers, youScale (weight to brightness and size, shared with the shaders)
  scene/                 MapScene (renderer, frame scheduling, selection state), nodes, edges, bloom, picking, labelLayer,
                         node data textures, shared uniforms; pure, tested policy: scheduler (when to draw),
                         governor (pixel ratio, render scale, post cost), lod (detail by zoom), labelPlacement (rectangles)
  you/                   history import core (see "Your layer"): matcher, parsers, zip, worker, weights, storage
  yourmusic/             the panel and its glue (lazy chunk): panelState (pure state machine, error messages), summary, youIndex and
                         youBlock (pure: ranks, top lists, selection text), restore (pure rules), youLens, panel (DOM), controller,
                         copy (all fixed text); host (main chunk, tiny: loads the rest on first open or when stored totals exist)
  debug/                 probe (stage and GPU timers) and profile (scripted runs), used with ?debug
  shaders/               GLSL as strings: common, node and pick, edge, post (bloom, tone curve)
  controls/              cameraRig (pan, zoom at cursor, tilt, fly-to), pointer (mouse, wheel, touch)
  ui/                    controlsPanel, readout, scrubber, search, about, hud, segmented, dom helpers
  testing/               fixture manifest for tests
  styles.css             instrument-panel styling
scripts/                 dev scripts for the importer: match check, staging comparison, normaliser cross-check, synthetic export generator (outside the app)
public/data/             the data bundle (read only here; produced by the Python pipeline)
docs/screens/            screenshots of the final state
```

## How it draws

- Node positions, sizes, era position, kind, year kind and colours live in data textures read by index in the vertex shader. Nodes are one instanced draw call (a quad per node, `gl_InstanceID` as the index); base edges are two instanced draw calls (a short polyline per edge, curve computed in the shader: 4 segments for edges shorter than 90 map units, 12 for longer ones); the selection's edges are another (28 segments). The scene renders to a multisampled half-float target; up to three small passes blur it at half and quarter resolution and a final pass tone-maps it onto the canvas.
- The time cut-off, the unconnected-genre switch, edge-type switches, dimming, highlight state, theme and the colour cross-fade are all uniforms or small texture writes. The CPU does no per-node work per frame. A lens change refills one colour texture (once per change, linear in node count).
- Frames are drawn on demand (`scene/scheduler.ts`). Nothing is drawn while the view is still, so an idle page uses no GPU. Camera, cut-off and other input draw at most 60 frames a second (also on a 120 Hz screen); a selection with pulses draws 30 a second while the camera is still; a hidden page draws none. When motion stops, one full-quality frame follows after 180 ms.
- Resolution (`scene/governor.ts`): the canvas is allocated at a capped pixel ratio, and the scene draws into a share of it (a viewport inside the same render targets, so changing the share never reallocates). Auto lowers that share while the camera moves and steps it down further only after several frames in a row run over the 16.7 ms budget; High and Low do not adapt. Bloom drops from half and quarter resolution to quarter only at small scale, and Low always uses the cheap form.
- Level of detail (`scene/lod.ts`): nodes are stored most notable first within each kind, so the shader hides genres and artists by rank share, computed from zoom (about half the genres and a fifth of the artists at the framed view, all of them when close; larger synthetic maps thin out earlier). Edges need both ends visible and fade out below a screen length of a few pixels; long arcs are brighter than short ones. Glow sprites are capped at 24 pixels of radius.
- Picking renders node ids into a 1x1 target through a one-pixel view of the camera and reads that pixel back asynchronously (pixel buffer and fence), never with a blocking read. It runs on a timer, not in the frame loop; hover picks are 40 ms apart at most, skipped while dragging, and wait until the camera is still. The pick pass has its own pixel-scale uniforms, so it cannot change how the main pass draws.
- Labels are DOM elements. Candidates are taken from the most notable genres, in bundle order. A layout pass runs only when the camera, selection, hover, cut-off or names change, at most about 9 times a second, on its own timer. It reads nothing from the DOM (the rectangles of the interface panels are cached with a ResizeObserver), keeps tags clear of the panels and of each other, and then writes all elements at once. The budget grows with zoom.
- Undated nodes (bundle README, "Layout"): an undated genre sits at 1960, an undated artist at its anchor genre's year (1960 if that has none). The same rule places them on the scrubber and gives the era lens colour.
- Family colours start from the manifest hues. Rock and Classical, Dance and Latin, and Metal and Sacred, whose hues are close, are separated in OKLCH by hue, lightness and chroma; a test asserts every pair of families differs clearly.
- Overlapping glow is tone-mapped on the brightest channel (soft knee), then saturation is restored as intensity rises, so dense cores keep their hue instead of washing to white. The mono theme dims nodes further so its cores keep some tone.

## How to profile

Profile in a real browser window on the real screen: headless Chrome and software rendering hide GPU cost, run at a fixed refresh and never exercise picking, labels or tilt. A free-running loop at 120 Hz on a Retina laptop was what made the first version slow, and a measurement in headless Chrome did not show it.

1. Run `npm run dev` and open `/?debug` (add `&stress=100000` for the large synthetic map). The overlay shows frames per second, draw calls, pixel ratio and render scale, or "idle, no frames".
2. In the console, `await __mv.profile.run('pan', 8, __mv.profile.drivers.pan)` records 8 seconds while a driver moves the camera. Drivers: `pan`, `zoom`, `hover`; with no driver it records the idle state. The result has the frames drawn, the gap between frames (p50, p95, p99, max, count over 25 ms), GPU time per frame where `EXT_disjoint_timer_query_webgl2` exists, JS time per stage, long tasks, JS heap change and renderer object counts (`geometries`, `textures`, `programs` should stay constant between runs).
3. Frame gaps only mean something while frames run back to back (pan, zoom); an idle or hover-only run draws few frames by design.
4. For heap growth, run a 30 to 60 second mixed interaction twice and compare; per-frame allocations show as a steady climb with sawtooth drops.
5. For whole-machine load, watch the GPU utilisation in Activity Monitor (Window, GPU History) while the page is idle and while it pulses. On a Mac, `ioreg -r -d 1 -w0 -c AGXAccelerator` prints "Device Utilization %". Apple GPUs lower their clock under light load, so ms per frame measured at low load reads higher than at full load.

## Deliberately left out

Platform lenses, listening replay along the time scrubber, Spotify login, audio previews, a player API (the dock only embeds players), a light theme, a regroup animation, 3D galaxy mode, edge bundling beyond per-edge arcs, tiled or streamed data, a worker for the first-load decode, touch hover, and an accessible text alternative to the canvas (the search box and readout are the keyboard route in). Labels come from `labels.json` and load after the first frame.
