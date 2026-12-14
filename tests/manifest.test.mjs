// Checks that every file the extension's manifest points to actually exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const man = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));

test('manifest is a Manifest V3 extension with a version', () => {
  assert.equal(man.manifest_version, 3);
  assert.match(man.version, /^\d+\.\d+\.\d+$/);
});

test('every file named in the manifest exists', () => {
  const files = [man.background?.service_worker, man.action?.default_popup, man.side_panel?.default_path,
    ...(man.content_scripts || []).flatMap((c) => [...(c.js || []), ...(c.css || [])]),
    ...Object.values(man.icons || {})].filter(Boolean);
  const missing = files.filter((f) => !existsSync(new URL(f, root)));
  assert.deepEqual(missing, []);
});

test('util.js loads first, and claimcheck.js after match.js and before verify.js', () => {
  const js = man.content_scripts.flatMap((c) => c.js || []);
  assert.equal(man.content_scripts[1].js[0], 'util.js');
  assert.ok(js.indexOf('match.js') < js.indexOf('claimcheck.js') && js.indexOf('claimcheck.js') < js.indexOf('verify.js'));
});

test('every content script entry loads util.js first (prefetch and the page scripts read its defaults)', async () => {
  const { readFileSync } = await import('node:fs');
  const m = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  for (const c of m.content_scripts) assert.equal(c.js[0], 'util.js');
});
