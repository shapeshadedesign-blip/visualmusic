// Before and after for the artist-coverage work: node scripts/you-match-staging.mjs [--bundle DIR] [--no-live] [names-file]
// Runs the same name check as you-match-check.mjs on the live bundle (before) and on a staging bundle (after, default
// ../spike/out/web_staging) with its optional aliases.json, then prints bundle size by file, node and edge counts, genres
// with artists, and the share of artists with album candidates when the staging bundle has an albums manifest.
// Matching is the importer's own: primary names through ArtistMatcher, then, for the staging bundle only, a lookup of the
// normalised name in aliases.json (the lookup the app does not have yet). Read-only; writes nothing.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { appRoot, dataDir, withApp } from './you-lib.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  return args.splice(i, name === '--no-live' ? 1 : 2)[1];
};
const noLive = args.includes('--no-live');
if (noLive) args.splice(args.indexOf('--no-live'), 1);
const stagingDir = resolve(flag('--bundle') ?? join(appRoot, '..', 'spike', 'out', 'web_staging'));
const file = args[0] ?? join(appRoot, 'scripts', 'you-match-names.txt');
const names = [...new Set(readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')))];

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const kb = (n) => `${(n / 1024).toFixed(0)} kB`;

async function report(title, dir, useAliases) {
  console.log(`\n=== ${title}: ${dir}`);
  await withApp(async ({ load, graph, labels }) => {
    const { buildMatcherData, ArtistMatcher } = await load('/src/you/matcher.ts');
    const { normaliseName } = await load('/src/you/normalize.ts');
    const data = buildMatcherData(graph, labels);
    const matcher = new ArtistMatcher(data);
    const aliasFile = join(dir, 'aliases.json');
    const aliases = new Map();
    if (useAliases && existsSync(aliasFile)) {
      const doc = readJson(aliasFile);
      doc.keys.forEach((k, i) => aliases.set(k, doc.nodes[i]));
    }
    const hits = [];
    const viaAlias = [];
    const misses = [];
    for (const n of names) {
      const m = matcher.match(n);
      if (m) hits.push({ n, ...m });
      else if (aliases.has(normaliseName(n))) viaAlias.push({ n, node: aliases.get(normaliseName(n)) });
      else misses.push(n);
    }
    const matched = hits.length + viaAlias.length;
    console.log(`names ${names.length}, matched ${matched} (${((100 * matched) / names.length).toFixed(1)}%): by primary name ${hits.length}, by alias ${viaAlias.length}; missed ${misses.length}`);
    console.log(`ambiguous among primary matches: ${hits.filter((h) => h.ambiguous).length} (${hits.filter((h) => h.ambiguous).map((h) => h.n).join(', ')})`);
    const keyed = data.keys.map((k, i) => [k, data.nodes[i]]);
    for (const n of misses) {
      const k = normaliseName(n);
      const near = keyed.filter(([key]) => key.includes(k) || (key.length > 3 && k.includes(key))).slice(0, 3).map(([key, node]) => `${labels[node]} [deg ${graph.nodes.degree[node]}]`);
      console.log(`  missed: ${n}${near.length ? `   ~ ${near.join(' | ')}` : ''}`);
    }
    if (viaAlias.length) console.log(`  via alias: ${viaAlias.map((v) => `${v.n} -> ${labels[v.node]}`).join('; ')}`);

    const { manifest, nodes, edges } = graph;
    const files = [...manifest.files, ...(manifest.optionalFiles ?? [])];
    console.log(`bundle: ${files.map((f) => `${f.name} ${f.bytes.toLocaleString('en')} B`).join(', ')}; main files ${kb(manifest.files.reduce((s, f) => s + f.bytes, 0))}`);
    const genres = manifest.counts.genres;
    const withArtists = new Set();
    let artistGenre = 0;
    for (let e = 0; e < edges.type.length; e++) {
      if (edges.type[e] !== 7) continue;
      artistGenre++;
      withArtists.add(edges.pairs[2 * e]);
    }
    const labelOnly = labels.reduce((c, l, i) => c + (nodes.kind[i] === 1 && /^artist:mb:/.test(l) ? 1 : 0), 0);
    console.log(`nodes ${manifest.counts.nodes} (genres ${genres}, artists ${manifest.counts.artists}), edges ${manifest.counts.edges} (artist_genre ${artistGenre}); genres with artists ${withArtists.size}; artists whose label is still an id: ${labelOnly}`);
    const albums = join(dir, 'albums', 'albums.manifest.json');
    if (existsSync(albums)) {
      const c = readJson(albums).coverage;
      console.log(`albums (${statSync(join(dir, 'albums', 'albums.json')).size.toLocaleString('en')} B): artists with albums ${c.artistsWithAlbums} of ${c.artists}, albums ${c.albums}, genres with start-here ${c.genresWithStartHere}`);
    }
  }, { dir });
}

if (!noLive) await report('before (live bundle, no aliases)', dataDir, false);
await report('after (staging bundle with aliases)', stagingDir, true);
