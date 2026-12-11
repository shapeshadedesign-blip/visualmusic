# Feature plan: platform login features

Status: draft, planning only. Nothing here is implemented. Written 2026-12-11.

## Summary

Add an optional OAuth login (Spotify and TIDAL) that feeds a normalised library snapshot into a "your library" lens, a genre-based playlist builder and a stats panel. General stats come from ListenBrainz. The work ships in three increments, in this order: library overlay, playlists, stats.

Requested features:

- Your world of genres: view your platform library as a web of genres and artists.
- Create a playlist from the related genres or artist influences of a selection.
- View your own and general platform play stats.

## Decisions and assumptions

- Platforms: Spotify first. TIDAL was requested for the first release, but its developer terms (read 2026-12-11) bar several things this plan does, so TIDAL is conditional on written approval from TIDAL (see Risk assessment). Apple Music is deferred (needs a paid developer account and a pre-signed token).
- Login means OAuth to the platform, to read the user's history. Treated as a public login for anyone. See the Spotify access risk below.
- OAuth history is shallow: Spotify gives top artists (three time ranges) and the last 50 plays, TIDAL gives favourites only. Full history needs an export file or ListenBrainz (out of scope here).
- General platform stats come from ListenBrainz sitewide data. No platform offers aggregate stats through an official API.
- Tokens and platform data stay in memory only. Re-login on reload. This matches PLAN.md ("store nothing from Spotify") and Spotify's terms.
- Genres for a user's artists come from the graph (match the artist, read its genre links), not from Spotify's artist `genres` field, which is unreliable.
- Playlist tracks come from platform APIs at runtime. Spotify's recommendations and related-artists endpoints are blocked for new apps.
- Local development uses `127.0.0.1`, because Spotify rejects `localhost` redirects.

## Findings from the codebase

- Static, client-only TypeScript app (Vite, Vitest, three.js, plain DOM). No backend, no accounts. One runtime dependency (`three`).
- `app/src/app.ts` is the composition root, with single-node selection held in closure state.
- `app/src/lenses/lens.ts` defines the Lens interface that platform overlays were planned to use. A colour-only lens needs no shader change.
- `app/src/listen/` has the platform links, embeds, iTunes lookup, `RateLimiter` and preferences. There is no OAuth, token or PKCE code anywhere.
- Conventions to follow: pure modules with injected `fetch`, storage, clock and rate limiter; heavy features loaded by dynamic import on first use; nothing third-party requested before a click; strict id validation; privacy copy and the README CSP updated whenever network behaviour changes.
- Graph data: 33,358 nodes (6,649 genres, 26,709 artists) and 74,522 typed edges. Artists have MusicBrainz ids but no platform artist ids, so matching is by name. Only 3,773 artists have an influence edge, so playlists rely mostly on genre membership (49k artist-to-genre edges).
- Albums with platform ids exist only for the top 5,000 artists. There is no track data.
- The CSP in the README currently allows only `itunes.apple.com`.
- Multi-select does not exist. The selection-state texture holds 0, 1 or 2.

## Research findings

- Best practice: Authorization Code with PKCE and no secret. Check the `state` value, strip `?code=` from the URL, keep tokens in memory, refresh client-side. Spotify needs an HTTPS redirect in production and `http://127.0.0.1:<port>` in development.
- Libraries: none needed (Web Crypto and `fetch`). TIDAL's `@tidal-music/auth` SDK exists but is skipped to keep one runtime dependency.
- Pitfalls:
  - Spotify's free tier allows the owner plus 5 users. Public access needs business approval.
  - Spotify removed related artists, recommendations and audio features for new apps. Artist `genres` is unreliable.
  - Spotify search returns at most 10 results.
  - Spotify's terms ban persistent storage and ML use of its content.
  - TIDAL has no top-items or history endpoint.
  - Spotify's CORS preflight was reported broken in July 2026. It works now but may be flaky.
- TIDAL, verified on developer.tidal.com on 2026-12-11:
  - Auth is OAuth 2.1 and PKCE is mandatory. The authorization code exchange sends no client secret, and the refresh-token call sends only the refresh token, so a browser-only login works. Access tokens last 24 hours. Endpoints are `https://login.tidal.com/authorize` and `https://auth.tidal.com/v1/oauth2/token`.
  - Scopes are enabled per app in the dashboard, and each endpoint's required scope is in the API reference. Redirect URIs are set per app in the dashboard.
  - A developer account can have at most 10 apps, and TIDAL may disable an app whose information is not credible.
  - Apps start "in development" with quota limits. Moving to Production Mode needs a formal submission that includes a review of the app's source code, and approval is tied to the stated use case. Material changes need approval in advance.
  - Developer Terms 3.0 (6 May 2024): non-commercial use only; no storing or compiling TIDAL content beyond temporary caching of metadata and cover art; no text or data mining, which expressly names users' playlists, listening history and activity; no use of TIDAL content with AI or machine intelligence.
  - Developer Guidelines 3.0 prohibit, unless TIDAL gives written approval: integrating TIDAL content with another service, enabling transfer of data to another service, analysing TIDAL content or the service "for any purpose, including development of listenership segments or metrics", and apps that scrape or store end user data. Apps must show TIDAL branding with a link back and give equal prominence to all content.
  - If the app processes TIDAL user data it must publish a privacy notice, request only strictly necessary scopes, let users disconnect, and delete that user's data on disconnect. Playback is only allowed through TIDAL's SDK Player.
