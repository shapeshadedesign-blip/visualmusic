// Matching quality on the real bundle: node scripts/you-match-check.mjs [names-file]
// Reports how many of the listed artist names match the bundle's artists through the importer's normaliser, and for
// each miss the closest bundle artists, to tell "not in the bundle" from "spelling or alias difference".
// Alternative names (aliases.json) are loaded through the app's own loader, as an import does, with the file read from disk.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appRoot, dataDir, withApp } from './you-lib.mjs';

const file = process.argv[2] ?? join(appRoot, 'scripts', 'you-match-names.txt');
const names = [...new Set(readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')))];

await withApp(async ({ load, graph, labels }) => {
  const { buildMatcherData, ArtistMatcher } = await load('/src/you/matcher.ts');
  const { normaliseName } = await load('/src/you/normalize.ts');
  const { loadAliases, applyAliases } = await load('/src/you/aliases.ts');
  const data = buildMatcherData(graph, labels);
  const fromDisk = async () => new Response(readFileSync(join(dataDir, 'aliases.json')));
  const loaded = await loadAliases('data/', graph.manifest, fromDisk);
  const { matcher: withAlt, skipped } = applyAliases(data, loaded);
  if (skipped) console.log(`alternative names not used: ${skipped}`);
  const matcher = new ArtistMatcher(withAlt);
  const keyed = data.keys.map((k, i) => [k, data.nodes[i]]);
  const hits = [];
  const misses = [];
  for (const n of names) {
    const m = matcher.match(n);
    if (m) hits.push({ n, ...m });
    else misses.push(n);
  }
  const viaAlias = hits.filter((h) => h.viaAlias);
  console.log(`names ${names.length}, matched ${hits.length} (${((100 * hits.length) / names.length).toFixed(1)}%): by name ${hits.length - viaAlias.length}, by alternative name ${viaAlias.length}; missed ${misses.length}`);
  for (const h of viaAlias) console.log(`  via alternative name: ${h.n} -> ${labels[h.node]}`);
  console.log(`ambiguous among matches: ${hits.filter((h) => h.ambiguous).length}`);
  for (const h of hits.filter((x) => x.ambiguous)) console.log(`  ambiguous: ${h.n} -> node ${h.node} (${labels[h.node]}, degree ${graph.nodes.degree[h.node]}, family ${graph.manifest.families[graph.nodes.family[h.node]]?.name})`);
  console.log('\nmisses, with bundle artists whose normalised name contains or is contained in the query:');
  for (const n of misses) {
    const k = normaliseName(n);
    const near = keyed.filter(([key]) => key.includes(k) || (key.length > 3 && k.includes(key))).slice(0, 3).map(([key, node]) => `${labels[node]} [deg ${graph.nodes.degree[node]}]`);
    console.log(`  ${n}${near.length ? `   ~ ${near.join(' | ')}` : ''}`);
  }
});
