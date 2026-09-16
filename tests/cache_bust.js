// MassWar — tests for the v0.6 cache-bust machinery
// (server.js#BUILD_ID + HTML rewrite + cache headers).
//
// What we assert:
//   1. GET / returns HTML with a <script src="/js/main.js?v=<id>">
//      tag (or src containing ?v=) — i.e. the server rewrote the
//      script src to append the per-build cache-bust query string.
//   2. The buildId in the URL matches the value returned by
//      GET /api/version (so the JS and the version endpoint agree).
//   3. The Cache-Control header on / is "no-store".
//   4. The Cache-Control header on /js/main.js is "no-cache, must-revalidate".
//   5. The build badge is present in the HTML and shows the same
//      buildId (so the user can verify visually they're on the
//      latest build).
//
// The server is started on a separate port (8181) so it doesn't
// fight the live game on 8080. We spawn the server, hit the
// endpoints, then kill it.
'use strict';

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

const PORT = 8181;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else      { fail++; console.log('  ✗', msg); }
}
function eq(a, b, msg) { assert(a === b, `${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); }

function get(path) {
  return new Promise((resolve, reject) => {
    http.get(BASE + path, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    }).on('error', reject);
  });
}

async function waitForServer(maxMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      const r = await new Promise((resolve, reject) => {
        const req = http.get(BASE + '/api/health', (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.setTimeout(800, () => { req.destroy(new Error('timeout')); });
      });
      if (r === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not become ready on port ' + PORT);
}

const child = spawn('node', [path.join(__dirname, '..', 'server.js')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '', err = '';
child.stdout.on('data', (c) => out += c.toString());
child.stderr.on('data', (c) => err += c.toString());

(async () => {
  try {
    await waitForServer();
    console.log('== HTML cache-bust rewrite ==');
    const root = await get('/');
    eq(root.status, 200, 'GET / status');
    // 1. <script src="/js/main.js?v=<digits>"> present
    const mainMatch = root.body.match(/<script\s+[^>]*src="(\/js\/main\.js\?v=(\d+))"/);
    assert(!!mainMatch, 'main.js script tag has ?v=<id> query');
    // 2. <link href="/style.css?v=<digits>"> present
    const cssMatch = root.body.match(/<link\s+[^>]*href="(\/style\.css\?v=(\d+))"/);
    assert(!!cssMatch, 'style.css link tag has ?v=<id> query');
    // 3. data: URLs (favicons) NOT touched
    assert(!root.body.includes('?v=') || !root.body.match(/href="data:[^"]*\?v=/),
      'data: URLs are NOT rewritten');
    // 4. /api/version returns matching buildId
    const ver = JSON.parse((await get('/api/version')).body);
    eq(typeof ver.buildId, 'string', 'version.buildId is string');
    assert(/^\d{10,}$/.test(ver.buildId), 'version.buildId looks like a unix-ms timestamp');
    if (mainMatch) eq(mainMatch[2], ver.buildId, 'main.js ?v= matches /api/version buildId');
    if (cssMatch) eq(cssMatch[2], ver.buildId, 'style.css ?v= matches /api/version buildId');
    // 5. build badge present
    const badgeMatch = root.body.match(/<div\s+id="build-badge"[^>]*>build (\d+)</);
    assert(!!badgeMatch, 'build badge present in HTML');
    if (badgeMatch) eq(badgeMatch[1], ver.buildId, 'badge text matches /api/version buildId');

    console.log('== Cache-Control headers ==');
    eq(root.headers['cache-control'], 'no-store', 'GET / cache-control is no-store');
    const js = await get('/js/main.js');
    eq(js.headers['cache-control'], 'no-cache, must-revalidate', '/js/main.js cache-control is no-cache, must-revalidate');

    console.log('== HTML rewrites preserve script semantics ==');
    // The rewritten src must still start with /js/ and end with the buildId.
    // We assert it parses as a valid URL (proves we didn't break the syntax).
    if (mainMatch) {
      try {
        new URL(mainMatch[1], 'http://x');
        assert(true, 'rewritten main.js src is a valid URL');
      } catch (e) {
        assert(false, 'rewritten main.js src is NOT a valid URL: ' + e.message);
      }
    }

    console.log('');
    console.log(`Passed: ${pass}    Failed: ${fail}`);
    child.kill();
    process.exit(fail === 0 ? 0 : 1);
  } catch (e) {
    console.error('TEST ERROR:', e.message);
    console.error('--- server stdout ---'); console.error(out);
    console.error('--- server stderr ---'); console.error(err);
    child.kill();
    process.exit(1);
  }
})();
