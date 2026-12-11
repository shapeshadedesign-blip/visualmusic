# Visual Music app

Browser prototype of the genre and artist map (phase 1 of `../PLAN.md`): about 33k nodes and 75k typed edges drawn with three.js, with a time scrubber, a colour lens switch, selection with travelling pulses, search, an about panel and album listening (phase 2: album lists, a listen dock, open-in links and click-to-load players). Static files only: no backend, no network fonts, no analytics.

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

Query parameters: `?debug` shows a frame-rate, draw-call, pixel-ratio and render-scale readout (it says "idle, no frames" when the map is still) and exposes `window.__mv` (scene, graph, selection, scrubber, label layer, profiler) for scripted checks, including `__mv.scene.benchmark(n)`, which times n frames back to back with a GPU read-back, independent of the frame scheduler. `?stress=100000` replaces the bundle with synthetic clustered data of that size (about 2.5 edges per node, same edge-type mix and year coverage as the real bundle; capped at 500,000). Both can be combined.

## Controls

- The map starts flat; View in the controls switches to a globe (and back). On the globe, drag turns it, grabbing it so the point under the pointer stays under it, from any side and without a limit. Wheel or trackpad pinch zooms towards the cursor. Shift-drag, right-drag or middle-drag tilts and spins about the point in the middle, with no limit on either: the tilt goes on past the horizon (on the globe, round to the far side, though never into the surface), so it can be seen from any angle. On the flat map a plain drag orbits it instead: sideways spins it all the way round and up or down tilts it over the top and underneath without a stop, and right-drag, middle-drag or shift-drag pans it. A drag that is let go while still moving carries on and slows under friction, in every direction (turning the globe, panning or orbiting the flat map); touching the map again stops it, and it is off under reduced motion. On touch screens one finger drags (turning the globe, or orbiting the flat map), and two fingers pinch to zoom and twist to spin; on the globe they also tilt when dragged up or down together, and on the flat map they drag it along.
- On the globe each genre sits where it began, from `public/data/origins.json` (Wikidata place of formation or country of origin; fetched the first time the globe is chosen, and checked against the bundle's checksums). Wikidata names few places, so most genres sit at their country's centre and crowd round it (the bearing from the flat map's layout, the distance by rank), and a genre with no origin of its own takes its nearest parent's; with none in its line it goes to the south Pacific. Artists are round their main genre. Era is height above the surface, later eras higher. If origins.json cannot be used the globe falls back to the flat layout wrapped round a sphere (equal-area). Nodes, labels and edges behind the globe are hidden; edges are great-circle arcs that rise with their length. Searching for an artist flies to it, tilted, and floats its albums round it as covers on a ring (the Covers on the map button turns them off).
- On a phone (640 px wide or less) the controls start folded into one button, the selection and listen dock form a sheet above a one-row time bar, and the map is re-framed to the screen until it is first moved.
- Shift-click: add a node to the selection, or take it out if it is already in. The selection panel then shows one chip per node (press a chip to remove it) and how many other nodes are linked to more than one member; those nodes, and the genres labelled for them, are drawn stronger. Albums and the listen dock follow a single selection only. A plain click replaces the selection; clicking empty space, Escape or Clear empties it. At most 50 nodes can be selected (Selection is full says so), and at most 20,000 edges are drawn for a selection (the panel says when some are left out). Without a shift key: press Add to selection in the panel and then click or tap nodes, or press Shift+Enter on a search result (Enter alone replaces the selection). Removing a chip with the keyboard moves focus to the chip now in its place; the panel announces only a short line such as "2 selected". Era depth shows through the tilt.
- Hover: highlight and label. Click: select. Click empty space, press Escape, or use Clear to deselect.
- `/` focuses the search box. Arrow keys and Enter pick a result; the camera flies to it.
- Bottom bar: Play runs through time; the slider sets the latest year shown. Later nodes fade out on the GPU.
- Right panel: colour lens (Genre family, Era, and My library once a library is loaded), your library (see below), your platform (Tidal, Apple Music, Spotify, YouTube Music), quality (Auto, High, Low), unconnected genres, bloom, mono white theme, edge types, About and data.
- Quality: Auto (default) draws at a pixel ratio of at most 1.5, with 2x multisampling, and draws a lower share of that resolution (0.8, then down to 0.5 if frames run over budget) while the camera moves, returning to full when the view settles. High draws at the full pixel ratio up to 2 with 4x multisampling and full bloom. Low draws at ratio 1 without multisampling and with the cheaper quarter-resolution bloom. The choice is not stored.

## Listening

- Selecting an artist lists its albums, oldest first; selecting a genre lists its top albums (ten, one per artist, from the genre and its subgenres, the most notable artists first; a genre with no such artists falls back to its "Start here" list) with artist and year. The data holds no album popularity, so the artist's notability on the map stands in for it, and an artist's album is the first of their list. The list is local data only; the covers are not (below). An album with no known platform id carries a "no link" mark.
- Covers on the map. Selecting a genre also puts the covers of those ten albums on the map, each at its artist's position (nudged apart where they would overlap), framed in the artist's family colour. They are small buttons in a layer that lets other pointer events through; a cover opens its album in the dock and leaves the selection alone. The covers come from the Cover Art Archive (250 px, no referrer) and are requested only when a genre is selected; the Covers on the map button in the list turns that off, and nothing is requested while it is off. The layout runs when the view moves, at most about nine times a second (`listen/coverLayer.ts`, with the placement in the pure `placeCovers`).
- Clicking an album opens the listen dock (bottom left, in the same column as the selection panel and above the scrubber), selects its artist on the map and requests the cover from the Cover Art Archive. Escape closes the dock (a second Escape clears the selection); Hide collapses it and leaves a loaded player running; Close removes the player. Focus moves to the album title on open and back to the album row on close.
- Your platform is chosen in the dock the first time an album is opened, and can be changed there with Change platform. It is not in the Controls panel. It is the only thing kept between visits (`localStorage`, key `visual-music.platform`).
- Open: "Open in <platform>" (a deep link in a new tab) when the album has an id there, "Search in <platform>" otherwise. For Apple Music with a barcode but no id, pressing Open first looks the id up (see below), then the button becomes the direct link; it is a second press because a browser may block a tab opened after a network wait. The Apple Music link carries no country code (`https://music.apple.com/album/<id>`); Apple redirects it to a storefront page (checked once: a 301 to the `us` storefront; what a visitor in another country gets was not checked).
- Play here: click-to-load. Until pressed, the dock says which host will be contacted and that it may set cookies. The player is a sandboxed iframe (`allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox`; without `allow-same-origin` the Apple Music player stays blank) with `allow` limited to `encrypted-media` (Apple Music also `autoplay`, from its own embed snippet; unverified, as audio was not played). The frame uses the browser's default referrer policy, because YouTube answers error 153 without a referrer.
- Fallback when the chosen platform has no id: Apple Music tries the barcode lookup first; then any other platform with an id, in the order Spotify, Tidal, YouTube Music, Apple Music, and the dock says so; otherwise only the search link. In this data, with Tidal chosen 12,613 albums use another platform and 4,710 have no id anywhere (4,710 is also the figure for Spotify and YouTube Music); with Apple Music chosen 19,239 have an id, 5,426 need the lookup, 385 fall back to another platform and 2,261 have only search.
- Apple lookup: `https://itunes.apple.com/lookup?upc=<barcode>&entity=album`, only on a click (Open or Play here) and only when Apple Music is chosen, the album has a barcode and no Apple id. Limited to 12 calls a minute in the page (the API allows about 20), cached in memory and in `sessionStorage` (cleared when the tab closes). Only the collection id is read; preview URLs are not used. The API answers a barcode it does not know with nothing or, for some, a list of 14 to 24 unrelated albums, so a response of more than 3 results is treated as no match.
- Ids are validated before they reach a URL or frame (digits for Apple and Tidal, 22 base62 characters for Spotify, `OLAK5uy_` plus 33 URL-safe characters for YouTube); text in search links is URL-encoded; the data never goes into `innerHTML`.
- Album data (`public/data/albums/`) loads only when a node is first selected, as a separate chunk plus the albums manifest and file. The manifest is compared with the bundle's checksums and node counts first; on a mismatch the large file is not fetched, listening is hidden and the console warns. The check compares the albums manifest with the checksums that `manifest.json` claims; it never hashes `nodes.bin`, `edges.bin` or `labels.json` itself and does not require all three to be listed. It protects against a stale albums file, not against a partially deployed bundle.

## Your library

Optional. Shows where your own music sits on the map: genres glow in proportion to how many of your artists they hold, and the artists you listen to are lifted out of the dim rest. It adds a third colour lens, "My library", and a "My library only" switch that draws everything else almost black.

- Sources. Paste a list of artists (one per line; numbers and bullets are ignored; a genre name on its own line counts as that genre), which needs no login and no network. Or log in with Spotify: top artists in the three time ranges (up to two pages of 50 each) and the last 50 plays. Spotify's API gives no longer history.
- Matching. By MusicBrainz id where a source has one (none do yet), otherwise by name, folded for case, accents, "&" and "and", a leading "the" and punctuation. A name that fits more than one artist on the map is skipped and counted, never guessed. The panel shows "312 of 450 artists on the map" and the reasons for the gap. Genres come from the map, not from Spotify's `genres` field: each matched artist counts towards its anchor genre in full and towards each ancestor, halved at each step.
- Login. Authorization Code with PKCE (S256) and no client secret, entirely in the browser. Only the PKCE verifier and `state` are kept across the redirect, in `sessionStorage`, and are removed when the visitor returns. Tokens live in memory only, are refreshed in the page, and are lost on reload. A login callback is read and removed from the address bar and history before anything else runs (`main.ts`). A `state` mismatch, a tampered or repeated parameter, `?error=access_denied` and blocked storage each end in a plain message, not a login.
- Nothing is stored and nothing is requested before the visitor presses Log in. Spotify's terms forbid keeping its data or training on it. The login and matching code is a separate chunk, fetched on first use.
- Setup. Register an app in the Spotify Developer Dashboard with the redirect `http://127.0.0.1:5173/` (Spotify rejects `localhost`), copy `.env.example` to `.env.local` and set `VITE_SPOTIFY_CLIENT_ID`. Open the dev server at `http://127.0.0.1:5173/`, not `localhost`: the verifier waits in `sessionStorage`, which belongs to one origin, so the panel says where to go if the origin differs. For deployment add the production address as a second redirect URI and build with `VITE_SPOTIFY_REDIRECT_URI` set, or leave it unset to use the page's own address. While Spotify keeps the app in development mode only accounts added to it in the dashboard can log in.
- Not verified here (needs a real account): the live API responses, the browser's CORS behaviour against `api.spotify.com`, token refresh against the live service, and what a revoked token returns.

## Playlists

Select genres or artists (shift-click for several), then "Make a playlist" in the selection panel.

- Choose albums. Local: the planner (`library/playlist/planner.ts`) widens each selected genre to its subgenres (two levels by default), then ranks by reason (selected artists first, then artists linked by influence, then what the genres bring: their artists and "start here" albums, mixed together), then by how many selected nodes reach the candidate, then, for what the genres bring, by notability: the most notable artists first, however deep in the subgenres. The album data has no popularity of its own and Spotify no longer serves it for albums or tracks, so notability (the map's own ranking, most notable nodes first) stands in for "most popular". The plan is 10 albums by default (10, 20, 30 or 40 can be chosen). Albums are dealt out in rounds so no artist dominates, and only albums with a Spotify id are used. With a library loaded, a mix control steers the share of albums by artists you do not already have. Nothing goes to Spotify at this step.
- Find tracks. One `GET /albums/{id}/tracks?limit=n` per album (Spotify removed the several-albums call for development-mode apps in February 2026), a few at a time. The tracks are the opening ones: Spotify no longer returns popularity for tracks, so there is nothing to rank them by. Needs the login and the playlist permission.
- Confirm, then create. The visitor sees the track and album counts, edits the name (an empty name is refused in the panel, and invisible and bidirectional control characters are removed) and picks private (default) or public in a fieldset. Only then `POST /me/playlists` and `POST /playlists/{id}/items` in batches of 100. If adding stops part-way, the playlist is kept and reported as partial with its link.
- Results. The outcome of a create (done, partial, uncertain, refused) is shown in a panel of its own with its link, whatever the selection is by then; a selection change while it runs does not reset the builder. A create that fails without a clear refusal (a timeout, a 5xx, a 2xx whose body does not check out) is "uncertain": the panel says the playlist may exist and to check Spotify, and the plain Create button does not come back until the visitor ticks that they have checked.
- Permission. The first login asks only for read access. "Allow playlist creation" runs a second login asking for `playlist-modify-private`, which is all a private playlist needs. Choosing Public at the confirmation asks for `playlist-modify-public` (with the private one) in a further login, so a private-only consent never leaves the visitor stuck. The selection waits in `sessionStorage` (node numbers only, ten minutes, removed when read) so the panel comes back as it was; until the login that follows is finished the panel offers no login step. The planned albums and tracks are not kept across the trip.
- Rate limit. One limiter (60 calls a minute, and a 429 cools down all of it) serves the library load and the playlist calls.
- Not verified here (needs a real account): the live responses of these calls, whether a development-mode app may use them, and whether `Retry-After` is readable across origins. The unit tests use made-up responses shaped like the documented ones; the browser check used a mocked `fetch`.

## Content-Security-Policy

Recommended for deployment (a response header; adjust the origin list if a host changes). It was checked against the production build with album lists, the cover and a YouTube Music player. Do not add it to `index.html` or the Vite dev server, whose client needs inline scripts and a WebSocket.

```
default-src 'self';
script-src 'self';
style-src 'self';
style-src-attr 'unsafe-inline';
img-src 'self' data: https://coverartarchive.org https://archive.org https://*.archive.org;
connect-src 'self' https://itunes.apple.com https://accounts.spotify.com https://api.spotify.com;
frame-src https://open.spotify.com https://embed.music.apple.com https://embed.tidal.com https://www.youtube-nocookie.com;
font-src 'self';
object-src 'none';
base-uri 'self';
form-action 'none';
frame-ancestors 'none'
```

- `img-src`: the Cover Art Archive redirects to archive.org and then to a numbered `*.archive.org` host, so all three are needed. `i.scdn.co` (Spotify artwork) is not needed, because artist images are not used; add it only if that changes.
- `connect-src`: the iTunes lookup, and the Spotify login (`accounts.spotify.com`, the token exchange and refresh) and Web API (`api.spotify.com`, top artists and recently played). The Spotify hosts are only contacted after the visitor presses Log in. Everything else is read from this origin. Going to the Spotify login page is a navigation, not a fetch, so it needs no directive here (`form-action 'none'` does not affect it).
- `style-src-attr`: the interface sets colours with `style` attributes.
- Also send `Referrer-Policy: strict-origin-when-cross-origin` and `X-Content-Type-Options: nosniff`.

## File layout

```
src/
  main.ts, app.ts        bootstrap, loading and failure states, wiring of state to scene and interface
  params.ts              ?debug and ?stress parsing
  data/                  types, decode (binary to typed arrays), load, graph (adjacency, effective years), selection (selection set maths: toggle, shared neighbours, state texture marks, edge list),
                         years (timeline mapping, visibility, histogram), labels (lazy names, search index),
                         stress (synthetic data), rng
  listen/                platforms (ids, links, embeds, fallback order), albumData (decode, lists), fingerprint and loadAlbums
                         (bundle match), itunes and rateLimiter (Apple id by barcode), preference (the stored platform), cover,
                         host (main chunk, loads the rest on first selection), controller and dock (lazy chunk; DOM)
  lenses/                lens interface, lens registry (lenses can be added after load) and the two built-in lenses, the library lens, family palette, OKLCH colour helpers
  library/               your library: types (snapshot, provider), matcher (names to artist nodes, genre rollup), genreAlias, paste,
                         config (Spotify settings from the build and the page), messages (visitor-facing text), host (main chunk, loads
                         runtime on first use), runtime (lazy: login, provider, matching), auth/ (pkce, session with in-memory tokens,
                         callback), providers/spotify (injected fetch, clock and rate limiter), fixtures (API-shaped JSON),
                         playlist/ (planner: a selection to an ordered list of albums; publish: tracks of albums, create playlist, add items in batches of 100; text, name and resume helpers)
  scene/                 MapScene (renderer, frame scheduling, selection state), nodes, edges, bloom, picking, labelLayer, globe (the wrapped layout and horizon test), earth (genres at their origins), globeBody (the dark ball),
                         node data textures, shared uniforms; pure, tested policy: scheduler (when to draw),
                         governor (pixel ratio, render scale, post cost), lod (detail by zoom), labelPlacement (rectangles)
  debug/                 probe (stage and GPU timers) and profile (scripted runs), used with ?debug
  shaders/               GLSL as strings: common (with the horizon test for the globe), node and pick, edge (with the globe arc), post (bloom, tone curve)
  controls/              globeRig (turn, zoom at cursor, tilt, spin, fly-to over a globe), cameraRig (the same over the flat map), viewRig (what pointer needs from either), pointer (mouse, wheel, touch)
  ui/                    controlsPanel, account (login, coverage readout, paste list), playlistBuilder, readout, scrubber, search, about, hud, segmented, dom helpers
  testing/               fixture manifest for tests
  styles.css             instrument-panel styling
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

Listening-history import (the library overlay reads top artists and recent plays only), audio previews, a player API (the dock only embeds players), a light theme, a regroup animation, 3D galaxy mode, edge bundling beyond per-edge arcs, tiled or streamed data, a worker for the first-load decode, touch hover, and an accessible text alternative to the canvas (the search box and readout are the keyboard route in). Labels come from `labels.json` and load after the first frame.