- Not verified: TIDAL redirect URI rules and any user cap, which Spotify track-lookup endpoints still work, whether ListenBrainz works from a browser without a `User-Agent` header.
- Pattern reference: `app/src/listen/itunes.ts` (injected `fetch`, timeout, rate limit, cache).

## Approaches considered

| | A: Extend | B: Introduce | C: Minimal |
|---|---|---|---|
| Summary | Per-platform code in `listen/`, static library lens, a `Set` in `app.ts` | New `library/` layer, provider interface, selection store, GPU weight channel | Spotify only, colour-only overlay, playlist as a copy-able list |
| Effort | M to L | L to XL | S to M |
| Gap | Duplicates auth and matching per platform | Heavy refactor before any visible result | Misses TIDAL, multi-genre playlists and general stats |

Scores (Complexity and Risk lower is better; total adds `6 - score` for those, out of 25):

| Criteria | A | B | C | Hybrid |
|---|---|---|---|---|
| Complexity | 3 | 4 | 1 | 3 |
| Maintainability | 2 | 5 | 2 | 4 |
| Performance | 4 | 4 | 4 | 4 |
| Risk | 3 | 4 | 3 | 2 |
| Pattern alignment | 5 | 2 | 4 | 4 |
| Total | 17 | 15 | 18 | 19 |

Recommended: the hybrid.

- From B: a small provider interface returning one normalised `LibrarySnapshot` (artist name, optional MusicBrainz id, weight, source). Two platforms plus a paste-list source justify it.
- From A: keep closure-state wiring in `app.ts`. Multi-select is a `Set<number>`, with no event store.
- From C: ship the colour-only overlay first. Add shader work only for multi-select. Defer play-count size and glow.

Challenge notes: the matcher, planner and providers are pure and loaded lazily. Reuse the existing `PlatformId` type for login providers to avoid two meanings of "platform". The strongest counterargument is that public OAuth depends on Spotify's approval, so the snapshot design lets a paste list (and later an export file) serve everyone without approval.

## Prerequisites

1. Register Spotify and TIDAL developer apps with redirect `http://127.0.0.1:5173/`. Apply now for Spotify Business access (Developer Dashboard, "Apply for Business access") and, only if TIDAL stays in scope, ask TIDAL for written approval of the restricted uses listed in the Risk assessment before applying for Production Mode. Spotify's access-tiers page says Business needs a registered business, business verification and approval, and the app stays on Personal while the review runs. The owner of a Personal app needs Spotify Premium, and extra users are added in User Management.
   Spotify documents the endpoints and limits per tier, so use the reference for the tier your app shows in the dashboard (Personal at first) when running the spike in step 2.
2. Run an API spike with a real account to confirm: Spotify artist `genres`, `/me/top/artists`, album tracks, artist top-tracks and search; TIDAL favourites, playlist create and ISRC lookup; ListenBrainz sitewide stats from a browser. Record the results in `PLAN.md`.
3. Decide the HTTPS host. Spotify requires an HTTPS redirect in production and the repo does not say where the site is hosted.

## Implementation steps

Increment 1: your world of genres

1. Shared types: `LibrarySnapshot` and the provider interface.
2. Artist matcher (normalised name to node, ambiguity skipped, coverage counts) and a genre alias table, with tests.
3. Dynamic lens registry, `makeLibraryLens`, legend and a "my library only" dimming toggle.
4. PKCE auth, in-memory session and `?code=` callback at boot, plus the Spotify provider (top artists in three ranges, recently played).
5. Account panel and wiring in `app.ts`, with a coverage readout ("312 of 450 artists on the map") and a paste-list fallback.
6. TIDAL provider (favourite artists). Conditional: build it only once TIDAL has given written approval for the restricted uses in the Risk assessment. Otherwise skip it and keep the provider interface Spotify-only for now.

Increment 2: playlists

7. Multi-select: a `Set`, shift-click, a new selection-state value in the shader, set-aware edge highlight, and genre chips.
8. Playlist planner: selected genres, then descendants, then artists ranked by notability; influence edges first, then shared genres. Artists map to albums and tracks through the bundle's album ids, with a familiar-versus-new mix.
9. Playlist builder panel with Spotify create-playlist (TIDAL only if approved, see step 6). Show a confirmation first (name, public or private, track count) and batch at 100 (Spotify) or 50 (TIDAL) tracks.

Increment 3: stats

10. "Your stats" panel: family and era breakdown of matched artists, top lists and recently played.
11. General stats: a pipeline step that fetches ListenBrainz sitewide top artists at build time into a static `popularity.json`, plus a "most listened" lens. Build time avoids the browser `User-Agent` problem and keeps the "nothing third-party before a click" rule.
12. Docs and hardening: `PLAN.md`, README CSP, About privacy text, a security review and a final adversarial review.

