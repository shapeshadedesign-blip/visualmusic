// Cross-check of the artist-name normaliser against the Python port used by the alias table (spike/pipeline/webexport/names.py).
//   node scripts/normalize-crosscheck.mjs          assert that normaliseName gives every expected key in the shared fixture
//   node scripts/normalize-crosscheck.mjs --write  rewrite the expected keys from normaliseName (TypeScript is the source of truth)
// The inputs live in spike/tests/fixtures/normalize_inputs.json and the expected keys in normalize_cases.json; spike/tests/test_names.py asserts the same file.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appRoot, withApp } from './you-lib.mjs';

const fixtures = join(appRoot, '..', 'spike', 'tests', 'fixtures');
const inputs = JSON.parse(readFileSync(join(fixtures, 'normalize_inputs.json'), 'utf8'));
const expectedFile = join(fixtures, 'normalize_cases.json');

await withApp(async ({ load }) => {
  const { normaliseName } = await load('/src/you/normalize.ts');
  const actual = inputs.map((raw) => [raw, normaliseName(raw)]);
  if (process.argv.includes('--write')) {
    writeFileSync(expectedFile, `${JSON.stringify(actual, null, 0).replace(/\],\[/g, '],\n[')}\n`);
    console.log(`wrote ${actual.length} cases to ${expectedFile}`);
    return;
  }
  const expected = JSON.parse(readFileSync(expectedFile, 'utf8'));
  const bad = actual.filter(([raw, key], i) => expected[i]?.[0] !== raw || expected[i]?.[1] !== key);
  if (expected.length !== actual.length || bad.length) {
    for (const [raw, key] of bad) console.error(`differs: ${JSON.stringify(raw)} -> ${JSON.stringify(key)}`);
    process.exit(1);
  }
  console.log(`normaliseName agrees with all ${actual.length} fixture cases`);
});