## Files to modify

| File | Action | Description |
|---|---|---|
| `app/src/library/types.ts`, `matcher.ts`, `genreAlias.ts`, `stats.ts` | create | Snapshot types, matching, alias table, stats maths |
| `app/src/library/auth/{pkce,session,callback}.ts` | create | PKCE, in-memory tokens, callback handling |
| `app/src/library/providers/{spotify,tidal}.ts` | create | API clients with injected `fetch` and rate limiter |
| `app/src/library/playlist/{planner,publish}.ts` | create | Genre-set to tracks planner and batched create |
| `app/src/lenses/library.ts` | create | Library and "most listened" lenses |
| `app/src/lenses/lens.ts` | modify | Dynamic lens registry |
| `app/src/lenses/lenses.test.ts` | modify | It asserts the exact lens list today |
| `app/src/ui/{account,playlistBuilder,stats}.ts` | create | New panels, built with the `h()` helper |
| `app/src/ui/controlsPanel.ts` | modify | Add lenses after login, new legend path |
| `app/src/app.ts`, `main.ts`, `params.ts` | modify | Multi-select state, callback at boot, panels |
| `app/src/scene/mapScene.ts`, `shaders/node.ts` | modify | Selection-set state value |
| `spike/pipeline/popularity.py`, `app/public/data/popularity.json` | create | ListenBrainz sitewide snapshot at build time |
| `app/README.md`, `PLAN.md`, `app/src/ui/about.ts` | modify | CSP hosts, "no accounts" wording, privacy text |
| `app/.env.example` | create | Public client ids |

## Execution / orchestration

- Sequential by output: the shared types file first; then the Account panel joins the auth, matcher and lens work; the playlist builder joins multi-select, the planner and auth; the stats panel joins the matcher and providers.
- Parallel after the types file, as four independent tracks: auth and providers; matcher and lens; multi-select and planner; the Python ListenBrainz snapshot in `spike/`.
- Use a Workflow pipeline of implement then verify per step, with worktree isolation per track and a final review pass. Verify with `npm run typecheck`, `npm run test` and `npm run build`. The shader change needs a manual browser check, since tests run in node.

## New dependencies

None.

## Risk assessment

- High:
  - Public login: Spotify's Personal tier is for personal, non-commercial projects and allows only the owner plus 5 users added in User Management. Serving all Spotify users needs the Business tier (registered business, verification and approval), which may be refused. Endpoint availability and rate limits also differ by tier, so features verified on Personal may not match Business. Mitigation: ship under the free tier first, and let the paste list or export file serve everyone else.
  - TIDAL terms: as written, TIDAL's guidelines prohibit analysing TIDAL content or building listenership metrics, integrating TIDAL content with another service, transferring data to another service, and storing end user data, unless TIDAL approves in writing. A stats panel, a combined Spotify and TIDAL map and playlist building from TIDAL data all fall near those lines. TIDAL also reviews source code before Production Mode and requires a privacy notice, TIDAL branding and a disconnect option. Mitigation: treat TIDAL as optional, keep it out of the stats panel, never merge it with Spotify data, and ask TIDAL for written approval before building step 6.
  - Track lookup: artist top-tracks, album tracks and search by ISRC are unverified. The spike must settle this before step 8.
  - Spotify terms: new terms from 7 Jan 2027 may restrict "derived metrics". Keep Spotify data in memory only, never store or train on it, and take legal advice before launch.
  - Expectation gap: OAuth "history" means top items and the last 50 plays, and TIDAL gives only favourites.
- Medium:
  - Name matching will miss much of a long-tail library, and some names are ambiguous.
  - The multi-select shader change cannot be tested headless.
  - TIDAL redirect rules, tiers and terms are unverified.
  - Spotify CORS has been flaky before.
  - ListenBrainz `User-Agent` requirement (avoided by the build-time snapshot).
- Low: the dynamic lens list, the `127.0.0.1` redirect in development, public client ids in the Vite env.

## Testing strategy

- Unit tests on pure modules with injected `fetch`, storage and clock:
  - PKCE: the RFC 7636 test vector.
  - Callback: `state` mismatch, `?error=access_denied`, tampered parameters, blocked `sessionStorage`.
  - Tokens and rate limits: expiry, refresh, 429 handling.
  - Matcher: diacritics, "The" prefixes, ambiguous and unnamed artists.
  - Planner: descendants, influence fallback, artists with no albums, dedupe, 100 and 50 batch limits.
- Fixtures: recorded real API responses, following the existing `listen/fixtures` pattern.
- Lens tests use the existing `tinyGraph()`.
- Manual with a real account: empty library, revoked token mid-session, zero matches, a playlist over 100 tracks, and the multi-select shader via `?debug`.

## Out of scope

- Apple Music.
- Export-file import and listening replay (already in `PLAN.md` Phase 3; the snapshot type accepts them).
- Play-count size or glow, audio previews, a player API, ML or recommendations.
- Persistent storage of library data, and any server or token proxy.
- Last.fm.
